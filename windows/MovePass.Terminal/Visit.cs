using System.Text.Json;
using System.Text.RegularExpressions;

namespace MovePass.Terminal;

// Each visitor gets one bounded session. Input may extend idle time but never a server grant or receipt.
public sealed class Visit(TimeProvider clock)
{
    private long lastTouch = clock.GetTimestamp();
    private long began = clock.GetTimestamp();
    private int? limit;
    private DateTimeOffset? serverExpiry;
    private bool finished;
    public bool Administrative { get; init; }
    public string? Grant { get; private set; }

    public int Remaining
    {
        get
        {
            double seconds = finished ? double.PositiveInfinity : 60 - clock.GetElapsedTime(lastTouch).TotalSeconds;
            if (limit is int max) seconds = Math.Min(seconds, max - clock.GetElapsedTime(began).TotalSeconds);
            if (serverExpiry is DateTimeOffset expires)
                seconds = Math.Min(seconds, (expires - clock.GetUtcNow()).TotalSeconds);
            return (int)Math.Ceiling(Math.Max(0, seconds));
        }
    }

    public void Touch()
    {
        if (!finished && Remaining > 0) lastTouch = clock.GetTimestamp();
    }

    public void Identify(JsonElement reply)
    {
        if (reply.Text("action") != "verified" || !Regex.IsMatch(reply.Text("grant"), @"\A[0-9a-f]{64}\z"))
            throw new InvalidDataException();
        int seconds = reply.GetProperty("seconds").GetInt32();
        if (seconds is <= 0 or > 300) throw new InvalidDataException();
        Restrict(reply.GetProperty("issued_at").GetInt64() + seconds, seconds);
        Grant = reply.Text("grant");
    }

    public void Operator(long expiry) => Restrict(expiry, 180);

    private void Restrict(long until, int max)
    {
        if (finished || limit != null || Remaining == 0) throw new InvalidOperationException();
        serverExpiry = DateTimeOffset.FromUnixTimeSeconds(until);
        began = clock.GetTimestamp();
        limit = max;
        if (Remaining == 0) throw new InvalidDataException();
    }

    public string? Clear(int displaySeconds = 0)
    {
        var old = Grant;
        Grant = null;
        finished = true;
        began = clock.GetTimestamp();
        limit = Math.Clamp(displaySeconds, 0, 25);
        serverExpiry = null;
        return old;
    }
}
