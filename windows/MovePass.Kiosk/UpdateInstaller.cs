using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.Json;
using MovePass.Terminal;

namespace MovePass.Kiosk;

// The staged, verified single-file build performs the hand-off after the current app exits.
// Only its own adjacent MVPASS.exe can be replaced. There is no shell, elevation or external updater.
internal sealed class UpdateInstaller : IDisposable
{
    private sealed record Handoff(int Parent, string OldHash, string NewHash, int Build, long Deadline);
    private readonly Guid id = Guid.NewGuid();
    private readonly string folder;
    private bool handedOff;
    private string Candidate => CandidateName(folder,id);
    private string Installed => Path.Combine(folder, "MVPASS.exe");
    private static string CandidateName(string directory, Guid key) =>
        Path.Combine(directory, $"MVPASS.update-{key:N}.exe");
    private static string EventName(Guid key, string phase) => $@"Local\MVPASS-{key:N}-{phase}";
    private static bool Safe(Exception e) => e is IOException or UnauthorizedAccessException or CryptographicException
        or Win32Exception or InvalidOperationException or ArgumentException or InvalidDataException
        or NotSupportedException or JsonException or WaitHandleCannotBeOpenedException;
    private static void Remove(string file)
    {
        try { File.Delete(file); } catch (Exception e) when (Safe(e)) { }
    }

    internal UpdateInstaller()
    {
        var current = Environment.ProcessPath ?? throw new InvalidDataException();
        folder = Path.GetDirectoryName(current) ?? throw new InvalidDataException();
        if (!string.Equals(current,Installed,StringComparison.OrdinalIgnoreCase) ||
            File.GetAttributes(current).HasFlag(FileAttributes.ReparsePoint))
            throw new InvalidDataException();
    }

    public void Dispose()
    {
        if (handedOff) return;
        Remove(Candidate);
        Remove(Candidate+".ticket");
    }

    private static string Digest(FileStream stream) => Convert.ToHexStringLower(SHA256.HashData(stream));
    private static string Digest(string path)
    {
        using var stream = File.OpenRead(path);
        return Digest(stream);
    }

    internal async Task PrepareAsync(HttpClient http, AppEdition update, CancellationToken ct)
    {
        if (DateTimeOffset.UtcNow.ToUnixTimeSeconds() >= update.Until) throw new InvalidDataException();
        using var response = await http.GetAsync(update.Location,HttpCompletionOption.ResponseHeadersRead,ct);
        if (response.StatusCode != HttpStatusCode.OK ||
            response.Content.Headers.ContentLength is long length && length != update.Size) throw new InvalidDataException();
        await using var input = await response.Content.ReadAsStreamAsync(ct);
        await using var work = new FileStream(Candidate+".part", FileMode.CreateNew, FileAccess.ReadWrite,
            FileShare.None,65536,FileOptions.Asynchronous | FileOptions.DeleteOnClose);
        await UpdateArchive.VerifyAsync(input,work,update,ct);
        await using (var destination = new FileStream(Candidate,FileMode.CreateNew,FileAccess.Write,FileShare.None,65536,true))
        {
            await UpdateArchive.UnpackAsync(work,destination,ct);
            destination.Flush(true);
        }
        var info = FileVersionInfo.GetVersionInfo(Candidate);
        if (info.ProductName != "MVPASS" || info.CompanyName != "efface" || info.FileVersion != update.Version+".0")
            throw new InvalidDataException();
        var ticket = new Handoff(Environment.ProcessId,Digest(Installed),Digest(Candidate),update.Build,
            DateTimeOffset.UtcNow.ToUnixTimeSeconds()+180);
        var bytes = ProtectedData.Protect(JsonSerializer.SerializeToUtf8Bytes(ticket),id.ToByteArray(),DataProtectionScope.CurrentUser);
        await using var ticketFile = new FileStream(Candidate+".ticket",FileMode.CreateNew,FileAccess.Write);
        await ticketFile.WriteAsync(bytes,ct);
    }

    private static Process Launch(string path, string mode, Guid key)
    {
        var config = new ProcessStartInfo(path) { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(path)! };
        config.ArgumentList.Add(mode);
        config.ArgumentList.Add(key.ToString("N"));
        return Process.Start(config) ?? throw new InvalidOperationException();
    }

    private static Handoff ReadTicket(string path, Guid key)
    {
        var ticket = path+".ticket";
        if (new FileInfo(ticket).Length is <=0 or > 4096) throw new InvalidDataException();
        var bytes = ProtectedData.Unprotect(File.ReadAllBytes(ticket),key.ToByteArray(),DataProtectionScope.CurrentUser);
        var permit = JsonSerializer.Deserialize<Handoff>(bytes) ?? throw new InvalidDataException();
        if (permit.Deadline < DateTimeOffset.UtcNow.ToUnixTimeSeconds()) throw new InvalidDataException();
        return permit;
    }

    internal async Task<bool> LaunchAsync(CancellationToken ct)
    {
        // Deny changes to the staged file from the last digest check through child startup.
        using var file = File.OpenRead(Candidate);
        var permit = ReadTicket(Candidate,id);
        if (permit.Parent!=Environment.ProcessId || permit.NewHash!=Digest(file)) throw new InvalidDataException();
        ct.ThrowIfCancellationRequested();
        using var started = new EventWaitHandle(false,EventResetMode.ManualReset,EventName(id,"ready"));
        using var child = Launch(Candidate,"--apply-update",id);
        handedOff = await Task.Run(()=>started.WaitOne(TimeSpan.FromSeconds(25)),ct);
        return handedOff;
    }

    // The old process only exits after this copy can load under the same Windows user.
    internal static void Apply(Guid key)
    {
        string file = Environment.ProcessPath ?? "";
        string directory = Path.GetDirectoryName(file) ?? "";
        if (!string.Equals(file,CandidateName(directory,key),StringComparison.OrdinalIgnoreCase)) return;
        var target = Path.Combine(directory,"MVPASS.exe");
        var replacing = file+".new";
        try
        {
            using var ready = EventWaitHandle.OpenExisting(EventName(key,"ready"));
            var ticket = ReadTicket(file,key);
            if (ticket.Build != UpdateReport.Build || ticket.NewHash != Digest(file) || ticket.OldHash != Digest(target))
                return;
            using var parent = Process.GetProcessById(ticket.Parent);
            if (!string.Equals(parent.MainModule?.FileName,target,StringComparison.OrdinalIgnoreCase)) return;
            File.Copy(file,replacing,false);
            if (Digest(replacing) != ticket.NewHash) return;
            ready.Set();
            if (!parent.WaitForExit(30000)) return;
            bool StartCandidate()
            {
                using var healthy = new EventWaitHandle(false,EventResetMode.ManualReset,EventName(key,"healthy"));
                using var next = Launch(target,"--updated",key);
                var deadline = Environment.TickCount64 + 40000;
                while (!next.HasExited && Environment.TickCount64 < deadline)
                {
                    if (healthy.WaitOne(200)) return !next.HasExited;
                }
                if (!next.HasExited)
                {
                    if (healthy.WaitOne(0)) return true;
                    // Terminate only this hand-off's child, which did not render its first window.
                    next.Kill();
                    if (!next.WaitForExit(5000)) throw new InvalidOperationException();
                }
                return false;
            }
            UpdateSwap.Install(directory,key,ticket.OldHash,ticket.NewHash,StartCandidate,
                () => Launch(target,"--recovered",key).Dispose());
        }
        catch (Exception e) when (Safe(e)) { }
        finally
        {
            Remove(replacing);
            Remove(file+".ticket");
        }
    }

    internal static void Started(Guid key)
    {
        try
        {
            using var ack = EventWaitHandle.OpenExisting(EventName(key,"healthy"));
            ack.Set();
        }
        catch (Exception e) when (Safe(e)) { }
    }

    internal static async Task CleanupAsync(Guid key)
    {
        if (Path.GetDirectoryName(Environment.ProcessPath) is not { } directory) return;
        var candidate = CandidateName(directory,key);
        for (var i=0; i<12; i++)
        {
            await Task.Delay(5000);
            Remove(candidate);
            if (!File.Exists(candidate)) break;
        }
    }
}
