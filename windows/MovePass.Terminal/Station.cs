using System.Text.Json;
using System.Text.RegularExpressions;
using ZXing;
using ZXing.Common;

namespace MovePass.Terminal;

public sealed record Services(string Organization, string Site, bool Login, bool Qr, bool Onsite, bool Operator)
{
    public string Location => Organization == Site ? Organization : Organization + " · " + Site;
    public static Services Parse(JsonElement sync)
    {
        if (sync.Text("action") != "pending" || sync.Text("purpose") != "attendance")
            throw new InvalidDataException();
        var options = sync.GetProperty("services");
        var kinds = options.GetProperty("kinds").EnumerateArray();
        var features = sync.GetProperty("features").EnumerateArray();
        return new Services(options.Text("organization"), options.Text("site"),
            options.GetProperty("login").GetBoolean(), options.GetProperty("qr").GetBoolean(),
            options.GetProperty("frontdesk").GetBoolean() || kinds.Any(k => k.GetString() is "room" or "item" or "visitor"), features.Any(k => k.GetString() == "people"));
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
    public static bool IsLogin(string user, string secret) =>
        Regex.IsMatch(user, @"\A[A-Za-z0-9._-]{1,64}\z") && secret.EnumerateRunes().Count() is >= 1 and <= 256;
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
            app_version = typeof(Station).Assembly.GetName().Version!.ToString(3),
            health = cameraError ? "camera" : "ok",
            memory_mb = Math.Clamp(memoryMb, 0, 1048576)
        }, cancel);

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

    public Task<JsonElement> RegisterAsync(Registration auth, string name, string affiliation,
        Dictionary<string, string> values, CancellationToken cancel) =>
        client.SendAsync("register", auth.Values(name, affiliation, values), cancel);
}
