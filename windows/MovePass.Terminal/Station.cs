using System.Buffers;
using System.Security.Cryptography;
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
    public bool FacilityVisit { get; init; }
    public bool Lookup { get; init; }
    public bool Signup { get; init; }
    private string? Room { get; init; }
    private string? Program { get; init; }
    private string? Equipment { get; init; }
    private string? Enrollment { get; init; }
    public bool Onsite => Kinds != IntakeKind.None || Signup;
    public string Display(string title) => (title switch
    {
        "장소 대관" => Room, "행사 신청" => Program,
        "물품 대여" => Equipment, "회원가입" => Enrollment, _ => null
    }) is { Length: > 0 } text ? text : title;
    public bool OffersLookup(string? destination) => destination == "장소 대관" && FacilityVisit;
    public bool GuestAllowed(string? destination) =>
        destination is not ("동아리" or "회원가입") && GuestDesk && (!OffersLookup(destination) || Lookup);
    public bool Available => MethodCount > 0 || Onsite;
    public bool GuestDesk => (Kinds & ~IntakeKind.Clubs) != IntakeKind.None;
    public IEnumerable<string> Shortcuts()
    {
        if (Kinds.HasFlag(IntakeKind.Room)) yield return "장소 대관";
        if (Kinds.HasFlag(IntakeKind.Event)) yield return "행사 신청";
        if (Kinds.HasFlag(IntakeKind.Item)) yield return "물품 대여";
        if (Kinds.HasFlag(IntakeKind.Clubs)) yield return "동아리";
        if (Signup) yield return "회원가입";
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
        string? Label(string key) => options.TryGetProperty("titles", out var titles)
            && titles.ValueKind == JsonValueKind.Object ? titles.Optional(key) : null;
        return new Services(options.Text("organization"), options.Text("site"),
            options.GetProperty("login").GetBoolean(), options.GetProperty("qr").GetBoolean(),
            kinds, features.Any(k => k.GetString() == "people"))
        {
            ShowFaceInfo = features.Any(k => k.GetString() == "face"),
            Signup = options.TryGetProperty("center_signup", out var signup) && signup.GetBoolean(),
            FacilityVisit = options.TryGetProperty("facility_visit", out var facility) && facility.GetBoolean(),
            Lookup = options.TryGetProperty("center_lookup", out var lookup) && lookup.GetBoolean(),
            Room = Label("room"), Program = Label("program"),
            Equipment = Label("equipment"), Enrollment = Label("signup")
        };
    }
}

// Instantiate per camera scan. USB scanners already emit a single complete token.
public sealed class QrConfirmation
{
    private byte[]? pending;
    private long last;

    public string? Confirm(string? code, long now)
    {
        var previous = pending;
        pending = null;
        if (code == null || !MemberReader.IsQr(code) || now < 0) return null;
        var digest = SHA256.HashData(System.Text.Encoding.ASCII.GetBytes(code));
        if (previous != null)
        {
            if (now <= last) return null;
            if (now - last <= 500 && CryptographicOperations.FixedTimeEquals(previous, digest)) return code;
        }
        pending = digest;
        last = now;
        return null;
    }
}

public sealed class MemberReader
{
    private readonly BarcodeReaderGeneric decoder = new()
    {
        Options = new DecodingOptions { PossibleFormats = [BarcodeFormat.QR_CODE], TryHarder = true, TryInverted = true }
    };
    // One reader per camera visit. No image or decoded text passes between frames.
    private int candidates, moduleHalfPixels, phase;
    private (int Count, int HalfPixels)? missedPattern;

    public MemberReader()
    {
        decoder.ResultPointFound += point =>
        {
            if (point == null) return;
            candidates++;
            if (point is ZXing.QrCode.Internal.FinderPattern finder)
                moduleHalfPixels = Math.Max(moduleHalfPixels, (int)(2 * finder.EstimatedModuleSize));
        };
    }

    public static bool IsQr(string value) => value.Length == 48 && Regex.IsMatch(value, @"\AMVP1\.[A-Za-z0-9_-]{43}\z");
    public static bool IsAccount(string user) => Regex.IsMatch(user, @"\A[A-Za-z0-9._-]{1,64}\z");
    public static bool IsLogin(string user, string secret) =>
        IsAccount(user) && secret.EnumerateRunes().Count() is >= 1 and <= 256;
    public string? Decode(byte[] bgra, int width, int height)
    {
        if (width is < 1 or > 4096 || height is < 1 or > 4096 || bgra.Length != width * height * 4) return null;
        var frame = new RGBLuminanceSource(bgra, width, height, RGBLuminanceSource.BitmapFormat.BGRA32);
        byte[] gray = frame.Matrix;
        try
        {
            candidates = moduleHalfPixels = 0;
            var matches = decoder.DecodeMultiple(frame);
            // Never crop down to a single visitor or retry past a decoded foreign QR.
            if (matches is { Length: > 0 }) return Select(matches);
            if (width * height > 1920 * 1080 || Math.Min(width, height) < 32) return null;
            if (gray.AsSpan().IndexOfAnyExcept(gray[0]) < 0) return null;
            // An approaching phone changes the finder count or module width.
            // Below 1.5 px per module these estimates fluctuate even at rest.
            var pattern = (candidates, moduleHalfPixels);
            if (moduleHalfPixels >= 3 && missedPattern is { } last && last != pattern)
                phase = 0;

            // One extra full-frame pass: normal, detail, tilt, detail. Retain a
            // successful setting so two consecutive reads can agree.
            bool detail = phase % 2 == 1;
            bool fine = detail && width * height <= 1280 * 720;
            bool oblique = phase == 2 ||
                (phase == 0 && Math.Min(width, height) >= 1080 && candidates is 1 or 2);
            if (detail) Sharpen(gray, width, height, fine ? 8 : 1);
            if (phase == 2) Sharpen(gray, width, height, 2);
            matches = RetrySmall(gray, width, height, oblique, fine ? 3 : 2);
            if (matches is { Length: > 0 }) return Select(matches);
            missedPattern = pattern;
            phase = (phase + 1) % 4;
            return null;
        }
        finally { CryptographicOperations.ZeroMemory(gray); }
    }

    private string? Select(Result[] matches)
    {
        missedPattern = null;
        if (matches is [{ Text: { } value }] && IsQr(value)) return value;
        phase = 0;
        return null;
    }

    // Use the unmodified neighbours for the four-tap edge estimate. The
    // caller already owns and clears the luma plane. Only one row is needed.
    private static void Sharpen(byte[] pixels, int width, int height, int divisor)
    {
        Span<byte> previous = stackalloc byte[width];
        try
        {
            pixels.AsSpan(0, width).CopyTo(previous);
            for (int y = 1; y < height - 1; y++)
            {
                int i = y * width + 1;
                int left = pixels[i - 1];
                for (int x = 1; x < width - 1; x++, i++)
                {
                    int center = pixels[i];
                    int edge = 4 * center - left - previous[x] - pixels[i + 1] - pixels[i + width];
                    previous[x] = pixels[i];
                    left = center;
                    pixels[i] = (byte)Math.Clamp(center + edge / divisor, 0, 255);
                }
            }
        }
        finally { CryptographicOperations.ZeroMemory(previous); }
    }

    // The 3x path for HD and 2x path for FHD both fit in 8,294,400 bytes.
    private Result[]? RetrySmall(byte[] source, int width, int height, bool oblique, int scale)
    {
        int stride = scale * width, rows = oblique ? 3 * height / 2 : scale * height;
        int length = stride * rows;
        byte[] scaled = ArrayPool<byte>.Shared.Rent(length);
        try
        {
            int divisor = oblique ? 3 : scale;
            for (int y = 0; y < rows; y++)
            {
                int sample = oblique ? 2 * y : y;
                int top = sample / divisor, row = top * width;
                int below = top == height - 1 ? row : row + width;
                int b = sample % divisor, a = divisor - b;
                int output = y * stride;
                int left = source[row] * a + source[below] * b;
                for (int x = 0; x < width; x++, output += scale)
                {
                    int next = x == width - 1 ? x : x + 1;
                    int right = source[row + next] * a + source[below + next] * b;
                    scaled[output] = (byte)(left / divisor);
                    if (scale == 2)
                        scaled[output + 1] = (byte)((left + right) / (2 * divisor));
                    else
                    {
                        scaled[output + 1] = (byte)((2 * left + right) / 9);
                        scaled[output + 2] = (byte)((left + 2 * right) / 9);
                    }
                    left = right;
                }
            }
            var zoom = new PlanarYUVLuminanceSource(scaled, stride, rows, 0, 0, stride, rows, false);
            return decoder.DecodeMultiple(zoom);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(scaled.AsSpan(0, length));
            ArrayPool<byte>.Shared.Return(scaled);
        }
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
        Dictionary<string, string> values, CancellationToken cancel, AssistedMember? member = null) =>
        client.SendAsync("register", auth.Values(name, affiliation, values, member), cancel);
}
