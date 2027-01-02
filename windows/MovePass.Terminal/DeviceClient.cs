using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace MovePass.Terminal;

// Only this public configuration survives pairing. Neither the secret nor a user session is persisted.
public sealed record DeviceIdentity(Guid Organization, Guid Device, string ServerKey)
{
    public const string Origin = "https://devices.mvpass.kr";
    public static (DeviceIdentity Identity, string Code) ParseInvite(string text)
    {
        if (text.Length > 8192) throw new InvalidDataException();
        var obj = Wire.Read(Encoding.UTF8.GetBytes(text));
        var url = obj.Text("url");
        var code = obj.Text("code");
        if (url is not Origin and not (Origin + "/") || obj.TryGetProperty("tls_ca", out _) ||
            !Regex.IsMatch(code, @"\A[A-Za-z0-9_-]{43}\z")) throw new InvalidDataException();
        var identity = new DeviceIdentity(obj.GetProperty("org_id").GetGuid(),
            obj.GetProperty("device_id").GetGuid(), obj.Text("server_key"));
        using var check = identity.Server();
        return (identity, code);
    }

    public ECDsa Server()
    {
        var raw = Convert.FromBase64String(ServerKey);
        if (Organization == Guid.Empty || Device == Guid.Empty || raw.Length != 65 || raw[0] != 4)
            throw new InvalidDataException();
        return ECDsa.Create(new ECParameters
        {
            Curve = ECCurve.NamedCurves.nistP256,
            Q = new ECPoint { X = raw[1..33], Y = raw[33..] }
        });
    }
}

public static class Wire
{
    internal static readonly JsonDocumentOptions Options = new() { MaxDepth = 32, AllowDuplicateProperties = false };

    public static JsonElement Read(byte[] raw)
    {
        using var doc = JsonDocument.Parse(raw, Options);
        return doc.RootElement.Clone();
    }

    public static string Text(this JsonElement element, string name) =>
        element.GetProperty(name).GetString() ?? throw new InvalidDataException();

    public static string? Optional(this JsonElement element, string name) =>
        element.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    public static string PublicKey(ECDsa key)
    {
        var q = key.ExportParameters(false).Q;
        if (q.X?.Length != 32 || q.Y?.Length != 32) throw new InvalidDataException();
        return Convert.ToBase64String([4, .. q.X, .. q.Y]);
    }
}

/// Uses the same signed FP1 body and nonce-bound replies as iOS and Android.
public sealed class DeviceClient(DeviceIdentity identity, ECDsa key, HttpClient http)
{
    private const DSASignatureFormat Der = DSASignatureFormat.Rfc3279DerSequence;

    private const int MaxResponseBytes = 256 * 1024;
    private static readonly TimeSpan ResponseTimeout = TimeSpan.FromSeconds(10);

    public static HttpClient CreateHttp() => new(new HttpClientHandler
    {
        AllowAutoRedirect = false,
        UseCookies = false,
        CheckCertificateRevocationList = true
    })
    {
        Timeout = ResponseTimeout,
        MaxResponseContentBufferSize = MaxResponseBytes
    };

    public static bool IsKioskLogin(string id) => Regex.IsMatch(id, @"\A(?![xX][nN]--)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.[a-zA-Z0-9][a-zA-Z0-9_-]{1,31}\z");

    public static async Task<(DeviceIdentity Identity, string Code)> LoginKioskAsync(
        HttpClient client, string id, string password, CancellationToken cancel)
    {
        if (!IsKioskLogin(id) || password.EnumerateRunes().Count() is < 8 or > 256)
            throw new InvalidDataException();
        var raw = JsonSerializer.SerializeToUtf8Bytes(new { login = id.ToLowerInvariant(), password, platform = "windows" });
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, DeviceIdentity.Origin + "/v1/device/kiosk-login");
            request.Content = new ByteArrayContent(raw);
            request.Content.Headers.ContentType = new("application/json");
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(cancel);
            deadline.CancelAfter(ResponseTimeout);
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, deadline.Token)
                .ConfigureAwait(false);
            if (response.StatusCode != HttpStatusCode.OK)
                throw new HttpRequestException("키오스크 계정을 확인해 주세요.", null, response.StatusCode);
            const int limit = 8192;
            if (response.Content.Headers.ContentLength > limit) throw new InvalidDataException();
            await response.Content.LoadIntoBufferAsync(limit,deadline.Token).ConfigureAwait(false);
            var text = await response.Content.ReadAsStringAsync(deadline.Token).ConfigureAwait(false);
            var properties = Wire.Read(Encoding.UTF8.GetBytes(text)).EnumerateObject();
            if (properties.Any(p => p.Name is not ("url" or "code" or "server_key" or "org_id" or "device_id")))
                throw new InvalidDataException();
            return DeviceIdentity.ParseInvite(text);
        }
        finally { CryptographicOperations.ZeroMemory(raw); }
    }

    public async Task PairAsync(string code, CancellationToken cancel)
    {
        var response = await SendAsync("pair", new { platform = "windows", code, public_key = Wire.PublicKey(key) }, cancel);
        if (response.Text("action") != "paired" || response.GetProperty("local_sync").GetBoolean())
            throw new InvalidDataException();
    }

    public async Task<JsonElement> SendAsync(string operation, object body, CancellationToken cancel)
    {
        if (operation is not ("pair" or "sync" or "ota" or "wipe" or "branding" or "operator" or "operator-panel" or "register"
            or "member-login" or "member-qr" or "member-end" or "desk" or "help"))
            throw new ArgumentException("지원하지 않는 단말 요청입니다.", nameof(operation));

        var path = "/v1/device/" + operation;
        byte[] raw = JsonSerializer.SerializeToUtf8Bytes(body);
        try
        {
            var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString(CultureInfo.InvariantCulture);
            var nonce = Guid.NewGuid().ToString();
            var digest = Convert.ToHexStringLower(SHA256.HashData(raw));
            var message = string.Join("\n", "FP1", "POST", path, identity.Organization, identity.Device, now, nonce, digest);
            byte[] sig;
            lock (key) sig = key.SignData(Encoding.UTF8.GetBytes(message), HashAlgorithmName.SHA256, Der);
            using var request = new HttpRequestMessage(HttpMethod.Post, DeviceIdentity.Origin + path);
            request.Headers.Add("X-Org", identity.Organization.ToString());
            request.Headers.Add("X-Device", identity.Device.ToString());
            request.Headers.Add("X-Nonce", nonce);
            request.Headers.Add("X-Time", now);
            request.Headers.Add("X-Signature", Convert.ToBase64String(sig));
            request.Content = new ByteArrayContent(raw);
            request.Content.Headers.ContentType = new("application/json");
            // Headers-only completion lets us reject errors before reading their bodies.
            // Keep a single deadline across headers, body and decoding.
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(cancel);
            deadline.CancelAfter(ResponseTimeout);
            using var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, deadline.Token)
                .ConfigureAwait(false);
            if (response.StatusCode != HttpStatusCode.OK)
                throw new HttpRequestException("기기 연결과 이용 권한을 확인하세요.", null, response.StatusCode);
            if (response.Content.Headers.ContentLength > MaxResponseBytes) throw new InvalidDataException();
            await response.Content.LoadIntoBufferAsync(MaxResponseBytes, deadline.Token).ConfigureAwait(false);
            using var stream = await response.Content.ReadAsStreamAsync(deadline.Token).ConfigureAwait(false);
            using var outer = await JsonDocument.ParseAsync(stream, Wire.Options, deadline.Token).ConfigureAwait(false);
            byte[] data = outer.RootElement.GetProperty("payload").GetBytesFromBase64();
            JsonElement result;
            try
            {
                var signature = outer.RootElement.GetProperty("signature").GetBytesFromBase64();
                using var server = identity.Server();
                if (!server.VerifyData(data, signature, HashAlgorithmName.SHA256, Der))
                    throw new CryptographicException("서버 응답을 확인할 수 없습니다.");
                result = Wire.Read(data);
            }
            finally { CryptographicOperations.ZeroMemory(data); }
            long issued = result.GetProperty("issued_at").GetInt64();
            long received = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            if (issued < received - 30 || issued > received + 30 || result.Text("nonce") != nonce
                || result.GetProperty("org_id").GetGuid() != identity.Organization
                || result.GetProperty("device_id").GetGuid() != identity.Device
                || result.Text("operation") != operation || result.Text("purpose") != "attendance")
                throw new InvalidDataException("이 단말에 발급된 응답이 아닙니다.");
            return result;
        }
        finally { CryptographicOperations.ZeroMemory(raw); }
    }
}
