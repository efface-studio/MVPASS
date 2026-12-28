using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace MovePass.Terminal;

public sealed record Question(string Key, string Label, string Kind, bool Required, string Hint, string Initial, string[] Choices,
    int Minimum = 0, int Maximum = 0, int Increment = 0)
{
    public static Question[] Parse(JsonElement obj, bool enrollment)
    {
        var rows = obj.GetProperty("fields");
        if (rows.GetArrayLength() > (enrollment ? 12 : 40)) throw new InvalidDataException();
        var questions = new List<Question>();
        var keys = new HashSet<string>();
        foreach (var row in rows.EnumerateArray())
        {
            if (enrollment && !row.GetProperty("visible").GetBoolean()) continue;
            string key = row.Text("key"), kind = row.Text(enrollment ? "kind" : "type");
            string label = row.Text("label"), hint = row.Text("hint");
            if (!keys.Add(key) || !Regex.IsMatch(key, enrollment ? @"\Af_[a-z0-9_]{1,32}\z" : @"\A[a-zA-Z0-9_-]{1,60}\z")
                || label.Length is < 1 or > 240 || hint.Length > 500
                || kind is not ("text" or "long" or "select" or "email" or "check" or "phone" or "number" or "date" or "time" or "secret")
                || (enrollment && kind is "time" or "secret"))
                throw new InvalidDataException();
            var options = row.GetProperty("options").EnumerateArray()
                .Select(x => x.GetString() ?? throw new InvalidDataException()).ToArray();
            if (options.Length > 30 || (kind == "select" && options.Length == 0) ||
                options.Distinct().Count() != options.Length) throw new InvalidDataException();
            questions.Add(new(key, label, kind, row.GetProperty("required").GetBoolean(),
                hint, enrollment || kind == "secret" ? "" : row.Text("initial"), options,
                row.TryGetProperty("minimum", out var min) ? min.GetInt32() : 0,
                row.TryGetProperty("maximum", out var max) ? max.GetInt32() : 0,
                row.TryGetProperty("increment", out var inc) ? inc.GetInt32() : 0));
        }
        return questions.ToArray();
    }

    public string Keyboard => Key switch
    {
        "center_password" or "center_repeat" => "password",
        "center_login" => "login",
        "center_birth" or "center_number" => "eight_digits",
        _ => Kind == "number" && !Key.StartsWith("f_", StringComparison.Ordinal) ? "integer" : Kind
    };

    public bool Valid(string answer)
    {
        if (answer.Length == 0) return !Required;
        if (Keyboard == "password") return answer.EnumerateRunes().Count() is >= 8 and <= 256 && !answer.Any(char.IsControl);
        if (Keyboard == "login") return MemberReader.IsAccount(answer);
        if (Keyboard == "eight_digits") return Regex.IsMatch(answer, @"\A[0-9]{8}\z");
        if (answer.EnumerateRunes().Count() > (Kind == "long" ? 500 : 80) ||
            answer.Any(c => char.IsControl(c) && !(Kind == "long" && c == '\n'))) return false;
        return Kind switch
        {
            "select" => Choices.Contains(answer),
            "check" => answer == "확인",
            "date" => DateOnly.TryParseExact(answer, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _),
            "time" => TimeOnly.TryParseExact(answer, "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out _),
            "number" => Regex.IsMatch(answer, @"\A-?[0-9]{1,12}(?:\.[0-9]{1,4})?\z"),
            "email" => Regex.IsMatch(answer, @"\A[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+\z", RegexOptions.NonBacktracking),
            "phone" => Regex.IsMatch(answer, @"\A0(?:[- ]*[0-9]){8,10}\z"),
            "secret" => Regex.IsMatch(answer, @"\A[0-9]{12}\z"),
            _ => true
        };
    }
}

public sealed record Step(string Caption, string Detail, string Command, bool Submit,
    string? Photo = null, string? Availability = null, string? Graphic = null,
    string? Summary = null, string? Location = null, bool Unavailable = false);

public sealed class DeskPage
{
    public string Title { get; }
    public string Detail { get; }
    public string Ticket { get; }
    public bool Finished { get; }
    public Question[] Fields { get; }
    public Step[] Actions { get; }
    public ReservationCalendar? Calendar { get; }
    public string? Stage { get; }
    public string? Kind { get; }

    public bool Confirmation => Stage == "center-confirm" && Fields.Length == 0 && Actions.Length == 2
        && Actions.All(step => !step.Unavailable && !step.Submit);

    public string? Shortcut(string label, bool member)
    {
        if (Finished || Fields.Length != 0 || (label == "동아리" && !member) || (label == "회원가입" && member)) return null;
        if (label == "신청 내역") label = member ? "내 신청 내역" : "접수번호로 조회";
        var matches = Actions.Where(a => !a.Submit && !a.Unavailable && a.Caption == label).ToArray();
        return matches.Length == 1 ? matches[0].Command : null;
    }

    public DeskPage(JsonElement reply)
    {
        if (reply.Text("action") != "desk") throw new InvalidDataException();
        var page = reply.GetProperty("page");
        Stage = page.Optional("stage");
        Kind = page.Optional("kind");
        Title = page.Text("title");
        Detail = page.Text("detail");
        Ticket = page.Optional("ticket") ?? "";
        Finished = page.GetProperty("finished").GetBoolean();
        Fields = Question.Parse(page, false);
        Actions = page.GetProperty("actions").EnumerateArray()
            .Select(row => new Step(row.Text("label"), row.Text("detail"),
                row.Text("command"), row.GetProperty("submit").GetBoolean(),
                row.Optional("photo"), row.Optional("availability"), row.Optional("graphic"),
                row.Optional("summary"), row.Optional("location"),
                row.TryGetProperty("unavailable", out var blocked) && blocked.GetBoolean())).ToArray();
        if (Title.Length == 0 || Actions.Length > 24 || Actions.Any(a => a.Command.Length is < 1 or > 4000)
            || (Finished && (Actions.Length != 0 || Fields.Length != 0))
            || (Ticket.Length > 0 && (!Finished || !Regex.IsMatch(Ticket, @"\A[0-9]{12}\z"))))
            throw new InvalidDataException();
        if (page.Optional("picker") is { } picker)
        {
            if (Stage != "schedule" || picker.Length is < 1 or > 4000 || Actions.LastOrDefault()?.Submit != true)
                throw new InvalidDataException();
            Fields = Fields.Where(q => q.Key is not ("time" or "day")).ToArray();
            Actions[^1] = new Step("날짜와 시간 선택", "", picker, true);
        }
        if (page.TryGetProperty("calendar", out var calendar))
        {
            if (Stage != "slots" || Finished || Fields.Length != 0 || Actions.Length != 0)
                throw new InvalidDataException();
            Calendar = new ReservationCalendar(calendar);
        }
    }
}

public sealed class DeskTrail
{
    private readonly List<(DeskPage Page, Dictionary<string, string> Answers)> pages = [];
    public bool Available => pages.Count > 0;
    public void Push(DeskPage screen, Dictionary<string, string> values)
    {
        if (screen.Finished || screen.Stage is not ("catalog" or "schedule" or "slots" or "intake" or "clubs")) { Clear(); return; }
        if (pages.Count == 12) pages.RemoveAt(0);
        pages.Add((screen, values.Where(kv => screen.Stage == "schedule"
            && kv.Key is "quantity" or "minutes" or "linked" or "day" or "time").ToDictionary()));
    }
    public (DeskPage Page, Dictionary<string, string> Answers) Back()
    {
        var last = pages[^1];
        pages.RemoveAt(pages.Count - 1);
        return last;
    }
    public void Clear() => pages.Clear();
}

public sealed record OperatorState(string Name, int? Checks, int? Requests, bool SiteEnabled, bool Paused)
{
    public static OperatorState Parse(JsonElement state)
    {
        int? Count(string name) => state.TryGetProperty(name, out var n) && n.ValueKind != JsonValueKind.Null
            ? n.GetInt32() : null;
        return new(state.Text("name"), Count("checks"), Count("requests"),
            state.GetProperty("site_enabled").GetBoolean(), state.GetProperty("paused").GetBoolean());
    }
}

// Keep transient secrets out of the custom form and generated record formatting.
public sealed class AssistedMember(string login, string password, string confirmation)
{
    public string? Problem
    {
        get
        {
            if (login.Length == 0 && password.Length == 0 && confirmation.Length == 0) return null;
            if (!MemberReader.IsAccount(login)) return "아이디는 영문, 숫자, 마침표, 밑줄, 하이픈으로 입력해 주세요.";
            if (!MemberReader.IsLogin(login, password) || password.Trim().EnumerateRunes().Count() < 8 ||
                password == login || password == login.ToLowerInvariant())
                return "비밀번호는 아이디와 다르게 8자 이상 입력해 주세요.";
            return password == confirmation ? null : "비밀번호가 일치하지 않습니다.";
        }
    }

    internal object? Credentials()
    {
        if (Problem != null) throw new InvalidDataException();
        return login.Length == 0 ? null : new { login, password };
    }
}

public sealed class Registration(JsonElement reply)
{
    public string Site { get; } = reply.Text("site_name");
    public long Expires { get; } = reply.GetProperty("expires_at").GetInt64();
    public long ValidUntil { get; } = reply.GetProperty("valid_until").GetInt64();
    public int Revision { get; } = reply.GetProperty("form").GetProperty("revision").GetInt32();
    public string Instructions { get; } = reply.GetProperty("form").Optional("instructions") ?? "";
    public Question[] Fields { get; } = Question.Parse(reply.GetProperty("form"), true);
    public bool CanIssueMember { get; } = reply.TryGetProperty("can_issue_member", out var allowed)
        && allowed.ValueKind == JsonValueKind.True;
    private readonly string grant = reply.Text("grant");
    public OperatorState? Panel { get; } = reply.TryGetProperty("panel", out var p) ? OperatorState.Parse(p) : null;
    internal object PanelRequest(string action) => action is "inspect" or "pause" or "resume"
        ? new { grant, action } : throw new InvalidDataException();

    public object Values(string name, string affiliation, Dictionary<string, string> values, AssistedMember? account = null)
    {
        var answers = new Dictionary<string, string>();
        foreach (var field in Fields)
        {
            string v = values.GetValueOrDefault(field.Key, "").Trim();
            if (!field.Valid(v)) throw new InvalidDataException();
            if (v.Length != 0) answers.Add(field.Key, v);
        }
        var form = new { revision = Revision, answers };
        if (account?.Credentials() is not { } member) return new { name, affiliation, grant, form };
        if (!CanIssueMember) throw new InvalidDataException();
        return new { name, affiliation, grant, form, member };
    }
}
