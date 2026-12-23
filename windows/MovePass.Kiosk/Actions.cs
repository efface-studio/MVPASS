using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using MovePass.Terminal;

namespace MovePass.Kiosk;

public partial class MainWindow
{
    private void Login(bool service)
    {
        visit ??= new Visit(TimeProvider.System);
        Screen(service ? "회원 로그인" : "로그인 출석",
            service ? "현장 접수에 사용할 회원 계정으로 로그인하세요." : "회원 웹에서 사용하는 계정을 입력하세요.",
            "아이디와 비밀번호를 이 기기에 저장하지 않습니다.");
        Line("아이디", 22, true);
        var id = Input("아이디", 64, kind: "login");
        var password = PrivateInput("비밀번호", 256);
        id.MinHeight = password.MinHeight = 84;
        id.FontSize = password.FontSize = 26;
        var submit = Choice(service ? "로그인하고 계속" : "로그인하고 출석", () =>
        {
            string user = id.Text.Trim(), secret = password.Password;
            password.Clear();
            if (!MemberReader.IsLogin(user, secret))
            {
                ShowError("아이디와 비밀번호를 확인해 주세요.");
                return;
            }
            id.Clear();
            _ = Run(async ct => await Result(await station!.LoginAsync(user, secret, service, ct), service, false, ct));
        }, true);
        submit.MinHeight = 86;
        submit.IsDefault = true;
        if (services!.Qr) Choice("QR 코드로 확인", () => Qr(service));
        if (service) Choice("이전", () => Intake(intakeEntry));
        id.Focus();
    }

    private void Qr(bool service)
    {
        visit ??= new Visit(TimeProvider.System);
        Screen(service ? "회원 QR 확인" : "QR 출석",
            "휴대폰의 회원 웹에서 QR 코드를 만들고 카메라 또는 스캐너에 보여 주세요.",
            "QR 코드를 읽는 동안에만 카메라를 사용합니다.");
        var image = new Image { MaxWidth = 436, Height = 230, Stretch = Stretch.Uniform };
        Body.Children.Add(image);
        var scanner = PrivateInput("USB QR 스캐너 입력", 96);
        var stop = CancellationTokenSource.CreateLinkedTokenSource(page.Token);
        var cancel = stop.Token;
        cleanups.Add(() => { image.Source = null; stop.Cancel(); stop.Dispose(); });
        void Submit(string code)
        {
            if (busy || cancel.IsCancellationRequested) return;
            scanner.Clear();
            if (!MemberReader.IsQr(code))
            {
                ShowError("회원 웹에서 새 QR 코드를 열어 주세요.");
                return;
            }
            image.Source = null;
            stop.Cancel();
            _ = Run(async ct => await Result(await station!.PresentAsync(code, service, ct), service, true, ct));
        }
        scanner.PreviewKeyDown += (_, e) =>
        {
            if (e.Key == Key.Enter) { e.Handled = true; Submit(scanner.Password); }
        };
        scanner.PasswordChanged += (_, _) =>
        {
            using var value = scanner.SecurePassword;
            if (value.Length == 48) Submit(scanner.Password);
        };
        if (services!.Login) Choice("회원 아이디로 로그인", () => Login(service));
        scanner.Focus();
        _ = Scan();
        async Task Scan()
        {
            try
            {
                await using var camera = new Camera();
                await camera.ScanAsync(bitmap =>
                {
                    if (cancel.IsCancellationRequested) return;
                    cameraError = false;
                    image.Source = bitmap;
                }, Submit, cancel);
            }
            catch (Exception) when (cancel.IsCancellationRequested) { }
            catch (Exception e) when (CanReport(e) || e is System.ComponentModel.Win32Exception)
            {
                cameraError = true;
                image.Visibility = Visibility.Collapsed;
                image.Source = null;
                ShowError("카메라를 사용할 수 없습니다. USB 스캐너를 사용하거나 담당자에게 문의해 주세요.");
                Choice("카메라 다시 연결", () => Qr(service));
                scanner.Focus();
            }
        }
    }

    private async Task Result(JsonElement reply, bool service, bool qr, CancellationToken cancel)
    {
        cancel.ThrowIfCancellationRequested();
        switch (reply.Text("action"))
        {
            case "attended" or "already_attended" when !service:
                string name = reply.Text("name");
                string affiliation = reply.Text("affiliation");
                string time = TimeText(reply.GetProperty("moment").GetInt64(), "M월 d일 HH:mm");
                Receipt(reply.Text("action") == "attended" ? "출석 완료" : "이미 출석했습니다",
                    $"{name}님 · {affiliation}\n{time}");
                break;
            case "verified" when service:
                visit!.Identify(reply);
                await Desk("", new(), cancel);
                break;
            case "limited":
                Receipt("잠시 후 다시 시도해 주세요", "로그인 시도 횟수가 많습니다. 도움이 필요하면 담당자에게 문의해 주세요.");
                break;
            case "invalid":
                Receipt("회원 정보를 확인해 주세요", qr
                    ? "회원 웹에서 QR 코드를 다시 발급해 주세요."
                    : "아이디와 비밀번호를 확인하거나 담당자에게 문의해 주세요.");
                break;
            default: throw new InvalidDataException();
        }
    }

    private async Task Desk(string command, Dictionary<string, string> values, CancellationToken cancel)
    {
        var reply = await station!.DeskAsync(visit!.Grant, command, values, cancel);
        cancel.ThrowIfCancellationRequested();
        if (reply.Text("action") == "rejected")
        {
            ShowError(reply.Text("reason"));
            return;
        }
        var screen = new DeskPage(reply);
        if (shortcut is { } destination && command.Length == 0)
        {
            shortcut = null;
            if (screen.Shortcut(destination, visit.Grant != null) is { } next)
            {
                await Desk(next, new(), cancel);
                return;
            }
        }
        if (screen.Finished)
        {
            Receipt(screen.Title, screen.Detail, screen.Ticket, 8);
            return;
        }
        if (lastDesk != null) deskTrail.Push(lastDesk, values);
        ShowDesk(screen, new());
    }

    private void ShowDesk(DeskPage screen, Dictionary<string, string> previous)
    {
        lastDesk = screen;
        Screen(screen.Title, screen.Detail, "표시된 일시는 한국 시간 기준입니다.");
        var entries = screen.Fields.Select(field => Editor(previous.TryGetValue(field.Key, out var saved)
            ? field with { Initial = saved } : field)).ToList();
        foreach (var step in screen.Actions)
        {
            var button = Choice(step.Caption, () =>
            {
                Dictionary<string, string>? answers = step.Submit ? Answers(entries) : new();
                if (answers != null) _ = Run(ct => Desk(step.Command, answers, ct));
            }, step.Submit, step.Detail);
            if (screen.Stage == "catalog" && step.Availability != null && !step.Submit)
                Listing(button, step);
        }
        if (deskTrail.Available || intakeEntry != null) Choice("이전", () =>
        {
            if (deskTrail.Available)
            {
                var last = deskTrail.Back();
                ShowDesk(last.Page, last.Answers);
            }
            else
            {
                var entry = intakeEntry;
                ResetVisit();
                Intake(entry);
            }
        });
    }

    private static void Listing(Button button, Step step)
    {
        if (button.Content is not StackPanel labels) return;
        button.Content = null;
        button.MinHeight = 124;
        button.Padding = new Thickness(0, 18, 12, 18);
        button.BorderThickness = new Thickness(0, 1, 0, 0);
        button.Margin = new Thickness(0);
        var row = new DockPanel();
        if (step.Photo is { } key && System.Text.RegularExpressions.Regex.IsMatch(key, @"\A[a-z][a-z0-9-]{0,48}\z"))
        {
            var location = new Uri("catalog/" + key + ".jpg", UriKind.Relative);
            try
            {
                using var stream = Application.GetResourceStream(location)?.Stream;
                if (stream != null)
                {
                    var bitmap = new System.Windows.Media.Imaging.BitmapImage();
                    bitmap.BeginInit();
                    bitmap.CacheOption = System.Windows.Media.Imaging.BitmapCacheOption.OnLoad;
                    bitmap.StreamSource = stream;
                    bitmap.DecodePixelWidth = 440;
                    bitmap.EndInit();
                    bitmap.Freeze();
                    var image = new Border
                    {
                        Background = new ImageBrush(bitmap) { Stretch = Stretch.UniformToFill },
                        Width = 202, Height = 134, CornerRadius = new CornerRadius(10), Margin = new Thickness(0, 0, 26, 0)
                    };
                    DockPanel.SetDock(image, Dock.Left);
                    row.Children.Add(image);
                }
            }
            catch (IOException) { /* Older installations may not have the example. */ }
        }
        var arrow = new TextBlock { Text = "›", FontSize = 32, VerticalAlignment = VerticalAlignment.Center };
        DockPanel.SetDock(arrow, Dock.Right);
        row.Children.Add(arrow);
        labels.VerticalAlignment = VerticalAlignment.Center;
        if (labels.Children[0] is TextBlock title) title.FontSize = 28;
        if (labels.Children.Count > 1 && labels.Children[1] is TextBlock detail) detail.FontSize = 20;
        row.Children.Add(labels);
        button.Content = row;
    }

    private void Unlock()
    {
        visit = new Visit(TimeProvider.System);
        Screen("담당자 확인", "기관 관리자가 이 기기에 발급한 여섯 자리 키를 입력하세요.");
        var code = PrivateInput("담당자 키", 6, digits: true);
        Choice("확인", () =>
        {
            var key = code.Password;
            code.Clear();
            if (key.Length != 6 || !key.All(char.IsAsciiDigit))
            {
                ShowError("숫자 여섯 자리를 입력해 주세요.");
                return;
            }
            _ = Run(async ct =>
            {
                var enrollment = await station!.UnlockAsync(key, ct);
                ct.ThrowIfCancellationRequested();
                if (enrollment == null) { ShowError("담당자 키와 유효 시간을 확인해 주세요."); return; }
                visit!.Operator(enrollment.Expires);
                RegistrationForm(enrollment);
            });
        }, true).IsDefault = true;
        code.Focus();
    }

    private void RegistrationForm(Registration registration)
    {
        string end = TimeText(registration.ValidUntil, "yyyy년 M월 d일 HH:mm");
        Screen("사용자 등록", $"{registration.Site} · {end}까지 이용\n" + registration.Instructions,
            "등록 한 건마다 담당자 확인이 필요합니다.");
        Line("이름 (필수)", 18, true);
        var name = Input("이름", 80);
        Line("소속 (필수)", 18, true);
        var affiliation = Input("소속", 80);
        var fields = registration.Fields.Select(Editor).ToList();
        Choice("등록하기", () =>
        {
            string user = name.Text.Trim(), group = affiliation.Text.Trim();
            if (user.Length == 0 || group.Length == 0 || user.Any(char.IsControl) || group.Any(char.IsControl))
            {
                ShowError("이름과 소속을 확인해 주세요.");
                return;
            }
            var answers = Answers(fields);
            if (answers == null) return;
            _ = Run(async ct =>
            {
                var reply = await station!.RegisterAsync(registration, user, group, answers, ct);
                ct.ThrowIfCancellationRequested();
                switch (reply.Text("action"))
                {
                    case "registered": Receipt("사용자 등록 완료", "사용자 번호 " + reply.Text("employee_no"), seconds: 8); break;
                    case "exists": Receipt("이미 등록된 사용자입니다", "이름과 소속을 확인해 주세요."); break;
                    default: Receipt("등록하지 못했습니다", reply.Optional("reason") ?? "담당자 키와 등록 항목을 확인해 주세요."); break;
                }
            });
        }, true);
    }
}
