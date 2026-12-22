using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using MovePass.Terminal;

namespace MovePass.Kiosk;

public partial class MainWindow
{
    private readonly List<Action> cleanups = new();

    private void Screen(string title, string detail = "", string note = "")
    {
        page.Cancel();
        page.Dispose();
        page = new CancellationTokenSource();
        foreach (var close in cleanups) close();
        cleanups.Clear();
        Keyboard.ClearFocus();
        Body.Children.Clear();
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

    private Button Choice(string caption, Action action, bool primary = false, string detail = "")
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
            FontSize = primary ? 23 : 20,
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
        Body.Children.Add(button);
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
        var box = Input(title, q.Kind == "long" ? 500 : 80, q.Initial, q.Kind);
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
        Screen(any ? "무엇을 도와드릴까요?" : "이용 준비 중",
            any ? "이용하실 메뉴를 선택해 주세요." : "기관 담당자에게 문의해 주세요.",
            "이용을 마치면 화면이 자동으로 닫힙니다.");
        if (services.Qr)
            Choice("QR 출석", () => Qr(false), true, "회원 웹에서 만든 QR 코드를 보여 주세요.");
        if (services.Login)
            Choice("회원 아이디로 로그인", () => Login(false), !services.Qr, "아이디와 비밀번호로 출석합니다.");
        if (services.Onsite)
            Choice("현장 접수", Intake, false, "신청 · 이용 확인 · 내역 조회");
        if (services.Operator)
            Choice("담당자용 사용자 등록", Unlock);
    }

    private void Intake()
    {
        visit = new Visit(TimeProvider.System);
        Screen("현장 접수", "등록된 회원은 본인 확인 후 내 신청 내역을 볼 수 있습니다.",
            "현장 접수에서 본인을 확인해도 출석이 기록되지 않습니다.");
        if (services!.Login) Choice("회원 아이디로 로그인", () => Login(true), true);
        if (services.Qr) Choice("회원 QR로 확인", () => Qr(true), !services.Login);
        Choice("비회원 접수 · 접수번호 조회", () => _ = Run(ct => Desk("", new(), ct)), !services.Login && !services.Qr);
    }

    private void ResetVisit(int seconds = 0)
    {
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
