using System.Net;
using System.Security.Cryptography;
using System.Text.Json;
using MovePass.Terminal;

internal sealed class ResponseChecks(HttpContent content) : HttpMessageHandler
{
    private sealed class Oversize : HttpContent
    {
        protected override bool TryComputeLength(out long length) { length = 0; return false; }
        protected override async Task SerializeToStreamAsync(Stream stream, TransportContext? context)
        {
            var chunk = new byte[8192];
            for (var i = 0; i < 33; i++) await stream.WriteAsync(chunk);
        }
    }

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancel) =>
        Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = content });

    private static async Task<bool> Rejects<T>(HttpContent content) where T : Exception
    {
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        using var http = new HttpClient(new ResponseChecks(content));
        var client = new DeviceClient(new DeviceIdentity(Guid.NewGuid(), Guid.NewGuid(), Wire.PublicKey(key)), key, http);
        try { await client.SendAsync("sync", new { }, default); return false; }
        catch (T) { return true; }
    }

    public static async Task Run(Action<bool, string> check)
    {
        check(await Rejects<InvalidDataException>(new ByteArrayContent(new byte[256 * 1024 + 1])),
            "기기 응답의 선언된 크기 제한");
        check(await Rejects<HttpRequestException>(new Oversize()), "길이가 없는 응답도 수신량 제한");
        check(await Rejects<JsonException>(new StringContent("""{"payload":"","payload":""}""")),
            "중복된 응답 필드 거부");
    }
}
