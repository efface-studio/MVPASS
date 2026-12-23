import AVFoundation
import SwiftUI
import Vision
#if targetEnvironment(simulator)
import CoreML
extension VNRequest {
    func selectSimulatorCPU() {
        if #available(iOS 17, *) {
            guard let devices = try? supportedComputeStageDevices else { return }
            for (stage, available) in devices {
                for device in available {
                    if case .cpu = device { setComputeDevice(device,for:stage); break }
                }
            }
        } else { usesCPUOnly = true }
    }
}
#endif

#if BEFORE
func withTrialFrame(_ image: CVPixelBuffer, enrollment: Bool,
                    _ body: ([Face],RgbFrame) throws -> Void) throws {
    try withVisionFrame(image,retryMirrored:true,body)
}
let variant = "before"
#else
let variant = "after"
#endif

// The development benchmark is a separate executable. It has no client,
// device keys, member data, camera permission or attendance API.
#if os(iOS)
@main
struct BenchApp: App {
    var body: some Scene { WindowGroup { BenchView() } }
}

struct BenchView: View {
    @State private var state = "준비 중"
    @State private var started = false
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("MovePass").font(.headline).foregroundStyle(.secondary)
            Text("기기 성능 측정").font(.largeTitle.bold())
            Text("안내 페이지에 쓰인 예시 이미지로 얼굴 검출과 비교 시간을 측정합니다. 카메라는 켜지지 않습니다.")
            Text(state).font(.title3.weight(.semibold)).foregroundStyle(.blue)
        }
        .padding(28)
        .task {
            guard !started else { return }
            started = true
            UIApplication.shared.isIdleTimerDisabled = true
            defer { UIApplication.shared.isIdleTimerDisabled = false }
            state = "측정 중입니다"
            state = await Task.detached(priority:.userInitiated) {
                do {
                    let result = try measure()
                    let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(variant).json")
                    try JSONSerialization.data(withJSONObject:result,options:[.sortedKeys])
                        .write(to:url,options:[.atomic,.completeFileProtection])
                    return "측정을 마쳤습니다"
                } catch {
                    let code = (error as? Retry)?.reason ?? "\((error as NSError).domain) \((error as NSError).code)"
                    return "측정 실패 · \(code)"
                }
            }.value
        }
    }
}

#else
@main
struct BenchCLI {
    static func main() throws {
        #if MVPASS_SEQUENCE_BENCH
        let result = try measureSequences()
        #else
        let result = try measure()
        #endif
        let data = try JSONSerialization.data(withJSONObject:result,options:[.sortedKeys])
        FileHandle.standardOutput.write(data)
    }
}
#endif

func tick() -> Double { ProcessInfo.processInfo.systemUptime * 1000 }

private func sensorFormats() -> [[Double]] {
    #if os(iOS)
    guard let camera = AVCaptureDevice.default(.builtInTrueDepthCamera,for:.video,position:.front)
    else { return [] }
    var result: [[Double]] = []
    for color in camera.formats {
        let video = CMVideoFormatDescriptionGetDimensions(color.formatDescription)
        for map in color.supportedDepthDataFormats {
            let depth = CMVideoFormatDescriptionGetDimensions(map.formatDescription)
            let entry = [Double(video.width),Double(video.height),Double(depth.width),Double(depth.height),
                         Double(color.videoFieldOfView)]
            if !result.contains(entry) { result.append(entry) }
        }
    }
    return result
    #else
    return []
    #endif
}

func image(_ photo: CGImage, _ face: Face, _ size: Int, _ index: Int, mirrored: Bool,
           shift: Double = 0) throws -> CVPixelBuffer {
    let w = 1440, h = 1920
    var target: CVPixelBuffer?
    let attrs = [kCVPixelBufferIOSurfacePropertiesKey: [:] as CFDictionary,
                 kCVPixelBufferMetalCompatibilityKey: true] as CFDictionary
    guard CVPixelBufferCreate(nil,w,h,kCVPixelFormatType_32BGRA,attrs,&target) == kCVReturnSuccess,
          let dest = target, CVPixelBufferLockBaseAddress(dest,[]) == kCVReturnSuccess else { throw Retry("pixel") }
    defer { CVPixelBufferUnlockBaseAddress(dest,[]) }
    guard let g = CGContext(data:CVPixelBufferGetBaseAddress(dest),width:w,height:h,bitsPerComponent:8,
                            bytesPerRow:CVPixelBufferGetBytesPerRow(dest),space:CGColorSpaceCreateDeviceRGB(),
                            bitmapInfo:CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
    else { throw Retry("context") }
    let s = Double(size)/face.width
    g.setFillColor(gray:0.8,alpha:1)
    g.fill(CGRect(x:0,y:0,width:w,height:h))
    if mirrored {
        g.translateBy(x:CGFloat(w),y:0)
        g.scaleBy(x:-1,y:1)
    }
    g.interpolationQuality = .high
    g.draw(photo,in:CGRect(x:Double(w)/2-face.center.x*s + Double((index%5-2)*11) + shift,
                           y:Double(h)/2-(Double(photo.height)-face.center.y)*s + Double((index%7-3)*9),
                           width:Double(photo.width)*s,height:Double(photo.height)*s))
    return dest
}

func fixture() throws -> (CGImage, Face) {
    guard let url = Bundle.main.url(forResource:"check-in",withExtension:"webp"),
          let source = CGImageSourceCreateWithURL(url as CFURL,nil),
          let photo = CGImageSourceCreateImageAtIndex(source,0,nil) else { throw Retry("fixture") }
    let request = VNDetectFaceLandmarksRequest()
    #if targetEnvironment(simulator)
    request.selectSimulatorCPU()
    #endif
    try VNImageRequestHandler(cgImage:photo,orientation:.up).perform([request])
    guard let results = request.results, results.count == 1 else { throw Retry("landmarks") }
    return (photo, results[0].measurements(width:photo.width,height:photo.height))
}

private func measure() throws -> [String:Any] {
    let (photo,face) = try fixture()
    let start = tick()
    let engine = try Embedder()
    let load = tick()-start
    let thermal = ProcessInfo.processInfo.thermalState.rawValue
    let formats = sensorFormats()
    var rows: [[String:Any]] = []
    // Use the same workload across versions. The gallery is engineered for
    // timing only and must never be used to estimate error rates.
    let basis = try (0..<32).map { index in
        try Vector((0..<dim).map { $0 == index ? Float(1) : Float(0) })
    }
    #if BEFORE
    let templates = 3
    #else
    let templates = 5
    #endif
    let gallery = basis.map { Array(repeating:$0,count:templates) }
    let probes = Array(repeating:basis.last!,count:3)
    var searches: [Double] = []
    for pass in 0..<40 {
        let begin = tick()
        for _ in 0..<20 {
            guard LocalMatch.identify(probes,gallery:gallery).index == 31 else { throw Retry("search") }
        }
        if pass >= 5 { searches.append((tick()-begin)/20) }
    }
    var forward: [Double] = []
    let texture: [Float] = (0..<pixelCount).map { Float(($0*7)%251)/125-1 }
    for i in 0..<105 {
        let begin = tick()
        _ = try engine.extract(texture)
        if i >= 5 { forward.append(tick()-begin) }
    }
    for position in -4..<60 {
        let i = position >> 1
        let mirrored = !position.isMultiple(of:2)
        for width in [260,160,132,108,92,75,55] {
            try autoreleasepool {
                let frame = try image(photo,face,width,i,mirrored:mirrored)
                var row: [String:Any] = ["px":width,"n":i,"mirror":mirrored]
                let begin = tick()
                try withTrialFrame(frame,enrollment:false) { faces, rgb in
                    row["detect"] = tick()-begin
                    row["faces"] = faces.count
                    guard faces.count == 1, var observation = faces.first else { return }
                    row["marks"] = observation.marks.count
                    row["yawAvailable"] = observation.yaw.isFinite
                    if let offset = observation.noseOffset {
                        row["direction"] = offset < -0.08 ? "right" : offset > 0.08 ? "left" : "center"
                    }
                    do {
                        if let reason = TrialAlignment().distance(observation,width:rgb.width) {
                            throw Retry(reason)
                        }
                        #if AFTER
                        row["stage"] = "pose"
                        _ = try TrialPose(observation)
                        #endif
                        if !observation.yaw.isFinite { observation.yaw = 0 }
                        row["stage"] = "align"
                        let pixels = try rgb.align(observation,TrialAlignment(),border:.sfaceContext)
                        #if AFTER
                        row["stage"] = "quality"
                        _ = try TrialQuality.score(pixels)
                        #endif
                        let stamp = tick()
                        _ = try engine.extract(pixels)
                        row["embed"] = tick()-stamp
                        row["stage"] = "usable"
                    } catch let error as Retry {
                        if error.reason == "model" { throw error }
                        row["reason"] = error.reason
                    }
                }
                row["total"] = tick()-begin
                if i >= 0 { rows.append(row) }
            }
        }
    }
    return ["variant":variant,"sensor":formats,"load":load,"rows":rows,"embed":forward,
            "search":searches,"thermal":[thermal,ProcessInfo.processInfo.thermalState.rawValue]]
}
