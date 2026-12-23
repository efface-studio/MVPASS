using System.Diagnostics;
using System.IO.Compression;
using MovePass.Terminal;
using ZXing;
using ZXing.Common;

// Only accepts synthetic gray fixtures. Never print an encoded value.
internal static class QrReplay
{
    public static void Run(string directory)
    {
        var reader = new MemberReader();
        // Reproduce the previous single-code decision and 1280-wide preview.
        var baseline = new BarcodeReaderGeneric
        {
            AutoRotate = true,
            Options = new DecodingOptions { PossibleFormats = [BarcodeFormat.QR_CODE], TryInverted = true }
        };
        string[] entries = File.ReadAllLines(Path.Combine(directory, "cases.tsv"));
        foreach (var (mode, width, height) in new[] { ("old",1280,720), ("current",1280,720), ("current",1920,1080) })
        {
            var plane = new byte[width * height];
            var bgra = new byte[plane.Length * 4];
            foreach (var entry in entries)
            {
                var fields = entry.Split('\t');
                using (var file = File.OpenRead(Path.Combine(directory, $"{fields[0]}-{width}.y.gz")))
                using (var input = new GZipStream(file, CompressionMode.Decompress))
                {
                    input.ReadExactly(plane);
                    if (input.ReadByte() != -1) throw new InvalidDataException();
                }
                for (int i = 0; i < plane.Length; i++)
                {
                    bgra[4*i] = bgra[4*i+1] = bgra[4*i+2] = plane[i];
                    bgra[4*i+3] = 255;
                }
                long start = Stopwatch.GetTimestamp();
                var value = mode == "old"
                    ? baseline.Decode(bgra, width, height, RGBLuminanceSource.BitmapFormat.BGRA32)?.Text
                    : reader.Decode(bgra,width,height);
                if (value != null && !MemberReader.IsQr(value)) value = null;
                long time = (long)Stopwatch.GetElapsedTime(start).TotalMicroseconds;
                var status = value == null ? "none" : value == fields[1] ? "read" : "wrong";
                Console.WriteLine($"{fields[0]}\t{(mode == "old" ? "old" : width)}\t{status}\t{time}");
            }
        }
    }
}
