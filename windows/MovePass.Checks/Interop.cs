using System.Net;
using System.Security.Cryptography;
using System.Text.Json;
using MovePass.Terminal;

// Only this test executable uses stdin/stdout. The production client always calls the designated origin.
internal sealed class Interop : HttpMessageHandler
{
    private static async Task<JsonElement> Step(string command)
    {
        await Console.Out.WriteLineAsync(JsonSerializer.Serialize(new { command }));
        return JsonSerializer.Deserialize<JsonElement>(await Console.In.ReadLineAsync() ?? throw new EndOfStreamException());
    }

    private bool lose;
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancel)
    {
        if (request.RequestUri?.GetLeftPart(UriPartial.Authority) != DeviceIdentity.Origin
            || request.Method != HttpMethod.Post || request.Content == null) throw new InvalidDataException();
        var envelope = new
        {
            path = request.RequestUri.AbsolutePath,
            headers = request.Headers.ToDictionary(x => x.Key, x => x.Value.Single()),
            body = await request.Content.ReadAsByteArrayAsync(cancel)
        };
        await Console.Out.WriteLineAsync(JsonSerializer.Serialize(envelope));
        var reply = JsonSerializer.Deserialize<JsonElement>(await Console.In.ReadLineAsync(cancel) ?? throw new EndOfStreamException());
        if (lose)
        {
            lose = false;
            throw new HttpRequestException();
        }
        return new HttpResponseMessage((HttpStatusCode)reply.GetProperty("status").GetInt32())
        {
            Content = new ByteArrayContent(reply.GetProperty("body").GetBytesFromBase64())
        };
    }

    private static void Ensure(bool condition, string where)
    {
        if (!condition) throw new InvalidOperationException(where);
    }

    public static async Task Check()
    {
        var config = await Step("start");
        using var pairKey = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        using var handler = new Interop();
        using var http = new HttpClient(handler);
        var ct = CancellationToken.None;
        var invitation = config.TryGetProperty("account", out var account)
            ? await DeviceClient.LoginKioskAsync(http, account.Text("login"), account.Text("password"), ct)
            : DeviceIdentity.ParseInvite(config.GetProperty("invite").GetRawText());
        var client = new DeviceClient(invitation.Identity, pairKey, http);
        await client.PairAsync(invitation.Code, ct);
        var station = new Station(client);
        var settings = Services.Parse(await station.SyncAsync(false, 1000, ct));
        Ensure(await station.CheckUpdatesAsync(0, 0, "idle", ct) is { Display: null, App: null }, "OTA enrollment");
        Ensure(settings is { Login: true, Qr: true, Onsite: true, Operator: true }, "services");
        var auth = config.GetProperty("auth");
        var result = await station.LoginAsync(auth.Text("login"), auth.Text("password"), false, ct);
        Ensure(result.Text("action") == "attended" && result.Text("name") != "" &&
            result.Text("affiliation") != "" && result.GetProperty("moment").GetInt64() > 0, "login");
        var qr = await station.PresentAsync(config.Text("qr"), false, ct);
        Ensure(qr.Text("action") == "already_attended", "duplicate");
        Ensure((await station.PresentAsync(config.Text("qr"), false, ct)).Text("action") == "invalid", "consumed QR");
        var visit = new Visit(TimeProvider.System);
        visit.Identify(await station.LoginAsync(auth.Text("login"), auth.Text("password"), true, ct));
        var member = new DeskPage(await station.DeskAsync(visit.Grant, "", new(), ct));
        Ensure(member.Actions.Any(x => x.Caption == "내 신청 내역"), "member menu");
        await station.EndAsync(visit.Clear()!, ct);
        async Task<DeskPage> Next(DeskPage? page = null, string? caption = null, Dictionary<string, string>? answers = null)
        {
            var action = page?.Actions.Single(x => x.Caption == caption).Command ?? "";
            return new DeskPage(await station.DeskAsync(null, action, answers ?? new(), ct));
        }
        var home = await Next();
        var group = await Next(home, "비회원·단체 입장");
        Ensure(group.Fields.Any(q => q.Key == "count" && q.Valid("2")), "party");
        handler.lose = true;
        var entry = await Next(group, "입장하기", new() { { "count", "2" }, { "count0", "2" } });
        Ensure(entry.Finished && entry.Ticket.Length == 12, "receipt");
        var query = await Next(await Next(), "접수번호로 조회");
        Ensure(query.Fields.Single().Valid(entry.Ticket), "ticket");
        var detail = await Next(query, "확인하기", new() { { "ticket", entry.Ticket } });
        Ensure((await Next(detail, "퇴장하기")).Finished, "checkout");
        var op = await Step("operator");
        var unlock = await station.UnlockAsync(op.Text("key"), ct) ?? throw new InvalidDataException();
        Ensure(unlock.Fields.Length == 3 && unlock.Fields.Any(q => q.Key == "f_age"), "operator");
        var created = await station.RegisterAsync(unlock, "시험 등록", "검증 그룹", new() { { "f_age", "중등" } }, ct);
        Ensure(created.Text("action") == "registered" && created.Text("employee_no") != "", "register");
        await Step("block");
        Ensure((await station.SyncAsync(true, 1000, ct)).Text("action") == "blocked", "block");
        await Step("resume");
        Ensure(Services.Parse(await station.SyncAsync(false, 1000, ct)).Qr, "resume");
        await Step("wipe");
        Ensure((await station.SyncAsync(false, 1000, ct)).Text("action") == "wipe", "wipe");
        await station.WipeAsync(ct);
        await Step("done");
    }
}
