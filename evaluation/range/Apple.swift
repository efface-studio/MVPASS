import AVFoundation
import Foundation
import Vision

#if !MVPASS_RANGE_BENCH
@main
#endif
struct AppleReference {
    #if !MVPASS_RANGE_BENCH
    static func main() throws {
        let compare = CommandLine.arguments.last == "detail"
        guard CommandLine.arguments.count == 3 || (CommandLine.arguments.count == 4 && (compare || CommandLine.arguments.last == "range")) else { throw Retry("arguments") }
        let seed = try Data(contentsOf:URL(fileURLWithPath:CommandLine.arguments[1]))
        try measure(seed:seed,trials:Int(CommandLine.arguments[2]) ?? 0,compare:compare) { print($0) }
    }
    #endif

    static func measure(seed: Data, trials: Int, compare: Bool = false, emit: (String) throws -> Void) throws {
        let model = try Embedder()
        let quality = TrialAlignment()
        guard (1...180).contains(trials) else { throw Retry("count") }
        let header = "width,height,px,sample,count,reason,ms"
        try emit(compare ? header + ",scene,path,detail" : header)
        let cases = [(1080,1920,[50,55,60,75,92,132,200]),(720,1280,[33,37,40,55,92])]
        for (w,h,targets) in cases {
            var samples = targets.map { ($0,STANDARD,"standard") }
            if compare && w == 1080 {
                samples += [(100,STANDARD,"standard"),(160,STANDARD,"standard"),
                            (92,DIM,"dim"),(92,GLARE,"glare"),(92,WALK,"walk"),
                            (132,TWO,"two"),(132,EMPTY,"empty"),(132,BLUR,"blur"),
                            (132,DARK,"dark"),(132,OCCLUDED,"occluded"),(132,CLIPPED,"clipped")]
            }
            var target: CVPixelBuffer?
            let options = [kCVPixelBufferIOSurfacePropertiesKey:[:] as CFDictionary,
                           kCVPixelBufferMetalCompatibilityKey:true] as CFDictionary
            guard CVPixelBufferCreate(nil,w,h,kCVPixelFormatType_32BGRA,options,&target) == kCVReturnSuccess,
                  let image = target else { throw Retry("buffer") }
            for n in -2..<trials {
                for (px,scene,name) in samples {
                    try autoreleasepool {
                        guard CVPixelBufferLockBaseAddress(image,[]) == kCVReturnSuccess,
                              let pixels = CVPixelBufferGetBaseAddress(image) else { throw Retry("buffer") }
                        let ok = seed.withUnsafeBytes { input in
                            renderRange(input.bindMemory(to:UInt8.self).baseAddress,input.count,
                                        pixels.assumingMemoryBound(to:UInt8.self),CVPixelBufferGetDataSize(image),
                                        Int32(w),Int32(h),Int32(CVPixelBufferGetBytesPerRow(image)),Int32(px),
                                        Int32(abs(n)),scene)
                        }
                        CVPixelBufferUnlockBaseAddress(image,[])
                        guard ok == 1 else { throw Retry("fixture") }
                        // Alternate the first path to distribute cache warm-up.
                        // Both passes use the exact same immutable pixel buffer.
                        let modes = compare ? [n%2 == 0,n%2 != 0] : [true]
                        for enabled in modes {
                            let start = ProcessInfo.processInfo.systemUptime
                            var count = 0, reason = "absent", stage = DetailOutcome.primary
                            func measure(_ faces: [Face], _ rgb: RgbFrame) throws {
                                count = faces.count
                                if count > 1 { reason = "multiple" }
                                guard count == 1, var face = faces.first else { return }
                                do {
                                    if let issue = quality.distance(face,width:w) { throw Retry(issue) }
                                    _ = try TrialPose(face)
                                    if !face.yaw.isFinite { face.yaw = 0 }
                                    let tensor = try rgb.align(face,quality,border:.sfaceContext)
                                    #if os(macOS)
                                    if !enabled { _ = try TrialQuality.inspect(tensor) } // Pre-directional quality control
                                    else { _ = try TrialQuality.score(tensor) }
                                    #else
                                    _ = try TrialQuality.score(tensor)
                                    #endif
                                    _ = try model.extract(tensor)
                                    reason = "usable"
                                } catch let error as Retry {
                                    if error.reason == "model" { throw error }
                                    reason = error.reason
                                }
                            }
                            if enabled {
                                try withTrialFrame(image,enrollment:false,detail:{ stage = $0 },measure)
                            } else {
                                try withVisionFrame(image,retryMirrored:true,
                                                    retryGeometry:quality.retryGeometry,measure)
                            }
                            let ms = (ProcessInfo.processInfo.systemUptime - start) * 1000
                            let path = enabled ? "detail" : "base"
                            let result = "\(w),\(h),\(px),\(n),\(count),\(reason),\(ms)"
                            if n >= 0 { try emit(compare ? result + ",\(name),\(path),\(stage)" : result) }
                        }
                    }
                }
            }
        }
    }
}
