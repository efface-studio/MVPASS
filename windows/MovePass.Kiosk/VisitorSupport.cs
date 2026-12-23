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
        if (key.Contains(" · ")) return string.Join(" · ", key.Split(" · ").Select(T));
        if (key.EndsWith(" (선택)", StringComparison.Ordinal)) return T(key[..^5]) + " (" + T("선택") + ")";
        if (key.Length < 40)
        {
            var count = System.Text.RegularExpressions.Regex.Match(key, @"^(잔여 |대기 |정원 |보유 |지금 대여 가능 )([0-9]{1,9})(명|개)$");
            if (count.Success)
                return T(count.Groups[1].Value + "{n}" + count.Groups[3].Value).Replace("{n}",count.Groups[2].Value);
            if (DateTime.TryParseExact(key, "MM월 dd일 HH시 mm분", System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.None, out var time))
                return time.ToString("MM'/'dd HH:mm", System.Globalization.CultureInfo.InvariantCulture);
        }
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
        Body.LayoutTransform = largeText && !welcoming ? new ScaleTransform(1.23, 1.23) : Transform.Identity;
        HomeButton.Content = T("처음으로");
        instruction = visit == null ? "화면에서 원하는 서비스를 누르세요." : "표시된 항목을 확인하고 화면 아래의 버튼을 누르세요.";
        if (welcoming)
        {
            instruction = "언어와 글자 크기를 선택하고 시작하기를 누르세요.";
            Tool(largeText ? "기본 크기" : "크게 보기", () =>
            {
                largeText = !largeText;
                ShowWelcome();
            }, "WelcomeSize");
        }
        else if (visit == null) Tool("처음으로", Home);
        Tool("이용 안내", () => ShowSupport(false), "WelcomeGuide");
        staffButton = Tool("직원 호출", () => ShowSupport(true), "WelcomeCall");
        AutomationProperties.SetLiveSetting(staffButton, AutomationLiveSetting.Polite);
        AssistBar.Columns = AssistBar.Children.Count;
        SetStaffStatus(staffStatus);
    }

    private void ResetOptions()
    {
        language = Math.Max(0, Array.FindIndex(Languages, entry => entry.Code == Edition.Language));
        largeText = Edition.Large;
        preferenceEnd = 0;
        Body.LayoutTransform = Transform.Identity;
        if (services == null) staffStatus = "idle";
    }

    private UniformGrid LanguagesRow()
    {
        preferenceEnd = Languages[language].Code != Edition.Language || largeText != Edition.Large ? Environment.TickCount64 + 60000 : 0;
        var choices = new UniformGrid { Columns = ActualWidth < (largeText ? 850 : 735) ? 2 : 4, Margin = new Thickness(-5, 12, -5, 14) };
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
                FontSize = largeText ? 25 : 21
            };
            if (language == n) button.SetResourceReference(BorderBrushProperty, "Accent");
            AutomationProperties.SetName(button, option.Title);
            BindPress(button, () => { language = position; ShowWelcome(); });
            choices.Children.Add(button);
        }
        return choices;
    }

    private FrameworkElement ToolLabel(string label, string? icon)
    {
        var text = new TextBlock { Text = label, TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center };
        if (!welcoming || icon == null || ActualHeight < 700) return text;

        var content = new DockPanel { HorizontalAlignment = HorizontalAlignment.Center };
        var mark = new System.Windows.Shapes.Path
        {
            Width = 24, Height = 24, Data = (Geometry)FindResource(icon),
            Stroke = (Brush)FindResource("Ink"), StrokeThickness = 1.9, StrokeLineJoin = PenLineJoin.Round,
            StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round,
            Margin = new Thickness(0, 0, 9, 0), IsHitTestVisible = false
        };
        content.Children.Add(mark);
        content.Children.Add(text);
        return content;
    }

    private Button Tool(string title, Action run, string? icon = null)
    {
        var button = new Button
        {
            Content = ToolLabel(T(title), icon),
            FontSize = largeText ? 25 : 20, Padding = new Thickness(5, 9, 5, 9),
            BorderBrush = Brushes.Transparent, Margin = new Thickness(4, 0, 4, 0)
        };
        AutomationProperties.SetName(button, T(title));
        if (welcoming) button.Background = Brushes.Transparent;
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
        staffButton.Content = state == "sending"
            ? (object)new Border { Width = 104, Height = 21, CornerRadius = new CornerRadius(10),
                Background = new SolidColorBrush(Color.FromRgb(214,221,232)) }
            : ToolLabel(label, "WelcomeCall");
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
        Scroller.IsEnabled = AssistBar.IsEnabled = SettingsButton.IsEnabled = PreviousButton.IsEnabled = HomeButton.IsEnabled = true;
    }

    private void ShowSupport(bool call)
    {
        CloseSupport();
        if (visit == null) preferenceEnd = Environment.TickCount64 + 60000;
        Scroller.IsEnabled = AssistBar.IsEnabled = SettingsButton.IsEnabled = PreviousButton.IsEnabled = HomeButton.IsEnabled = false;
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
