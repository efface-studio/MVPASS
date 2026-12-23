import AVFoundation
import Foundation
import Vision

@main
struct AppleReference {
    static func main() throws {
        let seed = try Data(contentsOf:URL(fileURLWithPath:CommandLine.arguments[1]))
        let model = try Embedder()
        let quality = TrialAlignment()
        let trials = Int(CommandLine.arguments[2]) ?? 0
        guard (1...180).contains(trials) else { throw Retry("count") }
        print("width,height,px,sample,count,reason,ms")
        for (w,h,targets) in [(1080,1920,[50,55,60,75,92,132,200]),(720,1280,[33,37,40,55,92])] {
            var target: CVPixelBuffer?
            let options = [kCVPixelBufferIOSurfacePropertiesKey:[:] as CFDictionary,
                           kCVPixelBufferMetalCompatibilityKey:true] as CFDictionary
            guard CVPixelBufferCreate(nil,w,h,kCVPixelFormatType_32BGRA,options,&target) == kCVReturnSuccess,
                  let image = target else { throw Retry("buffer") }
            for n in -2..<trials {
                for px in targets {
                    try autoreleasepool {
                        guard CVPixelBufferLockBaseAddress(image,[]) == kCVReturnSuccess,
                              let pixels = CVPixelBufferGetBaseAddress(image) else { throw Retry("buffer") }
                        let ok = seed.withUnsafeBytes { input in
                            renderRange(input.bindMemory(to:UInt8.self).baseAddress,input.count,
                                        pixels.assumingMemoryBound(to:UInt8.self),CVPixelBufferGetDataSize(image),
                                        Int32(w),Int32(h),Int32(CVPixelBufferGetBytesPerRow(image)),Int32(px),
                                        Int32(abs(n)),STANDARD)
                        }
                        CVPixelBufferUnlockBaseAddress(image,[])
                        guard ok == 1 else { throw Retry("fixture") }
                        let start = ProcessInfo.processInfo.systemUptime
                        var count = 0, reason = "absent"
                        try withTrialFrame(image,enrollment:false) { faces, rgb in
                            count = faces.count
                            if count > 1 { reason = "multiple" }
                            guard count == 1, var face = faces.first else { return }
                            do {
                                if let issue = quality.distance(face,width:w) { throw Retry(issue) }
                                _ = try TrialPose(face)
                                if !face.yaw.isFinite { face.yaw = 0 }
                                let tensor = try rgb.align(face,quality,border:.sfaceContext)
                                _ = try TrialQuality.score(tensor)
                                _ = try model.extract(tensor)
                                reason = "usable"
                            } catch let error as Retry {
                                if error.reason == "model" { throw error }
                                reason = error.reason
                            }
                        }
                        let ms = (ProcessInfo.processInfo.systemUptime - start) * 1000
                        if n >= 0 { print("\(w),\(h),\(px),\(n),\(count),\(reason),\(ms)") }
                    }
                }
            }
        }
    }
}
