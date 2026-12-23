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

    private void Screen(string title, string detail = "", string note = "")
    {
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
        HomeButton.Visibility = visit != null ? Visibility.Visible : Visibility.Collapsed;
        SetBusy(false);
        Status.Foreground = (Brush)FindResource("Secondary");
        Status.Text = note;
        var heading = Line(title, 34, true);
        AutomationProperties.SetHeadingLevel(heading, AutomationHeadingLevel.Level1);
        if (detail.Length != 0) Line(detail, 19, false, "Secondary");
        if (visit != null) visit.Touch();
    }

    private TextBlock Line(string text, double size = 19, bool bold = false, string color = "Ink")
    {
        var label = new TextBlock
        {
            Text = text,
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
            Text = caption,
            TextWrapping = TextWrapping.Wrap,
            FontSize = primary ? 25 : 23,
            TextAlignment = detail.Length > 0 ? TextAlignment.Left : TextAlignment.Center
        });
        if (detail.Length != 0) lines.Children.Add(new TextBlock
        {
            Text = detail,
            TextWrapping = TextWrapping.Wrap,
            FontSize = 17,
            Margin = new Thickness(0, 6, 0, 0),
            FontWeight = FontWeights.Normal,
            Opacity = primary ? 1 : 0.86
        });
        button.Content = lines;
        AutomationProperties.SetName(button, (caption + " " + detail).Trim());
        var screen = page.Token;
        button.Click += (_, _) => { if (!busy && !screen.IsCancellationRequested) action(); };
        (container ?? Body).Children.Add(button);
        return button;
    }

    private void ShowError(string message)
    {
        Status.Text = message;
        Status.Foreground = new SolidColorBrush(Color.FromRgb(170, 42, 28));
    }

    private void SetBusy(bool active)
    {
        busy = active;
        Working.Visibility = active ? Visibility.Visible : Visibility.Hidden;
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
        Line(label, 18, true).Margin = new Thickness(0, 6, 0, 0);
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
        var title = q.Label + (q.Required ? " (필수)" : " (선택)");
        if (q.Kind == "secret")
        {
            if (q.Hint != "") Line(q.Hint, 16, false, "Secondary");
            var hidden = PrivateInput(title, 12, digits: true);
            return new(q, hidden, () => hidden.Password);
        }
        Line(title, 18, true).Margin = new Thickness(0, 10, 0, 1);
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
                Content = "확인",
                IsChecked = q.Initial == "확인",
                FontSize = 20,
                Padding = new Thickness(10, 12, 16, 12),
                VerticalContentAlignment = VerticalAlignment.Center,
                HorizontalAlignment = HorizontalAlignment.Stretch,
                MinHeight = 52
            };
            AddInput(check, title);
            return new(q, check, () => check.IsChecked == true ? "확인" : "");
        }
        if (q.Kind == "select")
        {
            var choices = new ComboBox { MaxDropDownHeight = 320 };
            choices.Items.Add(new ComboBoxItem { Content = "선택해 주세요", Tag = "", MinHeight = 44 });
            foreach (string option in q.Choices)
                choices.Items.Add(new ComboBoxItem { Content = option, Tag = option, MinHeight = 44 });
            choices.SelectedIndex = 1 + Array.IndexOf(q.Choices, q.Initial);
            AddInput(choices, title);
            return new(q, choices, () => (choices.SelectedItem as ComboBoxItem)?.Tag as string ?? "");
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

    private void OnHome(object sender, RoutedEventArgs e) => Home();

    private void Home()
    {
        ResetVisit();
        if (services == null) return;
        bool any = services.Login || services.Qr || services.Onsite;
        Screen(any ? "이용할 서비스를 선택하세요" : "이용 준비 중",
            any ? "" : "기관 담당자에게 문의해 주세요.", "이용을 마치면 화면이 자동으로 닫힙니다.");
        Body.MaxWidth = 900;
        if (services.Qr || services.Login)
        {
            var attendance = MenuRow(services.Qr && services.Login ? 2 : 1);
            if (services.Qr) MenuButton(attendance, "QR 출석", () => Qr(false), "M2,6 V4 Q2,2 4,2 H6 M18,2 H20 Q22,2 22,4 V6 M22,18 V20 Q22,22 20,22 H18 M6,22 H4 Q2,22 2,20 V18 M6,6 H10 V10 H6 Z M14,6 H18 V10 H14 Z M6,14 H10 V18 H6 Z M14,14 H15 V16 M18,14 V14.2 M14,18 H14.2 M18,17 V18", true);
            if (services.Login) MenuButton(attendance, "회원 로그인", () => Login(false), "M2,12 A10,10 0,1 0,22,12 A10,10 0,1 0,2,12 Z M8.5,9.5 A3.5,3.5 0,1 0,15.5,9.5 A3.5,3.5 0,1 0,8.5,9.5 Z M5,19 C6,13 18,13 19,19", true);
        }
        if (services.Onsite)
        {
            var labels = services.Shortcuts().Where(s => s != "신청 내역").ToArray();
            if (labels.Length != 0)
            {
                MenuDivider();
                Line("이용 신청", 19, true, "Secondary");
                var applications = MenuRow(labels.Length);
                foreach (var label in labels)
                {
                    var icon = label switch
                    {
                        "장소 대관" => "M2,21 H22 M4,21 V4 H11 M19,21 V4 L9,2 V21 M12,12 V13",
                        "행사 신청" => "M13,20 H5 Q3,20 3,18 V6 Q3,4 5,4 H18 Q20,4 20,6 V10 M3,9 H20 M7,2 V6 M16,2 V6 M7,13 H8 M11,13 H12 M7,16 H8 M14,17.5 A4,4 0,1 0,22,17.5 A4,4 0,1 0,14,17.5 Z M16.4,17.5 H19.6 M18,16 V19",
                        _ => "M12,2 L21,7 V17 L12,22 L3,17 V7 Z M3,7 L12,12 L21,7 M12,12 V22 M7.5,4.5 L16.5,9.5 V13"
                    };
                    MenuButton(applications, label, () => Intake(label), icon);
                }
            }
            MenuDivider();
            var actions = MenuRow(2);
            MenuButton(actions, "신청 내역", () => Intake("신청 내역"), "M13,20 H5 Q3,20 3,18 V5 Q3,3 5,3 H17 Q19,3 19,5 V11 M7,8 H15 M7,12 H10 M13,16 A3.5,3.5 0,1 0,20,16 A3.5,3.5 0,1 0,13,16 Z M19,19 L22,22", small: true);
            MenuButton(actions, "현장 접수", () => Intake(null), "M2,20 V18 C2,12 16,12 16,18 V20 M5,7 A4,4 0,1 0,13,7 A4,4 0,1 0,5,7 Z M16,4 C20,5 20,10 16,11 M18,14 Q22,15 22,18 V20", small: true);
        }
        if (services.Operator)
            Choice("담당자용 사용자 등록", Unlock);
    }

    private void MenuDivider() => Body.Children.Add(new Border
    {
        Background = (Brush)FindResource("Line"),
        Height = 1, Margin = new Thickness(0, 14, 0, 14)
    });

    private UniformGrid MenuRow(int columns)
    {
        var row = new UniformGrid { Columns = columns };
        Body.Children.Add(row);
        return row;
    }

    private void MenuButton(Panel row, string caption, Action action, string geometry, bool attendance = false, bool small = false)
    {
        var button = Choice(caption, action, container: row);
        button.Margin = new Thickness(2);
        button.BorderBrush = Brushes.Transparent;
        button.Padding = new Thickness(4, 8, 4, 8);
        bool spacious = ActualHeight > 900;
        double size = small ? 30 : (attendance ? (spacious ? 80 : 58) : (spacious ? 56 : 40));
        button.MinHeight = small ? 70 : size + (spacious ? 104 : 68);
        var content = new StackPanel
        {
            Orientation = small ? Orientation.Horizontal : Orientation.Vertical,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center
        };
        var mark = new System.Windows.Shapes.Path
        {
            Data = Geometry.Parse(geometry), Stretch = Stretch.Uniform,
            Width = size, Height = size, StrokeThickness = size / 13,
            StrokeLineJoin = PenLineJoin.Round, StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round,
            HorizontalAlignment = HorizontalAlignment.Center,
            Margin = small ? new Thickness(0, 0, 12, 0) : new Thickness(0, 0, 0, spacious ? 20 : 12)
        };
        mark.SetResourceReference(System.Windows.Shapes.Shape.StrokeProperty, attendance ? "Accent" : "Ink");
        content.Children.Add(mark);
        content.Children.Add(new TextBlock
        {
            Text = caption, TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.Wrap,
            FontSize = attendance ? 28 : small ? 21 : 24, VerticalAlignment = VerticalAlignment.Center
        });
        button.Content = content;
    }

    private void Intake(string? destination)
    {
        intakeEntry = destination;
        shortcut = destination;
        visit = new Visit(TimeProvider.System);
        Screen(destination ?? "현장 접수", "등록된 회원은 본인 확인 후 내 신청 내역을 볼 수 있습니다.",
            "현장 접수에서 본인을 확인해도 출석이 기록되지 않습니다.");
        if (services!.Login) Choice("회원 아이디로 로그인", () => Login(true), true);
        if (services.Qr) Choice("회원 QR로 확인", () => Qr(true), !services.Login);
        Choice(destination == "신청 내역" ? "접수번호로 조회" : "비회원으로 계속",
            () => _ = Run(ct => Desk("", new(), ct)), !services.Login && !services.Qr);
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
