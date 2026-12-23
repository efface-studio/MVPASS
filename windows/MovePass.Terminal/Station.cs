using System.Text.Json;
using System.Text.RegularExpressions;
using ZXing;
using ZXing.Common;

namespace MovePass.Terminal;

[Flags]
public enum IntakeKind { None = 0, Room = 1, Event = 2, Item = 4, Desk = 8, Clubs = 16 }

public sealed record Services(string Organization, string Site, bool Login, bool Qr, IntakeKind Kinds, bool Operator)
{
    // Windows has no approved local face engine. A contracted method offers guidance only.
    public bool ShowFaceInfo { get; init; }
    public int MethodCount => (Login ? 1 : 0) + (Qr ? 1 : 0) + (ShowFaceInfo ? 1 : 0);
    public bool Onsite => Kinds != IntakeKind.None;
    public bool Available => MethodCount > 0 || Onsite;
    public bool GuestDesk => (Kinds & ~IntakeKind.Clubs) != IntakeKind.None;
    public IEnumerable<string> Shortcuts()
    {
        if (Kinds.HasFlag(IntakeKind.Room)) yield return "장소 대관";
        if (Kinds.HasFlag(IntakeKind.Event)) yield return "행사 신청";
        if (Kinds.HasFlag(IntakeKind.Item)) yield return "물품 대여";
        if (Kinds.HasFlag(IntakeKind.Clubs)) yield return "동아리";
        if (GuestDesk) yield return "신청 내역";
    }

    public string WelcomeName => !string.IsNullOrWhiteSpace(Organization) ? Organization :
        string.IsNullOrWhiteSpace(Site) ? "MovePass" : Site;
    public string Location => Organization == Site ? Organization : Organization + " · " + Site;
    public static Services Parse(JsonElement sync)
    {
        if (sync.Text("action") != "pending" || sync.Text("purpose") != "attendance")
            throw new InvalidDataException();
        var options = sync.GetProperty("services");
        var kinds = options.GetProperty("frontdesk").GetBoolean() ? IntakeKind.Desk : IntakeKind.None;
        foreach (var option in options.GetProperty("kinds").EnumerateArray())
            kinds |= option.GetString() switch
            {
                "room" => IntakeKind.Room,
                "visitor" => IntakeKind.Event,
                "item" => IntakeKind.Item,
                _ => IntakeKind.None
            };
        if (options.TryGetProperty("clubs", out var clubs) && clubs.GetBoolean()
            && (options.GetProperty("login").GetBoolean() || options.GetProperty("qr").GetBoolean()))
            kinds |= IntakeKind.Clubs;
        var features = sync.GetProperty("features").EnumerateArray();
        return new Services(options.Text("organization"), options.Text("site"),
            options.GetProperty("login").GetBoolean(), options.GetProperty("qr").GetBoolean(),
            kinds, features.Any(k => k.GetString() == "people"))
        {
            ShowFaceInfo = features.Any(k => k.GetString() == "face")
        };
    }
}

public sealed class MemberReader
{
    private readonly BarcodeReaderGeneric decoder = new()
    {
        AutoRotate = true,
        Options = new DecodingOptions { PossibleFormats = [BarcodeFormat.QR_CODE], TryInverted = true }
    };
    public static bool IsQr(string value) => value.Length == 48 && Regex.IsMatch(value, @"\AMVP1\.[A-Za-z0-9_-]{43}\z");
    public static bool IsAccount(string user) => Regex.IsMatch(user, @"\A[A-Za-z0-9._-]{1,64}\z");
    public static bool IsLogin(string user, string secret) =>
        IsAccount(user) && secret.EnumerateRunes().Count() is >= 1 and <= 256;
    public string? Decode(byte[] bgra, int width, int height)
    {
        if (width is < 1 or > 4096 || height is < 1 or > 4096 || bgra.Length != width * height * 4) return null;
        var value = decoder.Decode(bgra, width, height, RGBLuminanceSource.BitmapFormat.BGRA32)?.Text;
        return value != null && IsQr(value) ? value : null;
    }
}

public sealed class Station(DeviceClient client)
{
    public Task<JsonElement> SyncAsync(bool cameraError, int memoryMb, CancellationToken cancel) =>
        client.SendAsync("sync", new
        {
            revision = 0,
            app_version = UpdateReport.Version,
            health = cameraError ? "camera" : "ok",
            memory_mb = Math.Clamp(memoryMb, 0, 1048576)
        }, cancel);

    public async Task<UpdatePlan> CheckUpdatesAsync(long display, long app, string status, CancellationToken cancel)
    {
        var reply = await client.SendAsync("ota", UpdateReport.Body(display, app, status), cancel);
        return UpdatePlan.Read(reply, DateTimeOffset.UtcNow.ToUnixTimeSeconds(), display, app);
    }

    public async Task<string> RequestStaffAsync(string language, CancellationToken cancel)
    {
        if (language is not ("ko" or "zh" or "ja" or "en")) throw new InvalidDataException();
        var response = await client.SendAsync("help", new { language }, cancel);
        if (response.Text("action") != "assistance") throw new InvalidDataException();
        string state = response.Text("status");
        return state is "requested" or "accepted" ? state : throw new InvalidDataException();
    }

    public Task<JsonElement> BrandAsync(int revision, CancellationToken cancel) =>
        client.SendAsync("branding", new { revision }, cancel);

    public async Task WipeAsync(CancellationToken cancel)
    {
        var reply = await client.SendAsync("wipe", new { }, cancel);
        if (reply.Text("action") != "wiped") throw new InvalidDataException();
    }

    public Task<JsonElement> LoginAsync(string login, string password, bool service, CancellationToken cancel) =>
        MemberReader.IsLogin(login, password)
        ? client.SendAsync("member-login", new { login, password, intent = service ? "service" : "attendance" }, cancel)
        : throw new InvalidDataException();

    public Task<JsonElement> PresentAsync(string code, bool service, CancellationToken cancel) =>
        MemberReader.IsQr(code)
        ? client.SendAsync("member-qr", new { code, intent = service ? "service" : "attendance" }, cancel)
        : throw new InvalidDataException();

    public Task EndAsync(string grant, CancellationToken cancel) =>
        client.SendAsync("member-end", new { grant }, cancel);

    public async Task<JsonElement> DeskAsync(string? grant, string command,
        Dictionary<string, string> values, CancellationToken cancel)
    {
        var body = new { request_id = Guid.NewGuid(), grant, command, values };
        // Repeat a lost receipt once with the same business request ID and a fresh signed transport nonce.
        try { return await client.SendAsync("desk", body, cancel); }
        catch (HttpRequestException e) when (e.StatusCode == null && !cancel.IsCancellationRequested) { }
        catch (TaskCanceledException) when (!cancel.IsCancellationRequested) { }
        return await client.SendAsync("desk", body, cancel);
    }

    public async Task<Registration?> UnlockAsync(string key, CancellationToken cancel)
    {
        if (!Regex.IsMatch(key, @"\A[0-9]{6}\z")) throw new InvalidDataException();
        var reply = await client.SendAsync("operator", new { key }, cancel);
        return reply.Text("action") == "unlocked" ? new Registration(reply) : null;
    }

    public async Task<OperatorState?> ManageAsync(Registration auth, string action, CancellationToken cancel)
    {
        var reply = await client.SendAsync("operator-panel", auth.PanelRequest(action), cancel);
        return reply.Text("action") == "panel" ? OperatorState.Parse(reply.GetProperty("panel")) : null;
    }

    public Task<JsonElement> RegisterAsync(Registration auth, string name, string affiliation,
        Dictionary<string, string> values, CancellationToken cancel) =>
        client.SendAsync("register", auth.Values(name, affiliation, values), cancel);
}
