using System.ComponentModel;
using System.Windows;
using MovePass.Terminal;

namespace MovePass.Kiosk;

public partial class MainWindow
{
    private bool checking, committing;
    private long appRevision, retryAfter, lastInteraction = Environment.TickCount64;
    private string updateState = "idle";
    private WelcomeEdition? pendingDisplay;
    private bool Idle => services != null && welcoming && visit == null && !HelpOverlay.IsVisible &&
        preferenceEnd == 0 && staffStatus != "sending" && !busy;
    private bool CanRestart => !committing && IsActive && Idle && Environment.TickCount64-lastInteraction > 20000;

    internal void BackOffUpdate()
    {
        retryAfter = Environment.TickCount64 + 30*60000;
        updateState = "failed";
    }

    private void ApplyDisplay()
    {
        if (pendingDisplay == null || services == null || vault == null) return;
        try
        {
            vault.ApplyDisplay(pendingDisplay);
            pendingDisplay = null;
        }
        catch (Exception e) when (CanReport(e)) { /* Keep the previous sealed edition and retry. */ }
    }

    private async Task CheckUpdatesAsync(Station expected, CancellationToken cancel)
    {
        if (checking || committing || vault == null || services == null) return;
        checking = true;
        try
        {
            bool Current() => !cancel.IsCancellationRequested && station == expected && services != null &&
                vault?.State == EnrollmentState.Active;
            var plan = await expected.CheckUpdatesAsync(Edition.Revision,appRevision,updateState,cancel);
            if (!Current()) return;
            pendingDisplay = plan.Display;
            if (pendingDisplay != null && Idle) Home();
            if (plan.App is not { } release) { updateState = "idle"; return; }
            if (release.Revision > appRevision && appRevision != 0) retryAfter = 0;
            appRevision = release.Revision;
            if (Environment.TickCount64 < retryAfter) return;
            updateState = "waiting";
            if (!CanRestart) return;
            updateState = "downloading";
            using var installer = new UpdateInstaller();
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancel);
            timeout.CancelAfter(TimeSpan.FromMinutes(6));
            await Task.Run(() => installer.PrepareAsync(http,release,timeout.Token),timeout.Token);
            if (!Current() || !CanRestart) { updateState = "waiting"; return; }
            // An operator can still stop the rollout while we are downloading.
            var latest = await expected.CheckUpdatesAsync(Edition.Revision,appRevision,"installing",cancel);
            if (!Current() || !CanRestart || !release.Same(latest.App)) { updateState = "waiting"; return; }
            committing = true;
            updateState = "installing";
            SetBusy(true,LoadingLayout.Startup);
            if (!await installer.LaunchAsync(cancel)) throw new InvalidOperationException();
            Application.Current.Shutdown();
        }
        catch (Exception e) when (CanReport(e) || e is Win32Exception)
        {
            if (station != expected || cancel.IsCancellationRequested) return;
            if (committing) { committing = false; SetBusy(false); }
            if (updateState is "downloading" or "installing")
            {
                updateState = "failed";
                retryAfter = Environment.TickCount64 + 5*60000;
            }
        }
        finally { checking = false; }
    }
}
