using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.Json;
using System.Windows;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using MovePass.Terminal;

namespace MovePass.Kiosk;

public partial class MainWindow : Window
{
    private static readonly TimeSpan Korea = TimeSpan.FromHours(9);
    private readonly HttpClient http = DeviceClient.CreateHttp();
    private long confirmationDeadline;
    private readonly DispatcherTimer timer = new() { Interval = TimeSpan.FromSeconds(1) };
    private readonly CancellationTokenSource lifetime = new();
    private CancellationTokenSource page = new();
    private DeviceVault? vault;
    private Station? station;
    private Services? services;
    private Visit? visit;
    private bool syncing, busy, cameraError, connecting;
    private long nextSync;
    private int brandRevision;

    public MainWindow()
    {
        InitializeComponent();
        timer.Tick += Tick;
        SizeChanged += (_, _) => LayoutWelcome();
        PreviewKeyDown += (_, _) => NoteInteraction();
        PreviewTouchDown += (_, _) => NoteInteraction();
        PreviewMouseDown += (_, _) => NoteInteraction();
        PreviewMouseWheel += (_, _) => NoteInteraction();
        Loaded += OnLoaded;
        PreviewKeyDown += (_, e) =>
        {
            if (e.Key == Key.Escape && busy) { e.Handled = true; return; }
            if (e.Key == Key.Escape && HelpOverlay.IsVisible) { CloseSupport(); e.Handled = true; }
            else if (e.Key == Key.Escape && selectedField != null) { DismissPad(); e.Handled = true; }
            else if (e.Key == Key.Escape && (visit != null || services != null)) { Home(); e.Handled = true; }
            else visit?.Touch();
        };
        PreviewTouchDown += (_, _) => visit?.Touch();
        PreviewMouseDown += (_, _) => visit?.Touch();
        PreviewMouseWheel += (_, _) => visit?.Touch();
        Deactivated += (_, _) =>
        {
            if (visit != null || (services != null && (!welcoming || preferenceEnd != 0 || HelpOverlay.IsVisible))) Home();
            else if (vault == null && !connecting) Connect();
        };
        Closed += (_, _) =>
        {
            CloseSupport();
            timer.Stop();
            lifetime.Cancel();
            page.Cancel();
            page.Dispose();
            vault?.Dispose();
            http.Dispose();
            lifetime.Dispose();
        };
    }

    private void NoteInteraction()
    {
        lastInteraction = Environment.TickCount64;
        if (visit == null && preferenceEnd > lastInteraction)
            preferenceEnd = lastInteraction + 60000;
    }

    private static string TimeText(long epoch, string pattern) =>
        DateTimeOffset.FromUnixTimeSeconds(epoch).ToOffset(Korea).ToString(pattern, CultureInfo.InvariantCulture);

    private async void OnLoaded(object sender, RoutedEventArgs args)
    {
        timer.Start();
        Tick(null, EventArgs.Empty);
        try { vault = DeviceVault.Open(); }
        catch (Exception e) when (CanReport(e))
        {
            Screen("연결 정보를 읽지 못했습니다", "등록할 때 사용한 Windows 계정으로 로그인해 주세요.");
            return;
        }
        if (vault == null) { Connect(); return; }
        station = new Station(vault.Client(http));
        Screen("기기 확인 중", "잠시만 기다려 주세요.");
        await Refresh();
    }

    private long displayedMinute = -1;

    private async void Tick(object? sender, EventArgs args)
    {
        var now = DateTimeOffset.UtcNow;
        var minute = now.ToUnixTimeSeconds() / 60;
        if (displayedMinute != minute)
        {
            ClockLabel.Text = now.ToOffset(Korea).ToString("HH:mm", CultureInfo.InvariantCulture);
            displayedMinute = minute;
        }
        if (visit == null && services != null && preferenceEnd > 0 && Environment.TickCount64 >= preferenceEnd)
            Home();
        if (visit != null)
        {
            int left = visit.Remaining;
            if (confirmationDeadline != 0)
                left = Math.Min(left, (int)Math.Max(0, Math.Ceiling((confirmationDeadline - Environment.TickCount64) / 1000d)));
            if (left == 0) Home();
            else
            {
                TimerLabel.Visibility = left <= 20 ? Visibility.Visible : Visibility.Collapsed;
                TimerLabel.Text = T("{초}초 후 처음으로 돌아갑니다.").Replace("{초}", left.ToString(CultureInfo.InvariantCulture));
            }
        }
        if (station != null && !syncing && Environment.TickCount64 >= nextSync)
            await Refresh();
    }

    private async Task Refresh()
    {
        if (syncing || station == null || vault == null || connecting || committing) return;
        syncing = true;
        var starting = services == null && !busy;
        if (starting) SetBusy(true,LoadingLayout.Startup);
        var cancel = lifetime.Token;
        try
        {
            if (vault.State == EnrollmentState.Erasing) { await Wipe(cancel); return; }
            var data = await station.SyncAsync(cameraError, MemoryMb(), cancel);
            cancel.ThrowIfCancellationRequested();
            if (vault.State == EnrollmentState.Pending) vault.Save(EnrollmentState.Active);
            switch (data.Text("action"))
            {
                case "wipe":
                    vault.Save(EnrollmentState.Erasing);
                    await Wipe(cancel);
                    return;
                case "blocked":
                    Disconnect("현재 이용할 수 없습니다", "기관 담당자에게 문의해 주세요.");
                    return;
            }
            var supported = Services.Parse(data);
            if (staffStatus != "sending") SetStaffStatus(data.Optional("assistance") ?? "idle");
            if (data.TryGetProperty("brand_revision", out var revision) && revision.GetInt32() != brandRevision)
            {
                var response = await station.BrandAsync(brandRevision, cancel);
                cancel.ThrowIfCancellationRequested();
                if (response.Text("action") == "branding") UpdateBrand(response);
            }
            if (services != supported)
            {
                services = supported;
                LocationLabel.Text = services.Location;
                Home();
            }
            if (updateState != "idle" || pendingDisplay != null || !UpdateReport.IsCurrent(data, Edition.Revision))
                _ = CheckUpdatesAsync(station,cancel);
        }
        catch (OperationCanceledException) when (cancel.IsCancellationRequested) { }
        catch (HttpRequestException e) when (e.StatusCode == HttpStatusCode.Unauthorized && vault.State == EnrollmentState.Pending)
        {
            ForgetDevice();
        }
        catch (Exception e) when (CanReport(e))
        {
            if (!cancel.IsCancellationRequested)
                Disconnect("연결을 확인해 주세요", "인터넷과 기기의 날짜·시간을 확인해 주세요. 30초마다 다시 연결합니다.");
        }
        finally
        {
            if (starting && busy && !cancel.IsCancellationRequested) SetBusy(false);
            syncing = false;
            nextSync = Environment.TickCount64 + 30000;
        }
    }

    private static bool CanReport(Exception e) => e is HttpRequestException or IOException or UnauthorizedAccessException
        or InvalidDataException or CryptographicException or JsonException or FormatException or KeyNotFoundException
        or InvalidOperationException or ArgumentException or OperationCanceledException or NotSupportedException
        or ExternalException or OverflowException;

    private void Disconnect(string title, string detail)
    {
        pendingDisplay = null;
        services = null;
        ResetVisit();
        Screen(title, detail);
        if (station != null) Choice("다시 확인", () => _ = Refresh());
    }

    private async Task Wipe(CancellationToken cancel)
    {
        pendingDisplay = null;
        services = null;
        ResetVisit();
        Screen("연결 해제 중", "기기 등록 정보를 지우고 있습니다.");
        SetBusy(true,LoadingLayout.Startup);
        try { await station!.WipeAsync(cancel); }
        // Erasing is only persisted after a signed wipe instruction. A lost ACK makes retries unauthorized.
        catch (HttpRequestException e) when (e.StatusCode == HttpStatusCode.Unauthorized) { }
        cancel.ThrowIfCancellationRequested();
        ForgetDevice();
    }

    private void ForgetDevice()
    {
        try { vault!.Erase(); }
        catch (Exception e) when (CanReport(e))
        {
            station = null;
            Disconnect("단말 연결을 해제하지 못했습니다", "기관 담당자에게 문의해 주세요.");
            return;
        }
        vault = null;
        station = null;
        pendingDisplay = null;
        appRevision = 0;
        updateState = "idle";
        services = null;
        LocationLabel.Text = "";
        brandRevision = 0;
        Logo.Source = null;
        Logo.Visibility = Visibility.Collapsed;
        Wordmark.Visibility = Visibility.Visible;
        Resources.Remove("Accent");
        Resources.Remove("OnAccent");
        Connect();
    }

    private void UpdateBrand(JsonElement data)
    {
        string color = data.Optional("accent") ?? "#1747D8";
        if (color.Length != 7 || color[0] != '#' || !color.Skip(1).All(Uri.IsHexDigit))
            throw new InvalidDataException();
        var accent = (Color)ColorConverter.ConvertFromString(color);
        double luminance = 0.2126 * accent.ScR + 0.7152 * accent.ScG + 0.0722 * accent.ScB;
        BitmapSource? logo = null;
        if (data.Optional("logo") is string raw)
        {
            var bytes = Convert.FromBase64String(raw);
            if (bytes.Length > 49152) throw new InvalidDataException();
            using var stream = new MemoryStream(bytes);
            var decoder = new PngBitmapDecoder(stream, BitmapCreateOptions.IgnoreColorProfile, BitmapCacheOption.OnLoad);
            logo = decoder.Frames.Single();
            if (logo.PixelWidth > 720 || logo.PixelHeight > 240) throw new InvalidDataException();
        }
        Resources["Accent"] = new SolidColorBrush(accent);
        Resources["OnAccent"] = luminance > 0.179 ? Brushes.Black : Brushes.White;
        Logo.Source = logo;
        Logo.Visibility = logo != null ? Visibility.Visible : Visibility.Collapsed;
        Wordmark.Visibility = logo == null ? Visibility.Visible : Visibility.Collapsed;
        brandRevision = data.GetProperty("revision").GetInt32();
    }

    private void Connect()
    {
        ResetVisit();
        Screen("키오스크를 연결해 주세요", "기관 관리자가 이 키오스크에 발급한 아이디와 비밀번호로 로그인하세요.");
        Choice("키오스크 로그인", () => Login(false, kiosk: true), primary: true);
        Choice("일회용 연결 정보로 연결", ConnectByCode);
    }

    private void ConnectByCode()
    {
        visit = new Visit(TimeProvider.System);
        Screen("키오스크 연결", "기관 관리자 화면의 키오스크에서 Windows 단말을 추가한 뒤 일회용 연결 정보를 붙여 넣으세요.");
        Line("단말 연결 정보", 22, true);
        var invite = Input("단말 연결 정보",kind:"invite");
        Choice("연결 정보 붙여넣기", () =>
        {
            DismissPad();
            try
            {
                if (Clipboard.ContainsText() && Clipboard.GetText() is { Length: > 0 and <= 8192 } value)
                    invite.Text = value;
            }
            catch (ExternalException) { ShowError("클립보드에 접근할 수 없습니다."); }
        });
        Choice("연결하기", async () =>
        {
            if (connecting) return;
            DismissPad();
            var text = invite.Text;
            invite.Text = "";
            await LinkDevice(_ =>
            {
                var parsed = DeviceIdentity.ParseInvite(text);
                try { if (Clipboard.ContainsText() && Clipboard.GetText() == text) Clipboard.Clear(); }
                catch (ExternalException) { /* A locked clipboard does not prevent enrollment. */ }
                return Task.FromResult(parsed);
            }, false);
        }, primary: true);
        Choice("이전",Connect);
    }

    private async Task LinkDevice(Func<CancellationToken, Task<(DeviceIdentity Identity, string Code)>> fetch,
        bool byAccount)
    {
        if (connecting || vault != null) return;
        connecting = true;
        ResetVisit();
        Screen("연결 확인 중");
        SetBusy(true,LoadingLayout.Startup);
        var cancel = lifetime.Token;
        string message = byAccount ? "네트워크 연결과 기기 설정을 확인해 주세요." : "연결 정보와 기기 설정을 확인해 주세요.";
        try
        {
            var (identity, code) = await fetch(cancel);
            cancel.ThrowIfCancellationRequested();
            var device = DeviceVault.Begin(identity);
            vault = device;
            await device.Client(http).PairAsync(code, cancel);
            cancel.ThrowIfCancellationRequested();
            device.Save(EnrollmentState.Active);
        }
        catch (Exception e) when (CanReport(e))
        {
            if (byAccount && e is HttpRequestException httpError)
                message = httpError.StatusCode switch
                {
                    HttpStatusCode.Unauthorized or HttpStatusCode.UnprocessableEntity => "키오스크 아이디와 비밀번호를 확인해 주세요.",
                    HttpStatusCode.Forbidden => "관리자에게 키오스크 사용 권한을 확인해 주세요.",
                    HttpStatusCode.Conflict => "연결되었거나 중지된 계정입니다. 새 기기는 관리자 페이지에서 교체해 주세요.",
                    HttpStatusCode.PreconditionFailed => "관리자 페이지에서 이 계정의 운영체제가 Windows인지 확인해 주세요.",
                    HttpStatusCode.TooManyRequests => "로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요.",
                    _ => message
                };
        }
        finally
        {
            connecting = false;
            if (!cancel.IsCancellationRequested) SetBusy(false);
        }
        if (cancel.IsCancellationRequested) return;
        if (vault == null) { Connect(); ShowError(message); return; }
        // If the pair reply was lost, the pending key can still finish a signed sync.
        station = new Station(vault.Client(http));
        Screen("연결 확인 중", "등록한 단말과 기관 정보를 확인합니다.");
        await Refresh();
        if (vault == null) ShowError("연결을 확인할 수 없습니다. 관리자 페이지에서 기기 상태를 확인해 주세요.");
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MemoryInfo
    {
        public uint Size, Load;
        public ulong Total, Available, TotalPage, FreePage, TotalVirtual, FreeVirtual, Extended;
    }

    [DllImport("kernel32.dll")]
    private static extern bool GlobalMemoryStatusEx(ref MemoryInfo info);
    private static int MemoryMb()
    {
        var info = new MemoryInfo { Size = (uint)Marshal.SizeOf<MemoryInfo>() };
        return GlobalMemoryStatusEx(ref info) ? (int)(info.Available / 1048576) : 0;
    }
}
