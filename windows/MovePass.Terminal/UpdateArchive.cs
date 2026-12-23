using System.IO.Compression;
using System.Security.Cryptography;

namespace MovePass.Terminal;

public static class UpdateArchive
{
    // Only the signed self-contained application is executable. No archive path is used as a destination.
    public static async Task VerifyAsync(Stream download, Stream work, AppEdition release, CancellationToken ct)
    {
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        var buffer = new byte[65536];
        long total = 0;
        int read;
        while ((read = await download.ReadAsync(buffer, ct)) != 0)
        {
            if ((total += read) > release.Size) throw new InvalidDataException();
            hash.AppendData(buffer, 0, read);
            await work.WriteAsync(buffer.AsMemory(0, read), ct);
        }
        if (total != release.Size || Convert.ToHexStringLower(hash.GetHashAndReset()) != release.Digest)
            throw new InvalidDataException();
        await work.FlushAsync(ct);
        work.Position = 0;
    }

    public static async Task UnpackAsync(Stream work, Stream target, CancellationToken ct)
    {
        using var archive = new ZipArchive(work, ZipArchiveMode.Read, leaveOpen:true);
        var allowed = new HashSet<string>(StringComparer.Ordinal) {
            "MVPASS.exe", "MVPASS.txt", "licenses/dotnet.txt", "licenses/dotnet-third-party.txt",
            "licenses/windows-desktop.txt", "licenses/apache-2.0.txt", "licenses/zxing.txt"
        };
        foreach (var entry in archive.Entries)
            if (!allowed.Remove(entry.FullName)) throw new InvalidDataException();
        var exe = archive.GetEntry("MVPASS.exe") ?? throw new InvalidDataException();
        if (exe.Length is < 1048576 or > 536870912) throw new InvalidDataException();
        using var source = exe.Open();
        var buffer = new byte[65536];
        long total = 0;
        int read;
        while ((read = await source.ReadAsync(buffer, ct)) != 0)
        {
            if ((total += read) > exe.Length) throw new InvalidDataException();
            await target.WriteAsync(buffer.AsMemory(0, read), ct);
        }
        if (total != exe.Length) throw new InvalidDataException();
        await target.FlushAsync(ct);
    }
}
