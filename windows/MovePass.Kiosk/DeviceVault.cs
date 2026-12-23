using System.IO;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.Json;
using MovePass.Terminal;

namespace MovePass.Kiosk;

internal enum EnrollmentState { Pending, Active, Erasing }

// Only the metadata is sealed with DPAPI. The non-exportable private key stays inside CNG.
internal sealed record Enrollment(DeviceIdentity Identity, bool Tpm, EnrollmentState State, WelcomeEdition? Display = null)
{
    internal string KeyName => "MVPASS-" + Identity.Device.ToString("N");
    internal CngProvider Provider => Tpm ? CngProvider.MicrosoftPlatformCryptoProvider
                                     : CngProvider.MicrosoftSoftwareKeyStorageProvider;
}

internal sealed class DeviceVault : IDisposable
{
    private static readonly string Folder = Path.Combine(Environment.GetFolderPath(
        Environment.SpecialFolder.LocalApplicationData), "efface", "MVPASS");
    private static readonly string FileName = Path.Combine(Folder, "terminal.bin");

    private Enrollment state;
    private readonly ECDsaCng signing;
    public EnrollmentState State => state.State;
    public WelcomeEdition Display => state.Display ?? WelcomeEdition.Default;

    public void ApplyDisplay(WelcomeEdition edition)
    {
        if (State == EnrollmentState.Active && edition.Revision > Display.Revision)
            SaveState(state with { Display = edition });
    }

    private DeviceVault(Enrollment metadata, CngKey key)
    {
        state = metadata;
        signing = new ECDsaCng(key);
    }

    public DeviceClient Client(HttpClient http) => new(state.Identity, signing, http);

    public static DeviceVault? Open()
    {
        if (!File.Exists(FileName)) return null;
        var raw = File.ReadAllBytes(FileName);
        if (raw.Length > 16384) throw new InvalidDataException();
        var metadata = JsonSerializer.Deserialize<Enrollment>(
            ProtectedData.Unprotect(raw, null, DataProtectionScope.CurrentUser)) ?? throw new InvalidDataException();
        using var server = metadata.Identity.Server();
        if (!Enum.IsDefined(metadata.State)) throw new InvalidDataException();
        if (metadata.State == EnrollmentState.Erasing && !CngKey.Exists(metadata.KeyName, metadata.Provider))
        {
            File.Delete(FileName);
            return null;
        }
        using var key = CngKey.Open(metadata.KeyName, metadata.Provider);
        return new DeviceVault(metadata, key);
    }

    public static DeviceVault Begin(DeviceIdentity identity)
    {
        if (File.Exists(FileName)) throw new InvalidOperationException();
        var metadata = new Enrollment(identity, true, EnrollmentState.Pending);
        CngKey key;
        try { key = Generate(metadata); }
        catch (CryptographicException)
        {
            // Many USB terminals ship without a usable TPM. This app only uses online credentials.
            metadata = metadata with { Tpm = false };
            key = Generate(metadata);
        }
        using (key)
        {
            var vault = new DeviceVault(metadata, key);
            try { vault.Save(EnrollmentState.Pending); }
            catch
            {
                vault.Dispose();
                key.Delete();
                throw;
            }
            return vault;
        }
    }

    private static CngKey Generate(Enrollment data) =>
        CngKey.Create(CngAlgorithm.ECDsaP256, data.KeyName, new CngKeyCreationParameters
        {
            ExportPolicy = CngExportPolicies.None,
            KeyUsage = CngKeyUsages.Signing,
            Provider = data.Provider
        });

    public void Save(EnrollmentState update) => SaveState(state with { State = update });

    private void SaveState(Enrollment metadata)
    {
        var bytes = ProtectedData.Protect(JsonSerializer.SerializeToUtf8Bytes(metadata), null,
            DataProtectionScope.CurrentUser);
        Directory.CreateDirectory(Folder);
        string temporary = Path.Combine(Folder, Path.GetRandomFileName());
        try
        {
            using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                stream.Write(bytes);
                stream.Flush(true);
            }
            File.Move(temporary, FileName, overwrite: true);
            state = metadata;
        }
        finally { File.Delete(temporary); }
    }

    public void Erase()
    {
        if (State == EnrollmentState.Active) throw new InvalidOperationException();
        lock (signing)
        {
            using var key = CngKey.Open(state.KeyName, state.Provider);
            key.Delete();
            Dispose();
        }
        File.Delete(FileName);
    }

    public void Dispose() => signing.Dispose();
}
