using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Globalization;

namespace MovePass.Terminal;

public static class UpdateReport
{
    public const long MaxRevision = 9007199254740991;
    public static string Version => typeof(UpdateReport).Assembly.GetName().Version!.ToString(3);
    public static readonly int Build = int.Parse(typeof(UpdateReport).Assembly
        .GetCustomAttributes<AssemblyMetadataAttribute>().Single(a => a.Key == "MovePassPackageBuild").Value!,
        CultureInfo.InvariantCulture);

    public static bool IsCurrent(JsonElement sync, long display) =>
        sync.TryGetProperty("ota_current", out var receipt) && receipt.ValueKind == JsonValueKind.Object &&
        receipt.TryGetProperty("build", out var build) && build.ValueKind == JsonValueKind.Number &&
        build.TryGetInt32(out var number) && number == Build &&
        receipt.TryGetProperty("display", out var edition) && edition.ValueKind == JsonValueKind.Number &&
        edition.TryGetInt64(out var revision) && revision is >= 0 and <= MaxRevision && revision == display;

    public static object Body(long display, long app, string status) =>
        new { version = Version, build = Build, display, app, status };
}

public sealed record WelcomeEdition(long Revision, string Language, bool Large, string Background,
    string Ko, string En, string Zh, string Ja)
{
    public static WelcomeEdition Default { get; } = new(0, "ko", false, "lobby", "", "", "", "");

    public string Greeting(string language, string name, string fallback)
    {
        var text = language switch { "en" => En, "zh" => Zh, "ja" => Ja, _ => Ko };
        return (text.Length == 0 ? fallback : text).Replace("{기관명}", name, StringComparison.Ordinal);
    }

    public static WelcomeEdition Read(JsonElement data)
    {
        long revision = data.GetProperty("revision").GetInt64();
        var language = data.Text("language");
        var background = data.Text("background");
        if (revision is <= 0 or > UpdateReport.MaxRevision || language is not ("ko" or "en" or "zh" or "ja") ||
            background is not ("lobby" or "light" or "white")) throw new InvalidDataException();
        string Message(string code)
        {
            string value = data.Text(code).Trim();
            if (value.Length == 0) return "";
            if (value.EnumerateRunes().Count() > 80 || value.Count(c => c == '\n') > 1 ||
                value.Split("{기관명}").Length != 2 || value.Replace("{기관명}", "").Any(c =>
                    c is '<' or '>' or '{' or '}' || (c != '\n' && char.IsControl(c)))) throw new InvalidDataException();
            return value;
        }
        return new(revision, language, data.GetProperty("large").GetBoolean(), background,
            Message("ko"), Message("en"), Message("zh"), Message("ja"));
    }
}

public sealed record AppEdition(long Revision, string Version, int Build, long Size, string Digest, long Until, Uri Location)
{
    public bool Same(AppEdition? other) => other != null && Revision == other.Revision && Version == other.Version &&
        Build == other.Build && Size == other.Size && Digest == other.Digest;

    public static AppEdition Read(JsonElement data, long now, long last)
    {
        var revision = data.GetProperty("revision").GetInt64();
        var build = data.GetProperty("build").GetInt32();
        var size = data.GetProperty("size").GetInt64();
        var version = data.Text("version");
        var sha = data.Text("sha256");
        var until = data.GetProperty("until").GetInt64();
        var url = data.Text("url");
        if (data.Text("platform") != "windows" || data.Text("name") != "MVPASS-Windows-x64.zip" ||
            revision is <= 0 or > UpdateReport.MaxRevision || revision < last || build <= UpdateReport.Build ||
            size is <= 0 or > 536870912 || until <= now || until > now + 660 ||
            !Regex.IsMatch(version, @"\A[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}\z") ||
            !Regex.IsMatch(sha, @"\A[0-9a-f]{64}\z") ||
            !Regex.IsMatch(url, @"\Ahttps://[a-z0-9-]{1,63}\.mvpass\.kr/v1/install/updates/[0-9A-Za-z_-]{43}/" +
                revision.ToString(CultureInfo.InvariantCulture) + @"/MVPASS-Windows-x64\.zip\?until=" +
                until.ToString(CultureInfo.InvariantCulture) + @"&proof=[0-9A-Za-z_-]{43}\z"))
            throw new InvalidDataException();
        return new(revision, version, build, size, sha, until, new Uri(url));
    }
}

public sealed record UpdatePlan(WelcomeEdition? Display, AppEdition? App)
{
    public static UpdatePlan Read(JsonElement data, long now, long current, long last)
    {
        if (data.Text("action") != "ota" || data.Text("platform") != "windows") throw new InvalidDataException();
        var display = data.GetProperty("display");
        var app = data.GetProperty("app");
        var next = display.ValueKind == JsonValueKind.Null ? null : WelcomeEdition.Read(display);
        if (next != null && next.Revision <= current) throw new InvalidDataException();
        return new(next, app.ValueKind == JsonValueKind.Null ? null : AppEdition.Read(app, now, last));
    }
}
