using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Security.Cryptography;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using MovePass.Terminal;
using Windows.Devices.Enumeration;
using Windows.Graphics.Imaging;
using Windows.Media.Capture;
using Windows.Media.Capture.Frames;
using Windows.Media.MediaProperties;

namespace MovePass.Kiosk;

// Only active while a visitor explicitly chooses QR. No audio, file recording or image upload.
internal sealed class Camera : IAsyncDisposable
{
    private readonly MediaCapture capture = new();
    private MediaFrameReader? frames;
    private readonly MemberReader reader = new();
    private WriteableBitmap? preview;
    private bool stopped;

    public async Task ScanAsync(Action<BitmapSource> draw, Action<string> accept, CancellationToken cancel)
    {
        var devices = await DeviceInformation.FindAllAsync(DeviceClass.VideoCapture).AsTask(cancel);
        var device = devices.OrderByDescending(d => d.EnclosureLocation?.Panel == Panel.Front).FirstOrDefault()
            ?? throw new InvalidOperationException();
        await capture.InitializeAsync(new MediaCaptureInitializationSettings
        {
            VideoDeviceId = device.Id,
            StreamingCaptureMode = StreamingCaptureMode.Video,
            MemoryPreference = MediaCaptureMemoryPreference.Cpu,
            SharingMode = MediaCaptureSharingMode.SharedReadOnly
        }).AsTask(cancel);
        frames = await StartReaderAsync(cancel);
        var confirmation = new QrConfirmation();
        byte[] data = [];
        long last = Environment.TickCount64;
        while (!cancel.IsCancellationRequested)
        {
            await Task.Delay(110, cancel);
            // Do not queue stale camera frames when a low-power terminal is busy.
            using var frame = frames.TryAcquireLatestFrame();
            using var bitmap = frame?.VideoMediaFrame?.SoftwareBitmap;
            if (bitmap == null)
            {
                if (Environment.TickCount64 - last > 5000) throw new InvalidOperationException();
                continue;
            }
            last = Environment.TickCount64;
            int width = bitmap.PixelWidth, height = bitmap.PixelHeight;
            if (width is < 1 or > 4096 || height is < 1 or > 4096 ||
                bitmap.BitmapPixelFormat != BitmapPixelFormat.Bgra8) throw new InvalidOperationException();
            if (data.Length != width * height * 4) data = new byte[width * height * 4];
            try
            {
                bitmap.CopyToBuffer(data.AsBuffer());
                if (preview?.PixelWidth != width || preview.PixelHeight != height)
                    preview = new WriteableBitmap(width, height, 96, 96, PixelFormats.Bgr32, null);
                preview.WritePixels(new Int32Rect(0, 0, width, height), data, width * 4, 0);
                draw(preview);
                string? candidate = await Task.Run(() => reader.Decode(data, width, height), cancel);
                string? code = confirmation.Confirm(candidate, last);
                cancel.ThrowIfCancellationRequested();
                if (code != null) { accept(code); return; }
            }
            finally { CryptographicOperations.ZeroMemory(data); }
        }
    }

    private async Task<MediaFrameReader> StartReaderAsync(CancellationToken cancel)
    {
        var sources = capture.FrameSources.Values
            .Where(x => x.Info.SourceKind == MediaFrameSourceKind.Color &&
                x.Info.MediaStreamType is MediaStreamType.VideoPreview or MediaStreamType.VideoRecord)
            // Keep shared camera mode. Prefer a real HD color feed to an upscaled preview.
            .OrderByDescending(x => x.CurrentFormat?.VideoFormat is { } size
                ? Math.Min(1920u, Math.Max(size.Width, size.Height)) * Math.Min(1080u, Math.Min(size.Width, size.Height))
                : 0u)
            .ThenByDescending(x => x.Info.MediaStreamType == MediaStreamType.VideoPreview);
        foreach (var source in sources)
        {
            var format = source.CurrentFormat?.VideoFormat;
            uint longest = format == null ? 0 : Math.Max(format.Width, format.Height);
            // A shared driver may advertise an HD record stream but only allow
            // preview, or refuse full-size BGRA. Try the old limit before giving up.
            foreach (uint limit in new uint[] { 1920, 1280 })
            {
                if (limit == 1280 && longest <= limit) continue;
                cancel.ThrowIfCancellationRequested();
                MediaFrameReader? candidate = null;
                try
                {
                    if (format is { Width: > 0, Height: > 0 } && longest > limit)
                    {
                        double ratio = (double)limit / longest;
                        var target = new BitmapSize
                        {
                            Width = (uint)(format.Width * ratio) & ~1u,
                            Height = (uint)(format.Height * ratio) & ~1u
                        };
                        candidate = await capture.CreateFrameReaderAsync(source, MediaEncodingSubtypes.Bgra8, target).AsTask(cancel);
                    }
                    else candidate = await capture.CreateFrameReaderAsync(source, MediaEncodingSubtypes.Bgra8).AsTask(cancel);
                    candidate.AcquisitionMode = MediaFrameReaderAcquisitionMode.Realtime;
                    if (await candidate.StartAsync().AsTask(cancel) != MediaFrameReaderStartStatus.Success) continue;
                    var active = candidate;
                    candidate = null;
                    return active;
                }
                catch (Exception e) when (e is COMException or ArgumentException or InvalidOperationException or NotSupportedException)
                {
                    cancel.ThrowIfCancellationRequested();
                }
                finally { candidate?.Dispose(); }
            }
        }
        throw new InvalidOperationException();
    }

    public async ValueTask DisposeAsync()
    {
        if (stopped) return;
        stopped = true;
        try
        {
            if (frames != null)
            {
                try { await frames.StopAsync(); }
                finally { frames.Dispose(); }
            }
        }
        finally
        {
            preview = null;
            capture.Dispose();
        }
    }
}
