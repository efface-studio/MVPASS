using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Media;
using MovePass.Terminal;

namespace MovePass.Kiosk;

public partial class MainWindow
{
    private readonly List<Action> cleanups = new();
    private string? shortcut;
    private string? intakeEntry;
    private DeskPage? lastDesk;
    private readonly DeskTrail deskTrail = new();

    private void Screen(string title, string detail = "", string note = "", bool welcome = false)
    {
        welcoming = welcome;
        ConfirmFrame.Padding = new Thickness(0);
        ConfirmFrame.Background = null;
        ConfirmFrame.MaxWidth = double.PositiveInfinity;
        ContentArea.Background = null;
        confirmationDeadline = 0;
        WelcomeBackdrop.Visibility = welcome ? Visibility.Visible : Visibility.Collapsed;
        TopEdge.BorderThickness = new Thickness(0,0,0,welcome ? 0 : 1);
        LocationLabel.Visibility = welcome ? Visibility.Collapsed : Visibility.Visible;
        SettingsButton.Visibility = services?.Operator == true && visit == null ? Visibility.Visible : Visibility.Collapsed;
        AutomationProperties.SetName(SettingsButton,T("관리자 메뉴"));
        page.Cancel();
        page.Dispose();
        page = new CancellationTokenSource();
        foreach (var close in cleanups) close();
        cleanups.Clear();
        ResetFields();
        Keyboard.ClearFocus();
        Body.Children.Clear();
        WelcomeActions.Children.Clear();
        WelcomeActions.Visibility = welcome ? Visibility.Visible : Visibility.Collapsed;
        Body.VerticalAlignment = welcome ? VerticalAlignment.Top : VerticalAlignment.Center;
        Body.MaxWidth = 720;
        Scroller.ScrollToTop();
        TimerLabel.Visibility = Visibility.Collapsed;
        PreviousButton.Visibility = Visibility.Collapsed;
        HomeButton.Visibility = visit != null ? Visibility.Visible : Visibility.Collapsed;
        SetBusy(false);
        StartPageSupport();
        Status.Foreground = (Brush)FindResource("Secondary");
        Status.Text = T(note);
        if (welcome) return;
        var heading = Line(title, 34, true);
        AutomationProperties.SetHeadingLevel(heading, AutomationHeadingLevel.Level1);
        if (detail.Length != 0) Line(detail, 19, false, "Secondary");
        if (visit != null) visit.Touch();
    }

    private TextBlock Line(string text, double size = 19, bool bold = false, string color = "Ink")
    {
        var label = new TextBlock
        {
            Text = T(text),
            Margin = new Thickness(0, 0, 0, size >= 28 ? 16 : 10),
            TextWrapping = TextWrapping.Wrap,
            FontSize = size,
            FontWeight = bold ? FontWeights.Bold : FontWeights.Normal,
            Foreground = (Brush)FindResource(color)
        };
        Body.Children.Add(label);
        return label;
    }

    private Button Choice(string caption, Action action, bool primary = false, string detail = "", Panel? container = null)
    {
        var button = ChoiceButton(caption, primary, detail, container);
        BindPress(button, action);
        return button;
    }

    private void BindPress(Button button, Action action)
    {
        var screen = page.Token;
        button.Click += (_, _) => { if (!busy && !screen.IsCancellationRequested) action(); };
    }

    private Button ChoiceButton(string caption, bool primary = false, string detail = "", Panel? container = null)
    {
        var button = new Button
        {
            Margin = new Thickness(0, 10, 0, 0),
            HorizontalContentAlignment = HorizontalAlignment.Stretch,
            IsDefault = false
        };
        if (primary) button.Style = (Style)FindResource("Action");
        var lines = new StackPanel();
        lines.Children.Add(new TextBlock
        {
            Text = T(caption),
            TextWrapping = TextWrapping.Wrap,
            FontSize = primary ? 25 : 23,
            TextAlignment = detail.Length > 0 ? TextAlignment.Left : TextAlignment.Center
        });
        if (detail.Length != 0) lines.Children.Add(new TextBlock
        {
            Text = T(detail),
            TextWrapping = TextWrapping.Wrap,
            FontSize = 17,
            Margin = new Thickness(0, 6, 0, 0),
            FontWeight = FontWeights.Normal,
            Opacity = primary ? 1 : 0.86
        });
        button.Content = lines;
        AutomationProperties.SetName(button, (T(caption) + " " + T(detail)).Trim());
        (container ?? Body).Children.Add(button);
        return button;
    }

    private void ShowError(string message)
    {
        Status.Text = T(message);
        Status.Foreground = new SolidColorBrush(Color.FromRgb(170, 42, 28));
    }

    private void SetBusy(bool active, LoadingLayout layout = LoadingLayout.Result)
    {
        busy = active;
        PreviousButton.IsEnabled = HomeButton.IsEnabled = SettingsButton.IsEnabled = !active;
        WelcomeActions.IsEnabled = AssistBar.IsEnabled = Body.IsEnabled = !active;
        ContentArea.Visibility = active ? Visibility.Hidden : Visibility.Visible;
        Working.Visibility = active ? Visibility.Visible : Visibility.Collapsed;
        if (active)
        {
            var skeleton = new KioskSkeleton(layout);
            Working.Child = skeleton;
            AutomationProperties.SetName(Working,T(skeleton.Message));
            Working.Focus();
        }
        else Working.Child = null;
    }

    private void AddInput(Control control, string title, InputScopeNameValue scope = InputScopeNameValue.Default)
    {
        AutomationProperties.SetName(control, title);
        control.ContextMenu = null;
        control.AllowDrop = false;
        control.InputScope = new InputScope { Names = { new InputScopeName(scope) } };
        DataObject.AddCopyingHandler(control, (_, e) => e.CancelCommand());
        Body.Children.Add(control);
    }

    private PasswordBox ScannerInput(string label, int maxLength)
    {
        Line(label, 22, true).Margin = new Thickness(0, 6, 0, 0);
        var input = new PasswordBox { MaxLength = maxLength };
        InputMethod.SetIsInputMethodEnabled(input, false);
        DataObject.AddPastingHandler(input, (_, e) => e.CancelCommand());
        AddInput(input, label, InputScopeNameValue.Password);
        cleanups.Add(input.Clear);
        return input;
    }

    private sealed record Entry(Question Field, Control Editor, Func<string> Read);
    private Entry Editor(Question q)
    {
        var title = T(q.Label) + " (" + T(q.Required ? "필수" : "선택") + ")";
        if (q.Kind == "secret")
        {
            if (q.Hint != "") Line(q.Hint, 16, false, "Secondary");
            Line(title, 22, true);
            var hidden = Input(title, kind: q.Keyboard);
            return new(q, hidden, () => hidden.Text);
        }
        Line(title, 22, true).Margin = new Thickness(0, 10, 0, 1);
        var hint = q.Hint is "YYYY-MM-DD" or "24시간 기준 HH:MM" ? "" : q.Hint;
        if (hint != "") Line(hint, 16, false, "Secondary").Margin = new Thickness(0, 2, 0, 0);
        if (q.Kind is "date" or "time" or "select" or "check") fields.Add(null);
        if (q.Kind == "check")
        {
            var check = new CheckBox
            {
                Content = T("확인"),
                IsChecked = q.Initial == "확인",
                FontSize = 20,
                Padding = new Thickness(10, 12, 16, 12),
                VerticalContentAlignment = VerticalAlignment.Center,
                HorizontalAlignment = HorizontalAlignment.Stretch,
                MinHeight = 68
            };
            check.Click += (_, _) => DismissPad();
            AddInput(check, title);
            return new(q, check, () => check.IsChecked == true ? "확인" : "");
        }
        if (q.Kind == "select")
        {
            var selected = q.Choices.Contains(q.Initial) ? q.Initial : "";
            var options = new UniformGrid
            {
                Columns = ActualWidth < 620 || q.Choices.Any(option => option.Length > 14) ? 1 :
                    q.Choices.Length == 3 && q.Choices.All(option => option.Length <= 7) ? 3 : Math.Min(2, q.Choices.Length)
            };
            var buttons = new List<Button>();
            void Update(string value)
            {
                DismissPad();
                selected = value;
                for (int i = 0; i < buttons.Count; i++)
                {
                    var picked = q.Choices[i] == selected;
                    var option = buttons[i];
                    option.SetResourceReference(Control.BorderBrushProperty, picked ? "Accent" : "Line");
                    option.SetResourceReference(Control.ForegroundProperty, picked ? "Accent" : "Ink");
                    option.BorderThickness = new Thickness(picked ? 3 : 1.5);
                    ((TextBlock)option.Content).Text = (picked ? "✓  " : "○  ") + q.Choices[i];
                    AutomationProperties.SetItemStatus(option, picked ? "선택됨" : "선택 안 됨");
                }
            }
            foreach (string option in q.Choices)
            {
                var button = Choice(option, () => Update(!q.Required && selected == option ? "" : option), container: options);
                button.MinHeight = 82;
                button.Padding = new Thickness(10);
                button.Margin = new Thickness(4, 6, 4, 6);
                button.Content = new TextBlock { TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center };
                AutomationProperties.SetName(button, title + " " + option);
                buttons.Add(button);
            }
            Body.Children.Add(options);
            if (!q.Required) Choice("선택 해제", () => Update(""));
            Update(selected);
            return new(q, buttons[0], () => selected);
        }
        if (q.Kind is "date" or "time") return CalendarEditor(q,title);
        var kind = q.Keyboard;
        var box = Input(title, q.Initial, kind);
        if (q.Kind == "number" && q.Increment > 0 && q.Maximum >= q.Minimum)
        {
            Body.Children.Remove(box);
            var row = new DockPanel();
            foreach (var (sign, delta, name, dock) in new[] { ("−", -q.Increment, " 줄이기", Dock.Left), ("+", q.Increment, " 늘리기", Dock.Right) })
            {
                var adjust = new Button { Content = sign, Width = 82, FontSize = 28, Margin = new Thickness(0, 6, 0, 14) };
                AutomationProperties.SetName(adjust, title + name);
                adjust.Click += (_, _) =>
                {
                    DismissPad();
                    var count = int.TryParse(box.Text, out int n) ? Math.Clamp(n, q.Minimum, q.Maximum) : q.Minimum;
                    var next = (long)count + delta;
                    if (next >= q.Minimum && next <= q.Maximum) box.Text = next.ToString(System.Globalization.CultureInfo.InvariantCulture);
                };
                DockPanel.SetDock(adjust, dock);
                row.Children.Add(adjust);
            }
            box.Margin = new Thickness(10, 6, 10, 14);
            row.Children.Add(box);
            Body.Children.Add(row);
        }
        return new(q, box, () => box.Text.Replace("\r\n", "\n").Trim());
    }

    private Dictionary<string, string>? Answers(IEnumerable<Entry> entries)
    {
        DismissPad();
        var results = new Dictionary<string, string>();
        foreach (var row in entries)
        {
            string text = row.Read();
            if (row.Editor is FieldButton { Kind: "secret" or "password" } ticket) ticket.Text = "";
            if (!row.Field.Valid(text))
            {
                ShowError(row.Field.Label + " 항목을 확인해 주세요.");
                row.Editor.BringIntoView();
                if (row.Editor is FieldButton field) OpenPad(field);
                else row.Editor.Focus();
                return null;
            }
            if (text.Length > 0) results.Add(row.Field.Key, text);
        }
        return results;
    }

    private const string QrIcon = "qr";
    private const string LoginIcon = "login";

    private void OnHome(object sender, RoutedEventArgs e) => Home();

    private void Home()
    {
        if (services == null && vault == null && !connecting) { Connect(); return; }
        ApplyDisplay();
        ResetOptions();
        ShowWelcome();
    }

    private void ShowMenu()
    {
        ResetVisit();
        if (services == null) return;
        if (!services.Available) { ShowWelcome(); return; }
        Screen("이용할 서비스를 선택하세요", note: "이용을 마치면 화면이 자동으로 닫힙니다.");
        Body.MaxWidth = 900;
        preferenceEnd = Environment.TickCount64 + 60000;
        if (largeText) Line("원하는 메뉴를 누르면 다음 단계가 표시돼요.", 20, false, "Secondary");
        if (services.MethodCount > 0)
        {
            if (services.Onsite) Line("출석 체크", 20, true, "Secondary");
            var attendance = MenuRow(services.MethodCount);
            if (services.ShowFaceInfo)
            {
                var note = Line("이 기기는 얼굴 인증을 지원하지 않아요.", 19, false, "Secondary");
                note.Text += " " + T(services.Qr || services.Login ? "다른 출석 방법을 선택해 주세요." : "기관 담당자에게 문의해 주세요.");
                note.Visibility = Visibility.Collapsed;
                MenuButton(attendance, "얼굴 인증", () =>
                    note.Visibility = note.IsVisible ? Visibility.Collapsed : Visibility.Visible,
                    "face", true, "지원 안 됨");
            }
            if (services.Qr) MenuButton(attendance, "QR 출석", () => Qr(false), QrIcon, true);
            if (services.Login) MenuButton(attendance, "회원 로그인", () => Login(false), LoginIcon, true);
        }
        if (services.Onsite)
        {
            var labels = services.Shortcuts().Where(s => s != "신청 내역").ToArray();
            if (labels.Length != 0)
            {
                if (services.MethodCount > 0) MenuDivider();
                Line("이용 신청", 19, true, "Secondary");
                var applications = MenuRow(labels.Length > 3 ? 2 : labels.Length);
                foreach (var label in labels)
                {
                    var icon = label switch
                    {
                        "동아리" => "clubs", "회원가입" => LoginIcon, "장소 대관" => "room", "행사 신청" => "event", _ => "item"
                    };
                    MenuButton(applications, services.Display(label), () => Intake(label), icon);
                }
            }
        }
        if (services.GuestDesk)
        {
            MenuDivider();
            var actions = MenuRow(2);
            MenuButton(actions, "신청 내역", () => Intake("신청 내역"), "history");
            MenuButton(actions, "현장 접수", () => Intake(null), "guest");
        }

    }

    private void MenuDivider() => Body.Children.Add(new Border
    {
        Background = (Brush)FindResource("Line"),
        Height = 1, Margin = new Thickness(0, 14, 0, 14)
    });

    private UniformGrid MenuRow(int columns)
    {
        var row = new UniformGrid { Columns = (ActualWidth < 730 && largeText) || ActualWidth < 505 ? 1 : columns };
        Body.Children.Add(row);
        return row;
    }

    private void MenuButton(UniformGrid row, string caption, Action action, string icon,
        bool attendance = false, string? note = null)
    {
        var button = Choice(caption, action, container: row);
        button.Tag = "WelcomeAction";
        button.Margin = new Thickness(7);
        button.Padding = new Thickness(10);
        button.BorderBrush = Brushes.Transparent;
        if (attendance) button.Background = new SolidColorBrush(Color.FromRgb(244,245,247));
        bool spacious = ActualHeight >= 960;
        bool inline = !attendance && row.Columns <= 2 && ActualWidth >= 665;
        double size = attendance ? (spacious ? 110 : 80) : (spacious ? 74 : 60);
        button.MinHeight = inline ? 112 : size + (spacious ? 104 : 76);
        var content = new DockPanel { LastChildFill = true };
        var mark = new Image
        {
            Source = new System.Windows.Media.Imaging.BitmapImage(new Uri("pack://application:,,,/kiosk/menu/" + icon + ".png")),
            Stretch = Stretch.Uniform
        };
        mark.Height = mark.Width = size;
        mark.Margin = inline ? new Thickness(0,0,16,0) : new Thickness(0,0,0,14);
        DockPanel.SetDock(mark, inline ? Dock.Left : Dock.Top);
        content.Children.Add(mark);
        if (inline)
        {
            var arrow = new TextBlock { Text = "›", FontSize = 32, Margin = new Thickness(6,0,0,0),
                Foreground = (Brush)FindResource("Secondary"), VerticalAlignment = VerticalAlignment.Center };
            DockPanel.SetDock(arrow, Dock.Right);
            content.Children.Add(arrow);
        }
        if (note != null)
        {
            var label = new TextBlock
            {
                Text = T(note), FontSize = 17, FontWeight = FontWeights.SemiBold,
                TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center,
                Foreground = (Brush)FindResource("Secondary"), Margin = new Thickness(0,5,0,0)
            };
            DockPanel.SetDock(label, Dock.Bottom);
            content.Children.Add(label);
            System.Windows.Automation.AutomationProperties.SetHelpText(button,T(note));
        }
        content.Children.Add(new TextBlock
        {
            Text = T(caption), TextAlignment = inline ? TextAlignment.Left : TextAlignment.Center,
            TextWrapping = TextWrapping.Wrap, FontSize = attendance ? 28 : 24,
            VerticalAlignment = VerticalAlignment.Center, FontWeight = FontWeights.Bold
        });
        button.Content = content;
    }

    private void Intake(string? destination)
    {
        if (services == null || destination == "회원가입" && !services.Signup) return;
        intakeEntry = destination;
        shortcut = destination;
        visit = new Visit(TimeProvider.System);
        if (destination == "회원가입")
        {
            _ = Run(ct => Desk("", new(), ct), LoadingLayout.Form);
            return;
        }
        bool facility = services.OffersLookup(destination);
        bool guest = services.GuestAllowed(destination);
        bool history = destination == "신청 내역";
        bool clubs = destination == "동아리";
        Screen(services.Display(destination ?? "현장 접수"), clubs || facility ? "회원 확인 방법을 선택하세요" : history ? "어떻게 조회할까요?" : "어떻게 신청할까요?",
            facility ? "회원 확인 후 공간 이용을 시작하거나 종료할 수 있어요." :
            clubs ? "회원 확인 후 가입 신청과 활동 출석을 할 수 있어요." :
            history ? "비회원은 신청할 때 받은 접수번호를 준비해 주세요." : "출석은 서비스 메뉴에서 따로 해 주세요.");
        Body.MaxWidth = 860;
        instruction = "본인 확인 방법을 하나 선택하세요.";
        int count = (guest ? 1 : 0) + (services.Login ? 1 : 0) + (services.Qr ? 1 : 0);
        if (count == 0) { ShowMenu(); return; }
        var methods = MenuRow(ActualWidth < 620 ? 1 : count);
        if (services.Login) MenuButton(methods, "회원 로그인", () => Login(true), LoginIcon, true);
        if (services.Qr) MenuButton(methods, "회원 QR", () => Qr(true), QrIcon, true);
        if (guest) MenuButton(methods, history ? "접수번호 조회" : facility ? "회원 정보로 확인" : "비회원 신청",
            () => _ = Run(ct => Desk("", new(), ct), history ? LoadingLayout.Form : LoadingLayout.List), history ? "history" : "guest", true);
    }

    private void ResetVisit(int seconds = 0)
    {
        shortcut = null;
        intakeEntry = null;
        lastDesk = null;
        deskTrail.Clear();
        var old = visit?.Clear(seconds);
        if (seconds == 0) visit = null;
        if (old != null && station != null) _ = CloseGrant(station, old);
    }

    private static async Task CloseGrant(Station device, string grant)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        try { await device.EndAsync(grant, timeout.Token); }
        catch (Exception e) when (CanReport(e)) { /* Expiry and the next sign-in also invalidate the grant. */ }
    }

    private void Receipt(string title, string detail, string ticket = "", int seconds = 5, bool success = true)
    {
        ResetVisit(ticket.Length > 0 ? 25 : seconds);
        Screen(title, detail);
        foreach (var text in Body.Children.OfType<TextBlock>())
        {
            text.TextAlignment = TextAlignment.Center;
            text.FontSize = Math.Max(22,text.FontSize);
        }
        Body.Children.Insert(0,new Border
        {
            Width = 96, Height = 96, Margin = new Thickness(0,12,0,24), CornerRadius = new CornerRadius(48),
            Background = new SolidColorBrush(success ? Color.FromRgb(8,117,77) : Color.FromRgb(179,52,44)),
            Child = new TextBlock { Text = success ? "✓" : "!", FontSize = 54, FontWeight = FontWeights.Bold,
                VerticalAlignment = VerticalAlignment.Center, HorizontalAlignment = HorizontalAlignment.Center,
                Foreground = Brushes.White }
        });
        if (ticket.Length > 0)
        {
            Line("접수번호", 21, true, "Secondary").TextAlignment = TextAlignment.Center;
            Line(string.Join("  ", ticket.Chunk(4).Select(group => new string(group))), 40, true).TextAlignment = TextAlignment.Center;
            Line("조회와 이용 확인에 필요합니다. 접수번호를 따로 적어 두세요.", 19, false, "Secondary").TextAlignment = TextAlignment.Center;
        }
        Choice("확인", Home, true);
    }

    private async Task Run(Func<CancellationToken, Task> work, LoadingLayout layout = LoadingLayout.Result)
    {
        if (busy || visit == null || station == null) return;
        if (visit.Remaining == 0) { Home(); return; }
        var cancel = page.Token;
        SetBusy(true,layout);
        try { await work(cancel); }
        catch (OperationCanceledException) when (cancel.IsCancellationRequested) { }
        catch (Exception e) when (CanReport(e))
        {
            if (!cancel.IsCancellationRequested)
                Receipt("결과를 확인할 수 없습니다", "다시 신청하기 전에 내역을 확인하거나 담당자에게 문의해 주세요.", seconds: 8, success:false);
        }
        finally { if (!cancel.IsCancellationRequested) SetBusy(false); }
    }
}
