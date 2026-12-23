using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace MovePass.Kiosk;

public partial class MainWindow
{
    private static readonly (string Code, string Title, string Country, string Id)[] Languages =
        [("ko", "한국어", "kr", "412"), ("en", "English", "us", "409"), ("zh", "中文", "cn", "804"), ("ja", "日本語", "jp", "411")];
    private static readonly Lazy<Dictionary<string, string[]>> VisitorCopy = new(() =>
    {
        using var source = Application.GetResourceStream(new Uri("kiosk/copy.json", UriKind.Relative)).Stream;
        return JsonSerializer.Deserialize<Dictionary<string, string[]>>(source) ?? throw new InvalidDataException();
    });

    private int language;
    private bool largeText;
    private string staffStatus = "idle";
    private Button? staffButton;
    private long preferenceEnd;
    private string instruction = "화면에서 원하는 서비스를 누르세요.";
    private object? speaker;

    private string T(string key)
    {
        if (language == 0 || key.Length == 0) return key;
        if (VisitorCopy.Value.TryGetValue(key, out var text) && text.Length == 3) return text[language - 1];
        if (key.Contains('\n')) return string.Join("\n", key.Split('\n').Select(T));
        return key;
    }

    private void StartPageSupport()
    {
        CloseSupport();
        staffButton = null;
        AssistBar.Children.Clear();
        AssistBar.Visibility = services == null ? Visibility.Collapsed : Visibility.Visible;
        if (services == null || visit?.Administrative == true)
        {
            ResetOptions();
            AssistBar.Visibility = Visibility.Collapsed;
            HomeButton.Content = "잠그고 나가기";
            return;
        }
        Body.LayoutTransform = largeText ? new ScaleTransform(1.23, 1.23) : Transform.Identity;
        HomeButton.Content = T("처음으로");
        instruction = visit == null ? "화면에서 원하는 서비스를 누르세요." : "표시된 항목을 확인하고 화면 아래의 버튼을 누르세요.";
        if (visit == null)
        {
            Tool(largeText ? "기본 크기" : "크게 보기", () =>
            {
                largeText = !largeText;
                ShowMenu();
            });
        }
        Tool("이용 안내", () => ShowSupport(false));
        staffButton = Tool("직원 호출", () => ShowSupport(true));
        AutomationProperties.SetLiveSetting(staffButton, AutomationLiveSetting.Polite);
        AssistBar.Columns = AssistBar.Children.Count;
        SetStaffStatus(staffStatus);
    }

    private void ResetOptions()
    {
        language = 0;
        largeText = false;
        preferenceEnd = 0;
        Body.LayoutTransform = Transform.Identity;
        if (services == null) staffStatus = "idle";
    }

    private void AddLanguages()
    {
        preferenceEnd = language > 0 || largeText ? Environment.TickCount64 + 60000 : 0;
        var choices = new UniformGrid { Columns = ActualWidth < (largeText ? 980 : 780) ? 2 : 4, Margin = new Thickness(0, 0, 0, 25) };
        for (int n = 0; n < Languages.Length; n++)
        {
            int position = n;
            var option = Languages[n];
            var content = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Center };
            var image = new Image
            {
                Source = new BitmapImage(new Uri("pack://application:,,,/kiosk/flags/" + option.Country + ".png")),
                Width = 34, Height = 23, Stretch = Stretch.Fill,
                Clip = new RectangleGeometry(new Rect(0, 0, 34, 23), 3, 3),
                Margin = new Thickness(0, 0, 10, 0)
            };
            content.Children.Add(image);
            content.Children.Add(new TextBlock { Text = option.Title, VerticalAlignment = VerticalAlignment.Center });
            var button = new Button
            {
                Tag = "LanguageChoice", Content = content, MinHeight = 62, Padding = new Thickness(3, 8, 3, 8),
                BorderThickness = new Thickness(language == n ? 2 : 1), Margin = new Thickness(5),
                FontSize = 21
            };
            if (language == n) button.SetResourceReference(BorderBrushProperty, "Accent");
            AutomationProperties.SetName(button, option.Title);
            BindPress(button, () => { language = position; ShowMenu(); });
            choices.Children.Add(button);
        }
        Body.Children.Insert(0, choices);
        if (largeText) Line("원하는 메뉴를 누르면 다음 단계가 표시돼요.", 20, false, "Secondary");
    }

    private Button Tool(string title, Action run)
    {
        var button = new Button
        {
            Content = new TextBlock { Text = T(title), TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center },
            FontSize = largeText ? 25 : 20, Padding = new Thickness(5, 9, 5, 9),
            BorderBrush = Brushes.Transparent, Margin = new Thickness(4, 0, 4, 0)
        };
        BindPress(button, run);
        AssistBar.Children.Add(button);
        return button;
    }

    private void SetStaffStatus(string state)
    {
        staffStatus = state;
        if (staffButton == null) return;
        var label = T(state switch
        {
            "requested" => "호출 완료", "accepted" => "직원 확인", "sending" => "호출 중", _ => "직원 호출"
        });
        ((TextBlock)staffButton.Content).Text = label;
        AutomationProperties.SetName(staffButton, label);
        staffButton.IsEnabled = state == "idle";
    }

    private void CloseSupport()
    {
        if (speaker != null)
        {
            try { ((dynamic)speaker).Speak("", 3); }
            catch (COMException) { }
            speaker = null;
        }
        HelpOverlay.Visibility = Visibility.Collapsed;
        HelpBody.Children.Clear();
        Scroller.IsEnabled = AssistBar.IsEnabled = HomeButton.IsEnabled = true;
    }

    private void ShowSupport(bool call)
    {
        CloseSupport();
        if (visit == null) preferenceEnd = Environment.TickCount64 + 60000;
        Scroller.IsEnabled = AssistBar.IsEnabled = HomeButton.IsEnabled = false;
        var title = new TextBlock
        {
            Text = T(call ? "직원을 부를까요?" : "이용 안내"), FontSize = largeText ? 36 : 31,
            FontWeight = FontWeights.Bold, TextWrapping = TextWrapping.Wrap
        };
        HelpBody.Children.Add(title);
        // Never send data entered by a visitor or content from an organization to speech services.
        var copy = call ? T("직원에게 기기 위치와 선택한 언어를 알립니다.") :
            T(instruction) + "\n\n" + T("필요할 때 직원 호출을 누르면 이 기기에서 도움을 요청할 수 있어요.");
        var message = new TextBlock
        {
            Text = copy, FontSize = largeText ? 29 : 23, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 18, 0, 24)
        };
        HelpBody.Children.Add(message);
        if (call) Choice("호출하기", () => _ = SendStaffRequest(), true, container: HelpBody);
        else Choice("안내 듣기", () =>
        {
            if (!ReadGuide(copy)) message.Text = copy + "\n\n" + T("이 기기에서는 선택한 언어를 읽을 수 없어요.");
        }, true, container: HelpBody);
        var close = Choice("닫기", CloseSupport, container: HelpBody);
        HelpOverlay.Visibility = Visibility.Visible;
        close.Focus();
    }

    private bool ReadGuide(string text)
    {
        // Use only a matching installed Windows SAPI voice. Do not speak a different language.
        try
        {
            var type = Type.GetTypeFromProgID("SAPI.SpVoice");
            if (type == null) return false;
            speaker ??= Activator.CreateInstance(type);
            if (speaker == null) return false;
            dynamic player = speaker;
            var voices = player.GetVoices("Language=" + Languages[language].Id, "");
            if (voices.Count == 0) return false;
            player.Voice = voices.Item(0);
            player.Rate = -1;
            player.Speak(text, 3);
            return true;
        }
        catch (Exception e) when (e is COMException or InvalidOperationException or NotSupportedException
            or Microsoft.CSharp.RuntimeBinder.RuntimeBinderException or System.Reflection.TargetInvocationException)
        {
            return false;
        }
    }

    private async Task SendStaffRequest()
    {
        CloseSupport();
        if (staffStatus != "idle" || station == null) return;
        var active = station;
        SetStaffStatus("sending");
        try
        {
            string state = await active.RequestStaffAsync(Languages[language].Code, lifetime.Token);
            if (station == active && services != null) SetStaffStatus(state);
        }
        catch (Exception e) when (CanReport(e) || e is OperationCanceledException or InvalidDataException)
        {
            if (station != active || services == null) return;
            SetStaffStatus("idle");
            ShowError("호출할 수 없어요. 안내 데스크에 문의해 주세요.");
        }
    }
}
