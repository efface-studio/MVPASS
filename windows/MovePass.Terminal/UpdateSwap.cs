using System.ComponentModel;
using System.Security.Cryptography;

namespace MovePass.Terminal;

// The parent has stopped. Only an adjacent, verified image may be started or restored.
public static class UpdateSwap
{
    private static bool Expected(string file, string hash)
    {
        if (!File.Exists(file) || File.GetAttributes(file).HasFlag(FileAttributes.ReparsePoint)) return false;
        using var input = File.OpenRead(file);
        return Convert.ToHexStringLower(SHA256.HashData(input)) == hash;
    }

    private static bool Recoverable(Exception e) => e is IOException or UnauthorizedAccessException or
        CryptographicException or Win32Exception or InvalidOperationException or InvalidDataException or
        NotSupportedException or ArgumentException;

    public static bool Install(string directory, Guid id, string previousHash, string candidateHash,
        Func<bool> startCandidate, Action restartPrevious)
    {
        string target = Path.Combine(directory, "MVPASS.exe");
        string transfer = Path.Combine(directory, $"MVPASS.update-{id:N}.exe");
        string staged = transfer + ".new";
        string backup = transfer + ".previous";
        bool replaced = false;
        try
        {
            if (!Expected(target, previousHash)) return false;
            if (!File.Exists(backup) && Expected(staged, candidateHash))
            {
                File.Replace(staged, target, backup);
                replaced = true;
                if (Expected(target, candidateHash) && startCandidate())
                {
                    try { File.Delete(backup); }
                    catch (Exception e) when (Recoverable(e)) { /* Never roll back a healthy process. */ }
                    return true;
                }
            }
        }
        catch (Exception e) when (Recoverable(e)) { /* Continue with the original file if intact. */ }

        if (replaced && Expected(backup, previousHash))
            File.Replace(backup, target, null);
        if (Expected(target, previousHash)) restartPrevious();
        return false;
    }
}
