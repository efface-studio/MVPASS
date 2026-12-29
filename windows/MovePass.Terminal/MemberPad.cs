using System.Text;

namespace MovePass.Terminal;

/// <summary>Per-visit input. The password step never returns its raw value for display.</summary>
public sealed class MemberPad
{
    private readonly string? fieldKind;
    private bool replacing;
    private bool Numeric => fieldKind is "phone" or "secret" or "integer" or "number" or "eight_digits";
    private bool Full => Secret || (fieldKind != null && fieldKind != "login");
    private bool EnteringAddress => kiosk && !Secret && !value.Contains('.');
    private int Limit => fieldKind switch { "phone" => 11, "secret" => 12, "login" => 64,
        "password" => 256, "eight_digits" => 8, "invite" => 8192, "long" => 500, null => Secret ? 256 : kiosk ? 96 : 64, _ => 80 };
    public string? Response => fieldKind == null ? null : value;

    private readonly bool kiosk;
    public MemberPad(bool kiosk = false) { this.kiosk = kiosk; }
    public MemberPad(string kind, string initial, bool korean)
    {
        fieldKind = kind;
        value = raw = initial;
        replacing = kind == "integer" && initial.Length != 0;
        Mode = Numeric ? Layout.Digits : korean && kind is not ("email" or "invite" or "login" or "password") ? Layout.Hangul : Layout.Letters;
    }

    public enum Layout { Letters, Digits, Symbols, Hangul }
    public Layout Mode { get; private set; }
    public bool Shifted { get; private set; }
    public bool Secret { get; private set; }
    private string account = "", raw = "", value = "";
    public string Display => Secret || fieldKind is "secret" or "invite" or "password" ? new string('•', value.Length) : value;
    public bool Ready => fieldKind == null && (kiosk
        ? Secret ? value.EnumerateRunes().Count() is >= 8 and <= 256 : DeviceClient.IsKioskLogin(value)
        : Secret ? MemberReader.IsLogin(account, value) : MemberReader.IsAccount(value));

    public void Reset()
    {
        Mode = Layout.Letters;
        Shifted = Secret = false;
        account = raw = value = "";
    }

    public void Advance()
    {
        if (Secret || !Ready) return;
        var id = value;
        Reset();
        account = id;
        Secret = true;
    }

    public void Back()
    {
        if (!Secret) return;
        string id = account;
        Reset();
        raw = value = id;
    }

    public void Consume(Action<string, string> send)
    {
        if (!Secret || !Ready) return;
        var id = account;
        var password = value;
        Reset();
        send(id, password);
    }

    public IEnumerable<string[]> Rows()
    {
        static string[] Keys(string s) => s.Select(c => c.ToString()).ToArray();
        if (Mode == Layout.Digits)
        {
            yield return Keys("123");
            yield return Keys("456");
            yield return Keys("789");
            yield return fieldKind == "number" ? ["-", "0", ".", "⌫"] : [Numeric ? "지우기" : "ABC", "0", "⌫"];
            yield break;
        }
        if (Mode == Layout.Symbols)
        {
            yield return Keys("!@#$%^&*()");
            yield return Keys("-_=+[]{}|\\");
            yield return Keys(";:'\",.<>/?");
            yield return ["~", "`", "⌫"];
        }
        else
        {
            bool ko = Mode == Layout.Hangul;
            string Letters(string s) => Shifted ? s.ToUpperInvariant() : s;
            yield return Keys("1234567890");
            yield return Keys(ko ? Shifted ? "ㅃㅉㄸㄲㅆㅛㅕㅑㅒㅖ" : "ㅂㅈㄷㄱㅅㅛㅕㅑㅐㅔ" : Letters("qwertyuiop"));
            yield return Keys(ko ? "ㅁㄴㅇㄹㅎㅗㅓㅏㅣ" : Letters("asdfghjkl"));
            yield return ["⇧", .. Keys(ko ? "ㅋㅌㅊㅍㅠㅜㅡ" : Letters("zxcvbnm")), "⌫"];
        }
        yield return Full
            ? ["123", Mode == Layout.Symbols ? "ABC" : "#+=", Mode == Layout.Hangul ? "ABC" : "한글", "공백", fieldKind == "long" ? "↵" : "!", "@", "."]
            : EnteringAddress ? ["123", Mode == Layout.Hangul ? "ABC" : "한글", ".", "-", "_"]
            : ["123", ".", "-", "_"];
    }

    public void Press(string key)
    {
        if (Numeric && key is not ("⌫" or "지우기"))
        {
            bool digit = key.Length == 1 && char.IsAsciiDigit(key[0]);
            bool punctuation = fieldKind == "number" && ((key == "-" && raw.Length == 0) || (key == "." && !raw.Contains('.')));
            if (!digit && !punctuation) return;
            if (replacing) value = raw = "";
        }
        replacing = false;
        switch (key)
        {
            case "ABC": Mode = Layout.Letters; break;
            case "123": Mode = Layout.Digits; break;
            case "#+=" when Full: Mode = Layout.Symbols; break;
            case "한글" when Full || EnteringAddress: Mode = Layout.Hangul; break;
            case "⇧": Shifted = !Shifted; return;
            case "지우기": value = raw = ""; break;
            case "⌫":
                if (raw.Length > 0) raw = raw.Length > 1 && char.IsSurrogatePair(raw, raw.Length - 2) ? raw[..^2] : raw[..^1];
                value = Compose(raw);
                break;
            default:
                string c = key == "공백" ? " " : key == "↵" && fieldKind == "long" ? "\n" : key;
                if (c.Length != 1) return;
                bool jamo = EnteringAddress && Mode == Layout.Hangul && (Initial.Contains(c[0]) || Vowels.Contains(c[0]));
                if (!Full && !jamo && !MemberReader.IsAccount(c)) return;
                string next = Full || EnteringAddress ? Compose(raw + c) : value + c;
                if (next.Length > Limit) return;
                if (EnteringAddress && c == ".") Mode = Layout.Letters;
                raw += c;
                value = next;
                break;
        }
        Shifted = false;
    }

    private const string Initial = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
    private const string Vowels = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ";
    private const string Finals = " ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ";
    private static readonly Dictionary<string, char> Pairs = new()
    {
        ["ㅗㅏ"] = 'ㅘ', ["ㅗㅐ"] = 'ㅙ', ["ㅗㅣ"] = 'ㅚ', ["ㅜㅓ"] = 'ㅝ',
        ["ㅜㅔ"] = 'ㅞ', ["ㅜㅣ"] = 'ㅟ', ["ㅡㅣ"] = 'ㅢ', ["ㄱㅅ"] = 'ㄳ',
        ["ㄴㅈ"] = 'ㄵ', ["ㄴㅎ"] = 'ㄶ', ["ㄹㄱ"] = 'ㄺ', ["ㄹㅁ"] = 'ㄻ',
        ["ㄹㅂ"] = 'ㄼ', ["ㄹㅅ"] = 'ㄽ', ["ㄹㅌ"] = 'ㄾ', ["ㄹㅍ"] = 'ㄿ',
        ["ㄹㅎ"] = 'ㅀ', ["ㅂㅅ"] = 'ㅄ'
    };

    // Recompose two-set keystrokes on backspace, including clusters carried across syllables.
    private static string Compose(string input)
    {
        var result = new StringBuilder();
        char At(int index) => index < input.Length ? input[index] : '\0';
        int i = 0;
        while (i < input.Length)
        {
            int head = Initial.IndexOf(At(i)), vowel = Vowels.IndexOf(At(i + 1));
            if (head < 0 || vowel < 0) { result.Append(input[i++]); continue; }
            i += 2;
            if (i < input.Length && Pairs.TryGetValue(input.Substring(i - 1, 2), out char merged) && Vowels.Contains(merged))
            {
                vowel = Vowels.IndexOf(merged);
                i++;
            }
            int tail = 0;
            if (Finals.IndexOf(At(i)) > 0 && !Vowels.Contains(At(i + 1)))
            {
                tail = Finals.IndexOf(input[i++]);
                if (i < input.Length && !Vowels.Contains(At(i + 1)) && Pairs.TryGetValue(input.Substring(i - 1, 2), out char cluster))
                {
                    tail = Finals.IndexOf(cluster);
                    i++;
                }
            }
            result.Append((char)(0xAC00 + (head * 21 + vowel) * 28 + tail));
        }
        return result.ToString();
    }
}
