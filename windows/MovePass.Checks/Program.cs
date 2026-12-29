using System.Security.Cryptography;
using System.Text.Json;
using MovePass.Terminal;
using ZXing;
using ZXing.Common;

if (args is ["--qr-replay" or "--qr-hold" or "--qr-motion-hd", var directory])
{
    QrReplay.Run(directory, hold: args[0] == "--qr-hold", hdMotion: args[0] == "--qr-motion-hd");
    return;
}

if (args.SequenceEqual(new[] { "--pipe" }))
{
    await Interop.Check();
    return;
}

void Check(bool pass, string name)
{
    if (!pass) throw new InvalidOperationException(name);
    Console.WriteLine("PASS  " + name);
}

await ResponseChecks.Run(Check);

bool Refuses(Action action)
{
    try { action(); return false; }
    catch (Exception e) when (e is InvalidDataException or JsonException or InvalidOperationException) { return true; }
}

await UpdateChecks.Run(Check);

{
    var secretValue = Guid.NewGuid().ToString();
    var entry = new AssistedMember("member-qa", secretValue, secretValue);
    Registration Grant(bool allowed) => new(JsonSerializer.SerializeToElement(new
    {
        site_name = "시험", grant = Guid.NewGuid().ToString(), expires_at = 20, valid_until = 200,
        form = new { revision = 1, fields = Array.Empty<string>() }, can_issue_member = allowed
    }));
    Check(Refuses(() => Grant(false).Values("회원", "그룹", new(), entry)), "발급 권한 없는 담당자의 계정 발급 거부");
    var submission = JsonSerializer.SerializeToElement(Grant(true).Values("회원", "그룹", new(), entry));
    var account = submission.GetProperty("member");
    Check(account.GetProperty("login").GetString() == "member-qa" && account.EnumerateObject().Count() == 2 &&
        !submission.GetProperty("form").ToString().Contains(secretValue), "가입 양식과 로그인 계정 분리");
    Check(new AssistedMember("bad id", secretValue, secretValue).Problem != null &&
        new AssistedMember("example9", "example9", "example9").Problem != null &&
        new AssistedMember("member", secretValue, "").Problem != null &&
        !JsonSerializer.SerializeToElement(Grant(true).Values("회원", "그룹", new(), new AssistedMember("", "", "")))
            .TryGetProperty("member", out _), "잘못된 계정 검증 및 명부만 등록");
}

var applicant = new MemberPad("text", "", true);
foreach (var key in "ㅎㅗㅇㄱㅣㄹㄷㅗㅇ") applicant.Press(key.ToString());
Check(applicant.Mode == MemberPad.Layout.Hangul && applicant.Response == "홍길동" && !applicant.Ready, "신청자 이름 조합");
applicant.Press("⌫");
Check(applicant.Response == "홍길도" && new MemberPad().Response == null, "한글 자모 지우기와 회원 입력 격리");
var digitsOnly = new MemberPad("phone", "", true);
foreach (var key in "010-1234-56789가") digitsOnly.Press(key.ToString());
Check(digitsOnly.Response == "01012345678" && !digitsOnly.Rows().SelectMany(row => row).Contains("ABC"), "연락처 숫자 전용");
var privateNumber = new MemberPad("secret", "", false);
for (int index = 0; index < 13; index++) privateNumber.Press("1");
Check(privateNumber.Display == new string('•', 12), "접수번호 열두 자리 제한과 마스킹");
privateNumber.Press("지우기");
Check(privateNumber.Response == "", "접수번호 초기화");
var decimalField = new MemberPad("number", "", false);
foreach (var key in "-2.5.") decimalField.Press(key.ToString());
Check(decimalField.Response == "-2.5", "음수와 소수점 입력");
var quantityField = new MemberPad("integer", "12", true);
quantityField.Press("3");
Check(quantityField.Response == "3", "수량 교체");

var koreanKiosk = new MemberPad(kiosk: true);
Check(koreanKiosk.Rows().Last().Contains("한글") && !new MemberPad().Rows().Last().Contains("한글"),
    "기관 주소에서만 한글 입력");
koreanKiosk.Press("한글");
foreach (var ch in "ㅈㅜㅇㄱㅜㅊㅓㅇㅅㅗㄴㅕㄴㅅㅔㄴㅌㅓ") koreanKiosk.Press(ch.ToString());
Check(koreanKiosk.Display == "중구청소년센터", "기관 주소 조합");
koreanKiosk.Press("⌫");
koreanKiosk.Press("ㅓ");
koreanKiosk.Press(".");
koreanKiosk.Press("한글");
Check(koreanKiosk.Mode == MemberPad.Layout.Letters && !koreanKiosk.Rows().Last().Contains("한글"), "구분자 뒤 영문 전환");
foreach (var ch in "lobby_1") koreanKiosk.Press(ch.ToString());
koreanKiosk.Advance();
koreanKiosk.Back();
Check(koreanKiosk.Ready && koreanKiosk.Display == "중구청소년센터.lobby_1" &&
    !DeviceClient.IsKioskLogin("기관.로비") && !DeviceClient.IsKioskLogin("-기관.ab"), "기관 주소와 키오스크 아이디 구분");

var connect = new MemberPad(kiosk: true);
foreach (var ch in "center") connect.Press(ch.ToString());
Check(!connect.Ready, "기관 코드만으로 키오스크 계정 제출 불가");
foreach (var ch in ".desk_1") connect.Press(ch.ToString());
Check(connect.Ready && connect.Display == "center.desk_1" && !DeviceClient.IsKioskLogin("center.desk.1"),
    "기관과 창구를 구분하는 아이디");
connect.Advance();
var randomSecret = Convert.ToHexString(RandomNumberGenerator.GetBytes(4));
foreach (var ch in randomSecret[..7]) connect.Press(ch.ToString());
Check(!connect.Ready && connect.Display == "•••••••", "키오스크 비밀번호 최소 길이와 가림");
connect.Press(randomSecret[7].ToString());
bool connected = false;
connect.Consume((id, password) => connected = id == "center.desk_1" && password == randomSecret);
Check(connected && connect.Display == "" && !connect.Secret, "최초 연결 후 입력 초기화");

var keyboard = new MemberPad();
void TypeKeys(string text) { foreach (char ch in text) keyboard.Press(ch.ToString()); }
TypeKeys("!ㄱ ");
keyboard.Advance();
Check(!keyboard.Secret && !keyboard.Ready, "회원 아이디 문자 제한");
TypeKeys("K");
keyboard.Press("123");
TypeKeys("001");
Check(keyboard.Rows().Count() == 4, "숫자판 전환");
keyboard.Advance();
TypeKeys("7!");
Check(keyboard.Secret && keyboard.Display == "••", "비밀번호 가림");
keyboard.Back();
Check(!keyboard.Secret && keyboard.Display == "K001", "이전 단계 아이디만 복구");
keyboard.Press("⌫");
keyboard.Advance();
Check(!keyboard.Ready, "비밀번호 재진입 시 소거");
TypeKeys("ㅂㅣㅁㅣㄹ");
keyboard.Press("공백");
TypeKeys("ㄱㅏㅂㅅㅇㅣㄱㅘㅏ");
keyboard.Press("⌫");
bool consumed = false;
keyboard.Consume((id, pw) => consumed = id == "K00" && pw == "비밀 값이과" && !keyboard.Secret);
keyboard.Consume((_, _) => consumed = false);
Check(consumed && keyboard.Display == "", "두벌식 조합과 일회성 제출");
TypeKeys(new string('a', 65));
Check(keyboard.Display.Length == 64, "아이디 크기 제한");
keyboard.Advance();
var keycaps = new HashSet<string>();
foreach (string mode in new[] { "ABC", "⇧", "123", "#+=", "한글" })
{
    keyboard.Press(mode);
    keycaps.UnionWith(keyboard.Rows().SelectMany(row => row));
}
Check(Enumerable.Range(33, 94).All(i => keycaps.Contains(((char)i).ToString())) && keycaps.Contains("공백"),
    "인쇄 가능 기본 문자와 공백 입력 지원");
TypeKeys(new string('k', 260));
Check(keyboard.Display.Length == 256, "비밀번호 크기 제한");
keyboard.Reset();
Check(!keyboard.Secret && !keyboard.Ready && keyboard.Display == "", "세션 종료 시 초기화");

using var signer = ECDsa.Create(ECCurve.NamedCurves.nistP256);
var invite = JsonSerializer.Serialize(new
{
    org_id = Guid.NewGuid(),
    device_id = Guid.NewGuid(),
    url = DeviceIdentity.Origin,
    server_key = Wire.PublicKey(signer),
    code = Convert.ToHexString(RandomNumberGenerator.GetBytes(20)) + "_Ab"
});
var parsed = DeviceIdentity.ParseInvite(invite);
Check(parsed.Identity.ServerKey == Wire.PublicKey(signer), "일회용 단말 정보 해석");
Check(Refuses(() => DeviceIdentity.ParseInvite(invite.Replace("https:", "http:"))) &&
    Refuses(() => DeviceIdentity.ParseInvite(invite.Replace(".kr", ".kr.invalid"))) &&
    Refuses(() => DeviceIdentity.ParseInvite(invite.Replace("\"code\":", "\"tls_ca\":\"\",\"code\":"))),
    "지정 HTTPS 주소와 시스템 인증서만 허용");
Check(Refuses(() => DeviceIdentity.ParseInvite(invite.Replace("\"code\":", "\"code\":\"\",\"code\":"))),
    "중복 필드 거부");
Check(Refuses(() => DeviceIdentity.ParseInvite(invite.Replace(parsed.Code, ""))), "빈 연결 코드 거부");

Services Offers(params string[] kinds) => Services.Parse(JsonSerializer.SerializeToElement(new
{
    action = "pending", purpose = "attendance", features = new[] { "people" },
    services = new { organization = "기관", site = "테스트", login = true, qr = true, frontdesk = false, kinds }
}));
Check(Offers().WelcomeName == "기관" && Offers().Location == "기관 · 테스트" &&
    (Offers() with { Organization = "" }).WelcomeName == "테스트", "환영 화면은 기관명 우선, 연결 지점은 메뉴에서 확인");
var waiting = new Services("기관", "로비", false, false, IntakeKind.None, true);
Check(!waiting.Available && waiting.WelcomeName == "기관" &&
    (waiting with { Kinds = IntakeKind.Desk }).Available,
    "기능이 없으면 환영 화면에서 대기하고 현장 접수가 열리면 시작 가능");
Check(Enumerable.Range(0, 8).All(mask =>
{
    bool face = (mask & 4) != 0, login = (mask & 2) != 0, qr = (mask & 1) != 0;
    var methods = Services.Parse(JsonSerializer.SerializeToElement(new
    {
        action = "pending", purpose = "attendance", features = face ? new[] { "face" } : Array.Empty<string>(),
        services = new { organization = "기관", site = "지점", login, qr, frontdesk = false,
            face = false, kinds = Array.Empty<string>() }
    }));
    return methods.Available == (mask != 0) &&
        methods.ShowFaceInfo == face && methods.Login == login && methods.Qr == qr
        && methods.MethodCount == new[] { face, login, qr }.Count(enabled => enabled);
}), "출석 방법 8개 조합에서 얼굴 기능은 안내 전용");
var availableKinds = new[] { "room", "visitor", "item" };
var availableNames = new[] { "장소 대관", "행사 신청", "물품 대여" };
Check(Enumerable.Range(0, 32).All(mask =>
{
    bool login = (mask & 8) != 0, qr = (mask & 16) != 0;
    var kinds = availableKinds.Where((_, i) => (mask & (1 << i)) != 0).ToArray();
    var expected = availableNames.Where((_, i) => (mask & (1 << i)) != 0).ToList();
    if (expected.Count > 0) expected.Add("신청 내역");
    var service = Services.Parse(JsonSerializer.SerializeToElement(new
    {
        action = "pending", purpose = "attendance", features = Array.Empty<string>(),
        services = new { organization = "기관", site = "검증", login, qr, frontdesk = false, kinds }
    }));
    return service.Available == (mask != 0) &&
        service.Login == login && service.Qr == qr && service.Shortcuts().SequenceEqual(expected);
}), "출석과 신청 기능 32가지 조합 확인");
var clubOnly = Services.Parse(JsonSerializer.SerializeToElement(new
{
    action = "pending", purpose = "attendance", features = new[] { "clubs", "member", "onsite" },
    services = new { organization = "기관", site = "본관", login = true, qr = false, frontdesk = false, clubs = true, kinds = Array.Empty<string>() }
}));
Check(!clubOnly.GuestDesk && clubOnly.Shortcuts().SequenceEqual(new[] { "동아리" }), "동아리 단독 구성은 회원 전용");
var offered = Offers("room", "visitor", "item", "other");
Check(offered.Shortcuts().SequenceEqual(new[] { "장소 대관", "행사 신청", "물품 대여", "신청 내역" })
    && !Offers().Onsite && offered == Offers("visitor", "room", "item", "room"),
    "기능과 관계없는 변경·중복을 무시하고 허용된 바로가기만 표시");
DeskPage Menu(params (string label, bool submit)[] choices) => new(JsonSerializer.SerializeToElement(new
{
    action = "desk",
    page = new { title = "현장 접수", detail = "", finished = false, fields = Array.Empty<object>(),
        actions = choices.Select((x, i) => new { x.label, x.submit, detail = "", command = "link" + i }) }
}));
var onlyEnrollment = Services.Parse(JsonSerializer.SerializeToElement(new
{
    action = "pending", purpose = "attendance", features = Array.Empty<string>(),
    services = new { organization = "시범", site = "안내", login = false, qr = false,
        frontdesk = false, kinds = Array.Empty<string>(), center_signup = true, titles = new { signup = "현장 회원가입" } }
}));
Check(onlyEnrollment.Available && !onlyEnrollment.GuestDesk &&
    onlyEnrollment.Shortcuts().SequenceEqual(new[] { "회원가입" }) && onlyEnrollment.Display("회원가입") == "현장 회원가입" &&
    Menu(("회원가입", false)).Shortcut("회원가입", false) == "link0" && Menu(("회원가입", false)).Shortcut("회원가입", true) == null,
    "기관의 키오스크 가입만 별도로 허용하고 메뉴명과 서명 동작을 분리");
var roomService = onlyEnrollment with { Kinds = IntakeKind.Room, FacilityVisit = true, Login = true };
Check(!roomService.GuestAllowed("장소 대관") && (roomService with { Lookup = true }).GuestAllowed("장소 대관"),
    "공간 이용 시 기관의 조회 수단 제한");
var yearField = new Question("center_birth","생년월일","number",true,"","",[]);
var pwField = new Question("center_repeat","비밀번호 확인","secret",true,"","",[]);
var signupPad = new MemberPad(pwField.Keyboard, "", true);
foreach (var key in new[]{"q","a","9","!"}) signupPad.Press(key);
Check(yearField.Valid("20101201") && !yearField.Valid("2012.11") && yearField.Keyboard == "eight_digits" &&
    !pwField.Valid("short") && pwField.Valid(new string('a',128)) && signupPad.Display == "••••",
    "생년월일은 숫자 8자리, 가입 비밀번호는 문자 지원과 마스킹");
var navigation = Menu(("장소 대관", false), ("내 신청 내역", false), ("접수번호로 조회", false), ("물품 대여", true));
Check(Menu(("동아리", false)).Shortcut("동아리", false) == null && Menu(("동아리", false)).Shortcut("동아리", true) == "link0", "동아리는 회원 확인 후에만 이동");
Check(navigation.Shortcut("장소 대관", false) == "link0" && navigation.Shortcut("신청 내역", true) == "link1"
    && navigation.Shortcut("신청 내역", false) == "link2" && navigation.Shortcut("물품 대여", false) == null
    && Menu(("행사 신청", false), ("행사 신청", false)).Shortcut("행사 신청", false) == null,
    "회원과 비회원의 내역을 구분하고 제출 및 중복 버튼 자동 실행 방지");

var booking = new DeskPage(JsonSerializer.SerializeToElement(new {
    action = "desk",
    page = new { title = "세미나실", stage = "schedule", kind = "room", detail = "",
        finished = false, fields = Array.Empty<object>(), actions = Array.Empty<object>() }
}));
var matrix = new ReservationCalendar(JsonSerializer.SerializeToElement(new
{
    year = 2026, month = 12, weekday = 2, today = 1, previous = "", next = "next", refresh = "refresh",
    confirm = "ok", interval = 30, slots = Enumerable.Repeat("01",31), offsets = Enumerable.Repeat(690,31)
}));
Check(matrix.Times(1) is [{ Enabled: false }, { Caption: "12:00", Enabled: true, Period: 1 }], "예약 불가 시간과 12시 경계");
var history = new DeskTrail();
history.Push(booking, new() { ["quantity"] = "2", ["name"] = "회원", ["ticket"] = "private" });
var previous = history.Back();
Check(previous.Page.Kind == "room" && previous.Answers.Count == 1
    && previous.Answers["quantity"] == "2" && !history.Available, "이전 단계에서 수량만 복원");
history.Push(booking, new());
history.Clear();
Check(!history.Available, "초기화 뒤 신청 단계 폐기");

var scanner = new MemberReader();
string? Scan(string payload)
{
    var writer = new BarcodeWriterPixelData { Format = BarcodeFormat.QR_CODE, Options = new EncodingOptions { Width = 368, Height = 368, Margin = 4 } };
    var frame = writer.Write(payload);
    return scanner.Decode(frame.Pixels, frame.Width, frame.Height);
}
var token = "MVP1." + new string('A', 41) + "-_";
Check(Scan(token) == token, "QR 영상 해독");
var confirmation = new QrConfirmation();
var secondToken = "MVP1." + new string('B',43);
Check(confirmation.Confirm(token,0) == null && confirmation.Confirm(null,120) == null
    && confirmation.Confirm(token,240) == null && confirmation.Confirm(secondToken,360) == null
    && confirmation.Confirm(secondToken,480) == secondToken, "QR 누락과 변경 후 연속 일치 요구");
Check(confirmation.Confirm(token,600) == null && confirmation.Confirm(token,600) == null
    && confirmation.Confirm(token,720) == null && confirmation.Confirm(token,1221) == null
    && confirmation.Confirm("invalid",1341) == null && confirmation.Confirm(token,1461) == null,
    "QR 한 프레임 중복, 오래된 결과와 잘못된 형식 제외");
confirmation = new QrConfirmation();
Check(confirmation.Confirm(token,1581) == null && confirmation.Confirm(token,2081) == token,
    "새 방문에서 이전 확인 결과 폐기");
bool TwoCodesIgnored(string second)
{
    var writer = new BarcodeWriterPixelData
    {
        Format = BarcodeFormat.QR_CODE, Options = new EncodingOptions { Width = 256, Height = 256, Margin = 4 }
    };
    var pixels = new byte[2 * 256 * 256 * 4];
    var first = writer.Write(token);
    var other = writer.Write(second);
    for (int row = 0; row < 256; ++row)
    {
        Array.Copy(first.Pixels, row * 1024, pixels, row * 2048, 1024);
        Array.Copy(other.Pixels, row * 1024, pixels, row * 2048 + 1024, 1024);
    }
    return Enumerable.Range(0, 4).All(_ => scanner.Decode(pixels, 512, 256) == null);
}
Check(TwoCodesIgnored("MVP1." + new string('b', 43)) && TwoCodesIgnored("https://example.org"),
    "한 화면에 여러 회원 또는 일반 QR이 함께 잡히면 보류");
Check(scanner.Decode([], 1920, 1080) == null && scanner.Decode(new byte[320 * 180 * 4], 320, 180) == null
    && scanner.Decode([], int.MaxValue, 1) == null, "손상·빈 화면·비정상 크기의 QR 프레임 거부");
Check(Scan("https://mvpass.kr/") == null && Scan(token + "\n") == null && Scan(token[..^1]) == null,
    "다른 QR 및 잘린 코드 무시");
// Exercise all retry modes on a nonuniform, odd-sized input including the last row.
var uneven = new byte[137 * 91 * 4];
for (int n = 0; n < uneven.Length; n += 4)
{
    uneven[n] = uneven[n + 1] = uneven[n + 2] = (byte)((n / 4) % 137);
    uneven[n + 3] = 255;
}
var original = uneven.ToArray();
Check(Enumerable.Range(0, 6).All(_ => scanner.Decode(uneven, 137, 91) == null)
    && uneven.AsSpan().SequenceEqual(original), "QR 재시도 시 원본 영상 유지 및 무늬 오독 방지");
Check(Scan(token) == token && Scan(secondToken) == secondToken,
    "QR 재시도 후에도 새 코드 판독 가능");
Check(scanner.Decode([], 256, 256) == null && scanner.Decode([], 0, 8) == null, "영상 크기 검증");
Check(MemberReader.IsLogin("member.01", "예시") && !MemberReader.IsLogin("회원", "비밀번호")
    && !MemberReader.IsLogin("member01", ""), "회원 입력 형식");

foreach (var (kind, right, wrong) in new[] {
    ("check","확인","다른 값"),("number","0.2","0,2"),("phone","010-0000-0000","!"),
    ("date","2028-02-29","2026-02-29"),("time","09:30","25:00"),("secret","012345678901","123"),
    ("long","첫째\n둘째","이름\r"),("text","테스트","이름\n"),("email","user@example.org","example.org"),
    ("select","중등","해당 없음")
})
{
    var question = new Question("f_example", "연습", kind, true, "", "", ["초등", "중등"]);
    Check(question.Valid(right) && !question.Valid(wrong) && !question.Valid("") &&
        (question with { Required = false }).Valid(""), kind + " 문항");
}

var clock = new ManualClock();
var visit = new Visit(clock);
clock.Advance(59);
visit.Touch();
clock.Advance(60);
visit.Touch();
Check(visit.Remaining == 0, "60초 경과 후 입력으로 세션을 되살릴 수 없음");
var operatorPanel = OperatorState.Parse(JsonSerializer.SerializeToElement(new {
    name = "본관", checks = 4, requests = 0, site_enabled = true, paused = true
}));
Check(operatorPanel is { Name: "본관", Checks: 4, Requests: 0, SiteEnabled: true, Paused: true }, "기기별 현장 접수 중지와 건수");
Check(OperatorState.Parse(JsonSerializer.SerializeToElement(new {
    name = "정문", checks = 0, requests = (int?)null, site_enabled = false, paused = false
})).Requests == null, "현장 접수를 쓰지 않는 곳에서는 제어를 표시하지 않음");
var verified = JsonSerializer.SerializeToElement(new
{
    action = "verified",
    grant = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32)),
    seconds = 300,
    issued_at = clock.GetUtcNow().ToUnixTimeSeconds()
});
visit = new Visit(clock);
visit.Identify(verified);
for (int j = 0; j < 6; j++) { clock.Advance(50); visit.Touch(); }
Check(visit.Remaining == 0 && visit.Clear() == verified.Text("grant") && visit.Grant == null, "현장 접수 인증 5분 상한과 종료");
Check(Refuses(() => new Visit(clock).Identify(verified)), "만료된 확인 정보 거부");
var issued = clock.GetUtcNow().ToUnixTimeSeconds();
JsonElement Proof(long expiry) => JsonSerializer.SerializeToElement(new
{
    action = "verified", grant = verified.Text("grant"), seconds = 300, issued_at = issued, expires_at = expiry
});
var proof = Proof(issued + 15);
long sent = clock.GetTimestamp();
clock.Advance(3);
visit = new Visit(clock);
visit.Identify(proof, sent);
clock.Correct(-30);
visit.Touch();
Check(visit.Remaining == 12, "이동 시간과 빠른 서버 만료 반영, 시계 보정 후에도 연장하지 않음");
clock.Advance(12);
Check(visit.Remaining == 0 && Visit.VerifiedToken(proof) == visit.Clear(), "만료된 인증은 해당 접수의 종료에만 사용");
Check(Refuses(() => new Visit(clock).Identify(proof, sent)), "늦은 응답은 시계 보정 후에도 거부");
Check(Refuses(() => new Visit(clock).Identify(Proof(issued + 301))), "서버 기준 5분을 넘긴 응답 거부");
Check(Refuses(() => new Visit(clock).Identify(Proof(issued))), "발급 시점 이전 만료 거부");
clock.Correct(0);
visit = new Visit(clock);
visit.Operator(clock.GetUtcNow().ToUnixTimeSeconds() + 15);
clock.Advance(15);
Check(visit.Remaining == 0, "담당자 권한 조기 만료");
foreach (int duration in new[] { 5, 8, 25 })
{
    visit = new Visit(clock);
    visit.Clear(duration);
    clock.Advance(duration - 1);
    visit.Touch();
    Check(visit.Remaining == 1, $"결과 표시 {duration}초 한도");
}

internal sealed class ManualClock : TimeProvider
{
    private long ticks;
    public override long TimestampFrequency => 1;
    private int offset;
    public void Correct(int seconds) => offset = seconds;
    public override DateTimeOffset GetUtcNow() => DateTimeOffset.UnixEpoch.AddSeconds(ticks + offset);
    public override long GetTimestamp() => ticks;
    public void Advance(int seconds) => ticks += seconds;
}
