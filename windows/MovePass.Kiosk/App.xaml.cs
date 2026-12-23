using System.Windows;

namespace MovePass.Kiosk;

public partial class App : Application
{
    private Mutex? exclusive;
    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        if (e.Args is ["--apply-update",var nonce])
        {
            if (Guid.TryParseExact(nonce,"N",out var id)) UpdateInstaller.Apply(id);
            Shutdown();
            return;
        }
        exclusive = new Mutex(false, @"Local\efface.MVPASS.Kiosk", out bool first);
        if (!first) { Shutdown(); return; }
        var window = new MainWindow();
        if (e.Args.Length==2 && e.Args[0] is "--updated" or "--recovered" &&
            Guid.TryParseExact(e.Args[1],"N",out var key))
        {
            if (e.Args[0]=="--updated") window.ContentRendered += (_,_) => UpdateInstaller.Started(key);
            else window.BackOffUpdate();
            _ = UpdateInstaller.CleanupAsync(key);
        }
        window.Show();
    }

    protected override void OnExit(ExitEventArgs e)
    {
        exclusive?.Dispose();
        base.OnExit(e);
    }
}
