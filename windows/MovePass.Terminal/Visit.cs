using System.Text.Json;
using System.Text.RegularExpressions;

namespace MovePass.Terminal;

// Each visitor gets one bounded session. Input may extend idle time but never a server grant or receipt.
public sealed class Visit(TimeProvider clock)
{
    private long lastTouch = clock.GetTimestamp();
    private long began = clock.GetTimestamp();
    private double? limit;
    private DateTimeOffset? serverExpiry;
    private bool finished;
    public bool Administrative { get; init; }
    public string? Grant { get; private set; }

    public int Remaining
    {
        get
        {
            double seconds = finished ? double.PositiveInfinity : 60 - clock.GetElapsedTime(lastTouch).TotalSeconds;
            if (limit is double max) seconds = Math.Min(seconds, max - clock.GetElapsedTime(began).TotalSeconds);
            if (serverExpiry is DateTimeOffset expires)
                seconds = Math.Min(seconds, (expires - clock.GetUtcNow()).TotalSeconds);
            return (int)Math.Ceiling(Math.Max(0, seconds));
        }
    }

    public void Touch()
    {
        if (!finished && Remaining > 0) lastTouch = clock.GetTimestamp();
    }

    public static string? VerifiedToken(JsonElement reply)
    {
        if (reply.Text("action") != "verified") return null;
        var token = reply.Text("grant");
        return Regex.IsMatch(token, @"\A[0-9a-f]{64}\z") ? token : null;
    }

    public void Identify(JsonElement reply, long? sent = null)
    {
        var token = VerifiedToken(reply) ?? throw new InvalidDataException();
        int seconds = reply.GetProperty("seconds").GetInt32();
        long issued = reply.GetProperty("issued_at").GetInt64();
        if (seconds is <= 0 or > 300 || issued <= 0 || issued > 253402300799L - seconds)
            throw new InvalidDataException();
        long until = reply.TryGetProperty("expires_at", out var end) ? end.GetInt64() : issued + seconds;
        if (until <= issued || until > issued + seconds) throw new InvalidDataException();
        var elapsed = sent is long timestamp ? clock.GetElapsedTime(timestamp).TotalSeconds : 0;
        if (elapsed < 0) throw new InvalidDataException();
        Restrict(until, until - issued - elapsed);
        Grant = token;
    }

    public void Operator(long expiry) => Restrict(expiry, 180);

    private void Restrict(long until, double max)
    {
        if (finished || limit != null || Remaining == 0) throw new InvalidOperationException();
        var end = DateTimeOffset.FromUnixTimeSeconds(until);
        // A clock correction must not extend the remaining time seen on receipt.
        double left = Math.Min(max, (end - clock.GetUtcNow()).TotalSeconds);
        if (left <= 0) throw new InvalidDataException();
        serverExpiry = end;
        began = clock.GetTimestamp();
        limit = left;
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
