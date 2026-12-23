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
        Keyboard.ClearFocus();
        Body.Children.Clear();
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

    private void SetBusy(bool active)
    {
        busy = active;
        Working.Visibility = active ? Visibility.Visible : Visibility.Hidden;
        PreviousButton.IsEnabled = !active;
        Body.IsEnabled = !active;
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

    private PasswordBox PrivateInput(string label, int maxLength, bool paste = false, bool digits = false)
    {
        Line(label, 22, true).Margin = new Thickness(0, 6, 0, 0);
        var input = new PasswordBox { MaxLength = maxLength };
        if (!paste) DataObject.AddPastingHandler(input, (_, e) => e.CancelCommand());
        AddInput(input, label, digits ? InputScopeNameValue.Digits : InputScopeNameValue.Password);
        cleanups.Add(input.Clear);
        return input;
    }

    private TextBox Input(string label, int max, string initial = "", string kind = "text")
    {
        var box = new TextBox { IsUndoEnabled = false, Text = initial, MaxLength = max };
        if (kind == "long")
        {
            box.AcceptsReturn = true;
            box.TextWrapping = TextWrapping.Wrap;
            box.MinLines = 3;
            box.MaxLines = 5;
            box.VerticalScrollBarVisibility = ScrollBarVisibility.Auto;
        }
        var scope = kind switch
        {
            "email" => InputScopeNameValue.EmailSmtpAddress,
            "number" => InputScopeNameValue.Number,
            "phone" => InputScopeNameValue.TelephoneNumber,
            "date" => InputScopeNameValue.Date,
            "time" => InputScopeNameValue.Time,
            "login" => InputScopeNameValue.AlphanumericHalfWidth,
            _ => InputScopeNameValue.Default
        };
        AddInput(box, label, scope);
        cleanups.Add(box.Clear);
        return box;
    }

    private sealed record Entry(Question Field, Control Editor, Func<string> Read);
    private Entry Editor(Question q)
    {
        var title = T(q.Label) + " (" + T(q.Required ? "필수" : "선택") + ")";
        if (q.Kind == "secret")
        {
            if (q.Hint != "") Line(q.Hint, 16, false, "Secondary");
            var hidden = PrivateInput(title, 12, digits: true);
            return new(q, hidden, () => hidden.Password);
        }
        Line(title, 22, true).Margin = new Thickness(0, 10, 0, 1);
        var example = q.Kind switch
        {
            "date" => "연-월-일 (예시 2026-12-24)",
            "time" => "24시간 표기 (예시 14:30)",
            _ => ""
        };
        var hint = string.Join(" · ", new[] { q.Hint, example }.Where(x => x.Length > 0));
        if (hint != "") Line(hint, 16, false, "Secondary").Margin = new Thickness(0, 2, 0, 0);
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
        if (q.Kind == "date")
        {
            var picker = new DatePicker { MinHeight = 62, FontSize = 23, VerticalContentAlignment = VerticalAlignment.Center };
            if (DateTime.TryParseExact(q.Initial, "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.None, out var selected)) picker.SelectedDate = selected;
            AddInput(picker, title);
            return new(q, picker, () => picker.SelectedDate?.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture) ?? "");
        }
        var box = Input(title, q.Kind == "long" ? 500 : 80, q.Initial, q.Kind);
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
                    var count = int.TryParse(box.Text, out int n) ? Math.Clamp(n, q.Minimum, q.Maximum) : q.Minimum;
                    var next = (long)count + delta;
                    if (next >= q.Minimum && next <= q.Maximum) box.Text = next.ToString(System.Globalization.CultureInfo.InvariantCulture);
                };
                DockPanel.SetDock(adjust, dock);
                row.Children.Add(adjust);
            }
            box.TextAlignment = TextAlignment.Center;
            box.Margin = new Thickness(10, 6, 10, 14);
            row.Children.Add(box);
            Body.Children.Add(row);
        }
        return new(q, box, () => box.Text.Replace("\r\n", "\n").Trim());
    }

    private Dictionary<string, string>? Answers(IEnumerable<Entry> entries)
    {
        var results = new Dictionary<string, string>();
        foreach (var row in entries)
        {
            string text = row.Read();
            if (row.Editor is PasswordBox password) password.Clear();
            if (!row.Field.Valid(text))
            {
                ShowError(row.Field.Label + " 항목을 확인해 주세요.");
                row.Editor.BringIntoView();
                row.Editor.Focus();
                return null;
            }
            if (text.Length > 0) results.Add(row.Field.Key, text);
        }
        return results;
    }

    private const string QrIcon = "qr";
    private const string LoginIcon = "login";
    private const string HistoryIcon = "M13,20 H5 Q3,20 3,18 V5 Q3,3 5,3 H17 Q19,3 19,5 V11 M7,8 H15 M7,12 H10 M13,16 A3.5,3.5 0,1 0,20,16 A3.5,3.5 0,1 0,13,16 Z M19,19 L22,22";
    private const string GuestIcon = "M2,20 V18 C2,12 16,12 16,18 V20 M5,7 A4,4 0,1 0,13,7 A4,4 0,1 0,5,7 Z M16,4 C20,5 20,10 16,11 M18,14 Q22,15 22,18 V20";

    private void OnHome(object sender, RoutedEventArgs e) => Home();

    private void Home()
    {
        ResetOptions();
        ShowWelcome();
    }

    private void ShowMenu()
    {
        ResetVisit();
        if (services == null) return;
        bool any = services.Login || services.Qr || services.Onsite;
        Screen(any ? "이용할 서비스를 선택하세요" : "이용 준비 중",
            any ? "" : "기관 담당자에게 문의해 주세요.", "이용을 마치면 화면이 자동으로 닫힙니다.");
        Body.MaxWidth = 900;
        preferenceEnd = Environment.TickCount64 + 60000;
        if (largeText) Line("원하는 메뉴를 누르면 다음 단계가 표시돼요.", 20, false, "Secondary");
        if (services.Qr || services.Login)
        {
            if (services.Onsite) Line("출석 체크", 20, true, "Secondary");
            var attendance = MenuRow(services.Qr && services.Login ? 2 : 1);
            if (services.Qr) MenuButton(attendance, "QR 출석", () => Qr(false), QrIcon, true);
            if (services.Login) MenuButton(attendance, "회원 로그인", () => Login(false), LoginIcon, true);
        }
        if (services.Onsite)
        {
            var labels = services.Shortcuts().Where(s => s != "신청 내역").ToArray();
            if (labels.Length != 0)
            {
                if (services.Qr || services.Login) MenuDivider();
                Line("이용 신청", 19, true, "Secondary");
                var applications = MenuRow(labels.Length > 3 ? 2 : labels.Length);
                foreach (var label in labels)
                {
                    var icon = label switch
                    {
                        "동아리" => "clubs", "장소 대관" => "room", "행사 신청" => "event", _ => "item"
                    };
                    MenuButton(applications, label, () => Intake(label), icon);
                }
            }
        }
        if (services.GuestDesk)
        {
            MenuDivider();
            var actions = MenuRow(2);
            MenuButton(actions, "신청 내역", () => Intake("신청 내역"), HistoryIcon, small: true);
            MenuButton(actions, "현장 접수", () => Intake(null), GuestIcon, small: true);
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

    private void MenuButton(UniformGrid row, string caption, Action action, string icon, bool attendance = false, bool small = false)
    {
        var button = Choice(caption, action, container: row);
        button.Tag = "WelcomeAction";
        button.Margin = new Thickness(7);
        button.Padding = new Thickness(10);
        button.BorderBrush = Brushes.Transparent;
        if (attendance) button.Background = new SolidColorBrush(Color.FromRgb(244,245,247));
        bool spacious = ActualHeight >= 960;
        bool inline = !small && !attendance && row.Columns <= 2 && ActualWidth >= 665;
        double size = small ? 26 : (attendance ? (spacious ? 110 : 80) : (spacious ? 74 : 60));
        button.MinHeight = small ? 70 : inline ? 112 : size + (spacious ? 104 : 76);
        var content = new DockPanel { LastChildFill = true };
        FrameworkElement mark = small
            ? new System.Windows.Shapes.Path
            {
                Data = Geometry.Parse(icon), Stretch = Stretch.Uniform, StrokeThickness = 2,
                StrokeLineJoin = PenLineJoin.Round, StrokeStartLineCap = PenLineCap.Round,
                StrokeEndLineCap = PenLineCap.Round, Stroke = (Brush)FindResource("Ink")
            }
            : new Image
            {
                Source = new System.Windows.Media.Imaging.BitmapImage(new Uri("pack://application:,,,/kiosk/menu/" + icon + ".png")),
                Stretch = Stretch.Uniform
            };
        mark.Height = mark.Width = size;
        mark.Margin = small || inline ? new Thickness(0,0,16,0) : new Thickness(0,0,0,14);
        DockPanel.SetDock(mark, small || inline ? Dock.Left : Dock.Top);
        content.Children.Add(mark);
        if (inline)
        {
            var arrow = new TextBlock { Text = "›", FontSize = 32, Margin = new Thickness(6,0,0,0),
                Foreground = (Brush)FindResource("Secondary"), VerticalAlignment = VerticalAlignment.Center };
            DockPanel.SetDock(arrow, Dock.Right);
            content.Children.Add(arrow);
        }
        content.Children.Add(new TextBlock
        {
            Text = T(caption), TextAlignment = inline ? TextAlignment.Left : TextAlignment.Center,
            TextWrapping = TextWrapping.Wrap, FontSize = attendance ? 28 : small ? 21 : 24,
            VerticalAlignment = VerticalAlignment.Center, FontWeight = FontWeights.Bold
        });
        button.Content = content;
    }

    private void Intake(string? destination)
    {
        intakeEntry = destination;
        shortcut = destination;
        visit = new Visit(TimeProvider.System);
        bool history = destination == "신청 내역";
        bool clubs = destination == "동아리";
        Screen(destination ?? "현장 접수", clubs ? "회원 확인 방법을 선택하세요" : history ? "어떻게 조회할까요?" : "어떻게 신청할까요?",
            clubs ? "회원 확인 후 가입 신청과 활동 출석을 할 수 있어요." :
            history ? "비회원은 신청할 때 받은 접수번호를 준비해 주세요." : "출석은 서비스 메뉴에서 따로 해 주세요.");
        Body.MaxWidth = 860;
        instruction = "본인 확인 방법을 하나 선택하세요.";
        int count = (clubs ? 0 : 1) + (services!.Login ? 1 : 0) + (services.Qr ? 1 : 0);
        var methods = MenuRow(ActualWidth < 620 ? 1 : count);
        if (services.Login) MenuButton(methods, "회원 로그인", () => Login(true), LoginIcon, true);
        if (services.Qr) MenuButton(methods, "회원 QR", () => Qr(true), QrIcon, true);
        if (!clubs) MenuButton(methods, history ? "접수번호 조회" : "비회원 신청",
            () => _ = Run(ct => Desk("", new(), ct)), history ? "history" : "guest", true);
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

    private void Receipt(string title, string detail, string ticket = "", int seconds = 5)
    {
        ResetVisit(ticket.Length > 0 ? 25 : seconds);
        Screen(title, detail);
        if (ticket.Length > 0)
        {
            Line("접수번호", 19, true, "Secondary");
            Line(string.Join("  ", ticket.Chunk(4).Select(group => new string(group))), 36, true);
            Line("조회와 이용 확인에 필요합니다. 접수번호를 따로 적어 두세요.", 18, false, "Secondary");
        }
        Choice("확인", Home, true);
    }

    private async Task Run(Func<CancellationToken, Task> work)
    {
        if (busy || visit == null || station == null) return;
        if (visit.Remaining == 0) { Home(); return; }
        var cancel = page.Token;
        SetBusy(true);
        try { await work(cancel); }
        catch (OperationCanceledException) when (cancel.IsCancellationRequested) { }
        catch (Exception e) when (CanReport(e))
        {
            if (!cancel.IsCancellationRequested)
                Receipt("결과를 확인할 수 없습니다", "다시 신청하기 전에 내역을 확인하거나 담당자에게 문의해 주세요.", seconds: 8);
        }
        finally { if (!cancel.IsCancellationRequested) SetBusy(false); }
    }
}
