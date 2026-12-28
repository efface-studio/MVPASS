using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using MovePass.Terminal;

namespace MovePass.Kiosk;

public partial class MainWindow
{
    // Only compiled catalogue resources. Bound retention separately from the current page.
    private readonly Dictionary<string, BitmapImage> thumbnails = new(StringComparer.Ordinal);
    private BitmapImage? CatalogImage(string key)
    {
        if (thumbnails.TryGetValue(key, out var image)) return image;
        if (!System.Text.RegularExpressions.Regex.IsMatch(key, @"\A[a-z][a-z0-9-]{0,48}\z")) return null;
        try
        {
            using var stream = Application.GetResourceStream(new Uri("catalog/" + key + ".jpg", UriKind.Relative))?.Stream;
            if (stream == null) return null;
            image = new BitmapImage();
            image.BeginInit();
            image.CacheOption = BitmapCacheOption.OnLoad;
            image.StreamSource = stream;
            image.DecodePixelWidth = 440;
            image.EndInit();
            image.Freeze();
            if (thumbnails.Count >= 8) thumbnails.Remove(thumbnails.Keys.First());
            thumbnails[key] = image;
            return image;
        }
        catch (IOException) { return null; }
    }

    private void Qr(bool service)
    {
        visit ??= new Visit(TimeProvider.System);
        Screen(service ? "회원 QR 확인" : "QR 출석",
            "휴대폰의 회원 웹에서 QR 코드를 만들고 카메라 또는 스캐너에 보여 주세요.",
            "QR 코드를 읽는 동안에만 카메라를 사용합니다.");
        instruction = "회원 QR을 카메라에 보여 주세요.";
        var image = new Image { MaxWidth = 436, Height = 230, Stretch = Stretch.Uniform };
        Body.Children.Add(image);
        var scanner = ScannerInput("USB QR 스캐너 입력", 96);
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
            _ = Run(ct => Result(device => device.PresentAsync(code, service, ct), service, true, ct),service ? LoadingLayout.List : LoadingLayout.Result);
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

    private async Task Result(Func<Station,Task<JsonElement>> send, bool service, bool qr, CancellationToken cancel)
    {
        if (station is not { } device || visit is not { } current) return;
        long sent = TimeProvider.System.GetTimestamp();
        var reply = await send(device);
        var token = Visit.VerifiedToken(reply);
        if (cancel.IsCancellationRequested || current != visit || current.Remaining == 0)
        {
            if (token != null) _ = CloseGrant(device, token);
            if (!cancel.IsCancellationRequested && current == visit) Home();
            return;
        }
        switch (reply.Text("action"))
        {
            case "attended" or "already_attended" when !service:
                string name = reply.Text("name");
                string affiliation = reply.Text("affiliation");
                string time = TimeText(reply.GetProperty("moment").GetInt64(), "M월 d일 HH:mm");
                Receipt(reply.Text("action") == "attended" ? "출석 완료" : "이미 출석했습니다",
                    $"{name}님 · {affiliation}\n{time}");
                break;
            case "verified":
                try
                {
                    if (!service) throw new InvalidDataException();
                    current.Identify(reply, sent);
                }
                catch
                {
                    if (token != null) _ = CloseGrant(device, token);
                    throw;
                }
                await Desk("", new(), cancel);
                break;
            case "limited":
                Receipt("잠시 후 다시 시도해 주세요", "로그인 시도 횟수가 많습니다. 도움이 필요하면 담당자에게 문의해 주세요.", success:false);
                break;
            case "invalid":
                Receipt("회원 정보를 확인해 주세요", qr
                    ? "회원 웹에서 QR 코드를 다시 발급해 주세요."
                    : "아이디와 비밀번호를 확인하거나 담당자에게 문의해 주세요.", success:false);
                break;
            default: throw new InvalidDataException();
        }
    }

    private async Task Desk(string command, Dictionary<string, string> values, CancellationToken cancel)
    {
        if (visit is not { } current || current.Remaining == 0) { Home(); return; }
        var reply = await station!.DeskAsync(current.Grant, command, values, cancel);
        cancel.ThrowIfCancellationRequested();
        if (visit != current) return;
        if (current.Remaining == 0) { Home(); return; }
        if (reply.Text("action") == "rejected")
        {
            ShowError(reply.Text("reason"));
            return;
        }
        var screen = new DeskPage(reply);
        if (shortcut is { } destination && command.Length == 0)
        {
            shortcut = null;
            if (screen.Shortcut(destination, current.Grant != null) is { } next)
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
        if (lastDesk != null && (lastDesk.Calendar == null || screen.Calendar == null)) deskTrail.Push(lastDesk, values);
        ShowDesk(screen, new());
    }

    private void ShowDesk(DeskPage screen, Dictionary<string, string> previous)
    {
        lastDesk = screen;
        Screen(screen.Title, screen.Detail, screen.Confirmation ? "" : "표시된 일시는 한국 시간 기준입니다.");
        if (screen.Confirmation)
        {
            ContentArea.Background = new SolidColorBrush(Color.FromRgb(209,215,223));
            ConfirmFrame.Padding = new Thickness(28);
            ConfirmFrame.MaxWidth = 590;
            ConfirmFrame.Background = Brushes.White;
            confirmationDeadline = Environment.TickCount64 + 20_000;
            foreach (var label in Body.Children.OfType<TextBlock>()) label.TextAlignment = TextAlignment.Center;
        }
        if (screen.Calendar != null) ShowCalendar(screen.Calendar);
        var entries = screen.Fields.Select(field => Editor(previous.TryGetValue(field.Key, out var saved)
            ? field with { Initial = saved } : field)).ToList();
        foreach (var step in screen.Actions)
        {
            bool first = step == screen.Actions[0];
            if (screen.Stage == "intake" && (first || step.Graphic == "history"))
                Line(step.Graphic == "history" ? "신청·이용 내역" : "새로 신청하기",20,true,"Secondary")
                    .Margin = new Thickness(0,24,0,10);
            bool primary = step.Submit || (screen.Stage == "club" && step.Caption == "가입 신청") ||
                ((screen.Stage == "confirm" || screen.Confirmation) && first);
            var button = Choice(step.Caption, () =>
            {
                Dictionary<string, string>? answers = step.Submit ? Answers(entries) : new();
                if (answers != null) _ = Run(ct => Desk(step.Command, answers, ct),KioskSkeleton.Next(screen,step));
            }, primary, step.Detail);
            button.IsEnabled = !step.Unavailable;
            if (!primary && !screen.Confirmation) Listing(button, step);
        }
        if (deskTrail.Available || intakeEntry != null)
        {
            PreviousButton.Content = T("이전");
            PreviousButton.Visibility = Visibility.Visible;
        }
    }

    private void OnPrevious(object sender, RoutedEventArgs e)
    {
        if (busy || visit == null || !PreviousButton.IsVisible) return;
        if (deskTrail.Available)
        {
            var last = deskTrail.Back();
            ShowDesk(last.Page, last.Answers);
        }
        else if (intakeEntry == "회원가입") ShowMenu();
        else if (intakeEntry is { } entry)
        {
            ResetVisit();
            Intake(entry);
        }
    }

    private void Listing(Button button, Step step)
    {
        if (button.Content is not StackPanel labels) return;
        button.Content = null;
        button.MinHeight = step.Graphic == null && step.Photo == null ? 94 : 124;
        button.Padding = new Thickness(0, 18, 12, 18);
        button.BorderThickness = new Thickness(0, 1, 0, 0);
        button.Margin = new Thickness(0);
        var row = new DockPanel();
        if (step.Photo is { } key && CatalogImage(key) is { } bitmap)
        {
            var image = new Border
            {
                Background = new ImageBrush(bitmap) { Stretch = Stretch.UniformToFill },
                Width = ActualWidth < 700 ? 128 : 202, Height = ActualWidth < 700 ? 98 : 134,
                CornerRadius = new CornerRadius(12), Margin = new Thickness(0, 0, 24, 0)
            };
            DockPanel.SetDock(image, Dock.Left);
            row.Children.Add(image);
        }
        if (row.Children.Count == 0 && step.Graphic is "room" or "visitor" or "item" or "guest" or "history" or "clubs")
        {
            var file = step.Graphic == "visitor" ? "event" : step.Graphic;
            var icon = new Image
            {
                Source = new System.Windows.Media.Imaging.BitmapImage(new Uri("pack://application:,,,/kiosk/menu/" + file + ".png")),
                Width = 80, Height = 80, Margin = new Thickness(0,0,24,0)
            };
            DockPanel.SetDock(icon,Dock.Left);
            row.Children.Add(icon);
        }
        var arrow = new TextBlock { Text = "›", FontSize = 32, VerticalAlignment = VerticalAlignment.Center };
        DockPanel.SetDock(arrow, Dock.Right);
        if (!step.Unavailable) row.Children.Add(arrow);
        labels.VerticalAlignment = VerticalAlignment.Center;
        if (labels.Children[0] is TextBlock title)
        {
            title.FontSize = 28;
            title.TextAlignment = TextAlignment.Left;
        }
        if (labels.Children.Count > 1 && labels.Children[1] is TextBlock detail) detail.FontSize = 20;
        if (step.Graphic == "clubs" && step.Availability != null && labels.Children.Count > 1)
        {
            var status = (TextBlock)labels.Children[1];
            labels.Children.RemoveAt(1);
            labels.Children.Insert(0,status);
            status.Foreground = (Brush)FindResource(step.Availability == "모집 마감" ? "Secondary" : "Accent");
            status.FontWeight = FontWeights.SemiBold;
            status.Margin = new Thickness(0,0,0,6);
            foreach (var text in new[] { step.Summary, step.Location })
                if (!string.IsNullOrWhiteSpace(text))
                    labels.Children.Add(new TextBlock
                    {
                        Text = text, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0,6,0,0),
                        FontWeight = FontWeights.Normal, FontSize = 19,
                        Foreground = (Brush)FindResource(text == step.Location ? "Secondary" : "Ink")
                    });
        }
        if (step.Graphic != "clubs" && step.Availability is { Length: > 0 } value && value != step.Detail)
        {
            labels.Children.Add(new TextBlock {
                Text = T(value), TextWrapping = TextWrapping.Wrap, FontSize = 19,
                Foreground = (Brush)FindResource("Secondary"), Margin = new Thickness(0,6,0,0)
            });
        }
        row.Children.Add(labels);
        button.Content = row;
        System.Windows.Automation.AutomationProperties.SetName(button,string.Join(", ",
            labels.Children.OfType<TextBlock>().Select(label => label.Text)
                .Where(text => !string.IsNullOrWhiteSpace(text)).Distinct()));
    }

    private void Unlock()
    {
        visit = new Visit(TimeProvider.System) { Administrative = true };
        Screen("관리자 키 입력", "관리자 웹에서 발급한 이 기기의 6자리 키를 입력해 주세요.");
        var dots = Line("○ ○ ○ ○ ○ ○", 30, true);
        dots.TextAlignment = TextAlignment.Center;
        var code = "";
        cleanups.Add(() => code = "");
        void Enter(string digit)
        {
            if (digit == "지우기") { if (code.Length > 0) code = code[..^1]; }
            else if (digit == "전체 지우기") code = "";
            else if (code.Length < 6) code += digit;
            dots.Text = string.Join(" ", Enumerable.Range(0, 6).Select(i => i < code.Length ? "●" : "○"));
            if (code.Length != 6) return;
            var key = code;
            code = "";
            _ = Run(async ct =>
            {
                var session = await station!.UnlockAsync(key, ct);
                ct.ThrowIfCancellationRequested();
                if (session == null)
                {
                    dots.Text = "○ ○ ○ ○ ○ ○";
                    ShowError("관리자 키와 유효 시간을 확인해 주세요. 5회 실패하면 새 키가 필요합니다.");
                    return;
                }
                visit!.Operator(session.Expires);
                OperatorDashboard(session, session.Panel);
            },LoadingLayout.Management);
        }
        var pad = MenuRow(3);
        foreach (var key in new[] { "1","2","3","4","5","6","7","8","9","전체 지우기","0","지우기" })
        {
            var button = Choice(key, () => Enter(key), container: pad);
            button.Margin = new Thickness(5);
            button.MinHeight = 72;
            button.HorizontalContentAlignment = HorizontalAlignment.Center;
        }
    }

    private void OperatorDashboard(Registration auth, OperatorState? panel)
    {
        Screen("관리자 메뉴", panel == null ? auth.Site : $"{auth.Site} · {panel.Name}",
            "관리자 메뉴는 인증 후 최대 3분간 열려 있습니다.");
        Line($"MVPASS {UpdateReport.Version} · 빌드 {UpdateReport.Build}",18,false,"Secondary");
        if (updateState == "failed")
            Line("앱 설치를 확인해 주세요. 설치 폴더의 쓰기 권한과 인터넷 연결이 필요합니다.",18);
        else if (updateState is "downloading" or "installing")
            Line("이용을 마친 뒤 첫 화면으로 돌아가면 앱이 업데이트됩니다.",18);
        void RefreshPanel(string action) => _ = Run(async ct =>
        {
            var state = await station!.ManageAsync(auth, action, ct);
            ct.ThrowIfCancellationRequested();
            if (state == null) { Unlock(); ShowError("관리자 키를 다시 입력해 주세요."); return; }
            await Refresh();
            if (!ct.IsCancellationRequested) OperatorDashboard(auth, state);
        },LoadingLayout.Management);
        if (panel != null)
        {
            if (panel.Checks is int checks) Line($"오늘 출석   {checks}건", 24, true);
            if (panel.Requests is int intake) Line($"오늘 현장 접수   {intake}건", 24, true);
            Choice("기기 동기화", () => RefreshPanel("inspect"));
            if (panel.Requests != null)
            {
                if (panel.SiteEnabled)
                    Choice(panel.Paused ? "이 기기 현장 접수 재개" : "이 기기 현장 접수 중지",
                        () => RefreshPanel(panel.Paused ? "resume" : "pause"),
                        detail: "현장 접수를 중지해도 출석과 다른 기기의 접수는 유지됩니다.");
                else Line("사업장에서 현장 접수가 꺼져 있습니다.");
            }
        }
        Choice("사용자 등록", () => RegistrationForm(auth));
        Choice("잠그고 나가기", Home, true);
    }

    private void RegistrationForm(Registration registration)
    {
        string end = TimeText(registration.ValidUntil, "yyyy년 M월 d일 HH:mm");
        Screen("사용자 등록", $"{registration.Site} · {end}까지 이용\n" + registration.Instructions,
            "등록 한 건마다 담당자 확인이 필요합니다.");
        Line("이름 (필수)", 18, true);
        var name = Input("이름");
        Line("소속 (필수)", 18, true);
        var affiliation = Input("소속");
        FieldButton? login = null, password = null, confirmation = null;
        if (registration.CanIssueMember)
        {
            Line("회원 로그인 계정", 22, true);
            Line("로그인 계정을 만들지 않으려면 세 칸 모두 비워 두세요.", 17);
            Line("회원 아이디 (선택)", 18, true);
            login = Input("회원 아이디", kind: "login");
            Line("회원 비밀번호", 18, true);
            password = Input("회원 비밀번호", kind: "password");
            Line("회원 비밀번호 확인", 18, true);
            confirmation = Input("회원 비밀번호 확인", kind: "password");
        }
        var fields = registration.Fields.Select(Editor).ToList();
        Choice("등록하기", () =>
        {
            string user = name.Text.Trim(), group = affiliation.Text.Trim();
            if (user.Length == 0 || group.Length == 0 || user.Any(char.IsControl) || group.Any(char.IsControl))
            {
                ShowError("이름과 소속을 확인해 주세요.");
                return;
            }
            var account = login != null && password != null && confirmation != null
                ? new AssistedMember(login.Text.Trim(), password.Text, confirmation.Text) : null;
            if (account?.Problem is string problem) { ShowError(problem); return; }
            var answers = Answers(fields);
            if (answers == null) return;
            if (password != null && confirmation != null) password.Text = confirmation.Text = "";
            DismissPad();
            _ = Run(async ct =>
            {
                var reply = await station!.RegisterAsync(registration, user, group, answers, ct, account);
                ct.ThrowIfCancellationRequested();
                switch (reply.Text("action"))
                {
                    case "registered": Receipt("사용자 등록 완료", "사용자 번호 " + reply.Text("employee_no"), seconds: 8); break;
                    case "exists": Receipt("이미 등록된 사용자입니다", "이름과 소속을 확인해 주세요.", success:false); break;
                    default:
                        string reason = reply.Optional("reason") switch
                        {
                            "member_login_taken" => "이미 사용 중인 회원 아이디입니다. 새로 인증하고 다른 아이디를 입력해 주세요.",
                            "member_unavailable" => "회원 계정을 발급할 권한이 없습니다. 기관 관리자에게 문의해 주세요.",
                            string detail => detail,
                            _ => "담당자 키와 등록 항목을 확인해 주세요."
                        };
                        Receipt("등록하지 못했습니다", reason, success:false); break;
                }
            });
        }, true);
    }
}
