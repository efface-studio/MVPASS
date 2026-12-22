using System.Windows;

namespace MovePass.Kiosk;

public partial class App : Application
{
    private Mutex? exclusive;
    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        exclusive = new Mutex(false, @"Local\efface.MVPASS.Kiosk", out bool first);
        if (!first) { Shutdown(); return; }
        new MainWindow().Show();
    }

    protected override void OnExit(ExitEventArgs e)
    {
        exclusive?.Dispose();
        base.OnExit(e);
    }
}
