using System.Text.Json;

namespace MovePass.Terminal;

// Dates and times use the server's timezone. Availability never depends on the station clock.
public sealed class ReservationCalendar
{
    public int Year { get; }
    public int Month { get; }
    public int Weekday { get; }
    public int Today { get; }
    public string Previous { get; }
    public string Next { get; }
    public string Confirm { get; }
    public string Refresh { get; }
    public string[] Slots { get; }
    private readonly int[] offsets;
    private readonly int interval;

    public ReservationCalendar(JsonElement value)
    {
        Year = value.GetProperty("year").GetInt32();
        Month = value.GetProperty("month").GetInt32();
        Weekday = value.GetProperty("weekday").GetInt32();
        Today = value.GetProperty("today").GetInt32();
        Previous = value.Text("previous");
        Next = value.Text("next");
        Refresh = value.Text("refresh");
        Confirm = value.Text("confirm");
        interval = value.GetProperty("interval").GetInt32();
        Slots = value.GetProperty("slots").EnumerateArray().Select(x => x.GetString() ?? throw new InvalidDataException()).ToArray();
        offsets = value.GetProperty("offsets").EnumerateArray().Select(x => x.GetInt32()).ToArray();
        if (Year is < 1 or > 9999 || Month is < 1 or > 12 || Weekday is < 0 or > 6 || interval is < 5 or > 240 ||
            Slots.Length is < 28 or > 31 || offsets.Length != Slots.Length || Today < 0 || Today > Slots.Length ||
            Confirm.Length is < 1 or > 4000 || Refresh.Length is < 1 or > 4000 || Previous.Length > 4000 || Next.Length > 4000)
            throw new InvalidDataException();
        for (var i = 0; i < Slots.Length; ++i)
        {
            if (offsets[i] is < 0 or >= 1440 || Slots[i].Length > 288 ||
                offsets[i] + (Slots[i].Length - 1) * interval >= 1440 || Slots[i].Any(c => c is not ('0' or '1')))
                throw new InvalidDataException();
        }
    }

    public readonly record struct Time(int Minute, bool Enabled)
    {
        public int Period => Minute < 720 ? 0 : Minute < 1080 ? 1 : 2;
        public string Caption => FormattableString.Invariant($"{Minute / 60:00}:{Minute % 60:00}");
    }

    public Time[] Times(int day) => Slots[day - 1].Select((bit, i) =>
        new Time(offsets[day - 1] + i * interval, bit == '1')).ToArray();
}
