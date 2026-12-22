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
        var source = capture.FrameSources.Values
            .Where(x => x.Info.SourceKind == MediaFrameSourceKind.Color &&
                x.Info.MediaStreamType is MediaStreamType.VideoPreview or MediaStreamType.VideoRecord)
            .OrderByDescending(x => x.Info.MediaStreamType == MediaStreamType.VideoPreview)
            .FirstOrDefault() ?? throw new InvalidOperationException();
        cancel.ThrowIfCancellationRequested();
        var size = source.CurrentFormat?.VideoFormat;
        if (size is { Width: > 0, Height: > 0 } && Math.Max(size.Width, size.Height) > 1280)
        {
            var ratio = 1280.0 / Math.Max(size.Width, size.Height);
            var target = new BitmapSize { Width = (uint)(size.Width * ratio) & ~1u, Height = (uint)(size.Height * ratio) & ~1u };
            frames = await capture.CreateFrameReaderAsync(source, MediaEncodingSubtypes.Bgra8, target).AsTask(cancel);
        }
        else frames = await capture.CreateFrameReaderAsync(source, MediaEncodingSubtypes.Bgra8).AsTask(cancel);
        frames.AcquisitionMode = MediaFrameReaderAcquisitionMode.Realtime;
        if (await frames.StartAsync().AsTask(cancel) != MediaFrameReaderStartStatus.Success)
            throw new InvalidOperationException();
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
                string? code = await Task.Run(() => reader.Decode(data, width, height), cancel);
                cancel.ThrowIfCancellationRequested();
                if (code != null) { accept(code); return; }
            }
            finally { CryptographicOperations.ZeroMemory(data); }
        }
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
