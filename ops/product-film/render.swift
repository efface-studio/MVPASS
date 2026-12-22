import AVFoundation
import MetalKit

// Offline Metal renderer. No camera or live API is used.
func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

let args = CommandLine.arguments
guard args.count > 5, let width = Int(args[1]), let height = Int(args[2]), let samples = Int(args[3]),
      width.isMultiple(of: 2), height.isMultiple(of: 2), samples > 0 else {
    fail("render width height samples name (still positions 0…1 or frame count)")
}
let base = URL(fileURLWithPath: FileManager.default.currentDirectoryPath, isDirectory: true)
let name = args[4]
guard let gpu = MTLCreateSystemDefaultDevice(), let queue = gpu.makeCommandQueue() else { fail("Metal required") }
let text = try String(contentsOf: base.appendingPathComponent("Studio.metal"), encoding: .utf8)
let program = try gpu.makeLibrary(source: text, options: nil)
guard let function = program.makeFunction(name: "studio") else { fail("missing shader") }
let kernel = try gpu.makeComputePipelineState(function: function)
let loader = MTKTextureLoader(device: gpu)
func screen(_ path: String) throws -> MTLTexture {
    try loader.newTexture(URL: base.appendingPathComponent(path + ".png"), options: [.SRGB: false, .generateMipmaps: true])
}
let ready = try screen("ready")
let done = try screen("checked-in")
let desc = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm, width: width, height: height, mipmapped: false)
desc.usage = .shaderWrite
desc.storageMode = .shared
guard let pixels = gpu.makeTexture(descriptor: desc) else { fail("output allocation") }
let region = MTLRegionMake2D(0, 0, width, height)

func render(_ t: Float) {
    guard let command = queue.makeCommandBuffer(), let encoder = command.makeComputeCommandEncoder() else { fail("Metal encoder") }
    encoder.setComputePipelineState(kernel)
    encoder.setTexture(pixels, index: 0)
    encoder.setTexture(ready, index: 1)
    encoder.setTexture(done, index: 2)
    var params = SIMD2<Float>(t, Float(samples))
    encoder.setBytes(&params, length: MemoryLayout.size(ofValue: params), index: 0)
    encoder.dispatchThreads(MTLSize(width: width,height: height,depth: 1), threadsPerThreadgroup: MTLSize(width: 8,height: 8,depth: 1))
    encoder.endEncoding()
    command.commit()
    command.waitUntilCompleted()
    if let error = command.error { fail(error.localizedDescription) }
}

func still(_ arg: String) {
    guard let t = Float(arg) else { fail("invalid time") }
    render(t)
    let row = width * 4
    let bytes = UnsafeMutableRawPointer.allocate(byteCount: row * height, alignment: 64)
    defer { bytes.deallocate() }
    pixels.getBytes(bytes, bytesPerRow: row, from: region, mipmapLevel: 0)
    guard let ctx = CGContext(data: bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: row, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.noneSkipFirst.rawValue),
        let image = ctx.makeImage(),
        let output = CGImageDestinationCreateWithURL(base.appendingPathComponent(name + arg + ".png") as CFURL, "public.png" as CFString, 1, nil) else { fail("png output") }
    CGImageDestinationAddImage(output, image, nil)
    guard CGImageDestinationFinalize(output) else { fail("write png") }
}

func video(_ count: Int) throws {
    let url = base.appendingPathComponent(name + ".mp4")
    let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
    writer.shouldOptimizeForNetworkUse = true
    let settings: [String:Any] = [
        AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: width, AVVideoHeightKey: height,
        AVVideoCompressionPropertiesKey: [
            AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
            AVVideoAverageBitRateKey: Int(Double(width * height) * 2.13),
            AVVideoAllowFrameReorderingKey: false, AVVideoExpectedSourceFrameRateKey: 30,
            AVVideoMaxKeyFrameIntervalKey: 5
        ]
    ]
    let input = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
    input.expectsMediaDataInRealTime = false
    let adapter = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
        kCVPixelBufferWidthKey as String: width,
        kCVPixelBufferHeightKey as String: height
    ])
    guard writer.canAdd(input) else { fail("video input") }
    writer.add(input)
    guard writer.startWriting() else { fail(writer.error?.localizedDescription ?? "video start") }
    writer.startSession(atSourceTime: .zero)
    guard let pool = adapter.pixelBufferPool else { fail("buffer pool") }
    for index in 0..<count {
        autoreleasepool {
            render(Float(index) / Float(count - 1))
            while !input.isReadyForMoreMediaData && writer.status == .writing { Thread.sleep(forTimeInterval: 0.002) }
            var maybe: CVPixelBuffer?
            guard CVPixelBufferPoolCreatePixelBuffer(nil, pool, &maybe) == kCVReturnSuccess, let buffer = maybe else { fail("frame allocation") }
            CVPixelBufferLockBaseAddress(buffer, [])
            pixels.getBytes(CVPixelBufferGetBaseAddress(buffer)!, bytesPerRow: CVPixelBufferGetBytesPerRow(buffer), from: region, mipmapLevel: 0)
            CVPixelBufferUnlockBaseAddress(buffer, [])
            guard adapter.append(buffer, withPresentationTime: CMTime(value: Int64(index), timescale: 30)) else { fail(writer.error?.localizedDescription ?? "write frame") }
        }
    }
    input.markAsFinished()
    let end = DispatchSemaphore(value: 0)
    writer.finishWriting { end.signal() }
    end.wait()
    if writer.status != .completed { fail(writer.error?.localizedDescription ?? "finish") }
}

do {
    if args.count == 6, let count = Int(args[5]), count > 1 {
        try video(count)
    } else {
        for arg in args.dropFirst(5) { autoreleasepool { still(arg) } }
    }
} catch { fail(error.localizedDescription) }
