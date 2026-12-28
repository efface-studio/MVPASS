import AVFoundation
import CoreImage
import Foundation
import Vision

/// Controlled preprocessing comparison. Official MediaPipe portrait and the
/// same promotional clip in every run. No raw frames or templates are written.
@main
struct LandmarkReplay {
    static func buffer(_ width: Int,_ height: Int) throws -> CVPixelBuffer {
        var output: CVPixelBuffer?
        guard CVPixelBufferCreate(nil,width,height,kCVPixelFormatType_32BGRA,nil,&output) == kCVReturnSuccess,
              let output else { throw Retry("buffer") }
        return output
    }

    struct Summary: Encodable {
        let mode, input: String
        var n = 0, detected = 0, features = 0, front = 0, eligible = 0, consistent = 0
        var multiple = 0, failure = 0, accepted = 0, attempts = 0, worstGap = 0
        var width = 0, memoryMB = 0, latencyMs = 0.0, p95Ms = 0.0
        var directions: [String:Int] = [:]
        var reasons: [String:Int] = [:]
    }

    final class Capture {
        let detector: LandmarkDetector, model: Embedder, pad: PresentationModel
        var session = RGBSession(enrolling:true,gallery:[])
        var summary: Summary
        var reference: Vector?
        var frontal: RGBPresence.Reading?
        var durations: [Double] = [], widths: [Int] = []
        var first = true, gap = 0
        var time = 0

        init(_ mode: LandmarkDetector.Mode, _ name: String, _ path: URL, _ engine: Embedder,
             _ presentation: PresentationModel) throws {
            self.detector = try LandmarkDetector(mode,model:path)
            self.model = engine
            self.pad = presentation
            summary = Summary(mode:mode.rawValue,input:name)
        }

        func measure(_ image: CVPixelBuffer) throws {
            let now = Int64(time)*1000/30
            time += 1
            summary.n += 1
            let start = DispatchTime.now().uptimeNanoseconds
            var extracted = false
            defer {
                let elapsed = Double(DispatchTime.now().uptimeNanoseconds-start)/1_000_000
                if !first { durations.append(elapsed) }
                first = false
                if extracted { gap = 0 } else { gap += 1 }
                summary.worstGap = max(gap,summary.worstGap)
            }
            do {
                try detector.inspect(image,at:now,enrolling:true) { faces, rgb in
                    if faces.count > 1 { summary.multiple += 1 }
                    if let index = RGBSession.foreground(faces) {
                        let face = faces[index]
                        summary.detected += 1
                        widths.append(Int(face.width.rounded()))
                        if let reading = RGBPresence.Reading(face), reading.pose.yaw != nil,
                           reading.expression.bridge != nil {
                            summary.eligible += 1
                            if let hint = reading.restHint { summary.reasons["rest-"+hint,default:0] += 1 }
                            if reading.atRest {
                                summary.front += 1
                                if frontal == nil { frontal = reading }
                            }
                            if let neutral = frontal {
                                for (name,turn) in [("left",HeadTurn.left),("right",.right),("up",.up),("down",.down)]
                                    where reading.pose.coversRGB(turn,from:neutral.pose,continuing:false) {
                                    summary.directions[name, default:0] += 1
                                }
                                if RelativeDepth(front:neutral,turned:reading,side:.left) != nil ||
                                   RelativeDepth(front:neutral,turned:reading,side:.right) != nil {
                                    summary.directions["relief",default:0] += 1
                                }
                            }
                        } else {
                            summary.reasons["pose",default:0] += 1
                        }
                    }
                    let before = session.challenge != nil
                    let result = try session.frame(faces,rgb:rgb,now:now,assess:pad.score) { pixels in
                        let vector = try self.model.extract(pixels)
                        self.summary.features += 1
                        extracted = true
                        if self.reference == nil { self.reference = vector }
                        if let reference = self.reference, reference.similarity(vector) >= LocalMatch.reference {
                            self.summary.consistent += 1
                        }
                        return vector
                    }
                    if session.challenge != nil && !before { summary.attempts += 1 }
                    if result != nil || !session.checkingPresence || !session.samples.isEmpty {
                        summary.accepted += 1
                        session.reset()
                    }
                    if !extracted { summary.reasons[session.status.instruction,default:0] += 1 }
                }
            } catch let issue as Retry where ["presentation","landmarks"].contains(issue.reason) {
                summary.failure += 1
                summary.reasons[issue.reason,default:0] += 1
                session.reset()
            }
        }

        func report() throws {
            var usage = rusage()
            guard !durations.isEmpty, getrusage(RUSAGE_SELF,&usage) == 0 else { throw Retry("empty") }
            summary.width = widths.isEmpty ? 0 : widths.sorted()[widths.count/2]
            summary.latencyMs = (durations.reduce(0,+)*100/Double(durations.count)).rounded()/100
            let p95 = durations.sorted()[Int(ceil(0.95*Double(durations.count)))-1]
            summary.p95Ms = (p95*100).rounded()/100
            summary.memoryMB = Int(usage.ru_maxrss)/1048576
            let data = try JSONEncoder().encode(summary)
            FileHandle.standardOutput.write(data+Data([10]))
            guard summary.accepted == 0 else { throw Retry("replay") }
        }
    }

    static func main() async throws {
        let args = CommandLine.arguments
        guard args.count == 6, let mode = LandmarkDetector.Mode(rawValue:args[1]),
              let portrait = CIImage(contentsOf:URL(fileURLWithPath:args[3])) else { throw Retry("inputs") }
        let path = URL(fileURLWithPath:args[2])
        let context = CIContext(options:[.cacheIntermediates:false])
        let model = try Embedder(), pad = try PresentationModel()
        guard let check = CIImage(contentsOf:URL(fileURLWithPath:args[5])) else { throw Retry("check-in") }
        for (w,h,span,people,original) in [(1920,1080,93,1,true),(1080,1920,132,1,true),
                                           (2592,1944,132,1,true),(1280,720,132,1,true),
                                           (1920,1080,178,3,true),(1920,1080,178,2,true),
                                           (1920,1080,510,1,true),(1920,1080,510,1,false),
                                           (1920,1080,93,1,false),(1080,1920,132,1,false),
                                           (2592,1944,132,1,false),(1280,720,132,1,false)] {
            let source = original ? portrait : check
            let detection = VNDetectFaceRectanglesRequest()
            try VNImageRequestHandler(ciImage:source).perform([detection])
            guard let box = detection.results?.first?.boundingBox else { throw Retry("portrait") }
            let rect = VNImageRectForNormalizedRect(box,Int(source.extent.width),Int(source.extent.height))
            let frame = try buffer(w,h)
            let scene = (original ? "portrait-" : "check-") + "\(w)x\(h)-\(span)-\(people)"
            let run = try Capture(mode,scene,path,model,pad)
            for index in 0..<60 {
                try autoreleasepool {
                    // Known synthetic translation/exposure variations of one
                    // fixed photograph. These are not independent identities.
                    let t = Double(index)/10
                    var background = CIImage(color:CIColor(red:0.48,green:0.48,blue:0.48))
                        .cropped(to:CGRect(x:0,y:0,width:w,height:h))
                    for number in 0..<people {
                        let scale = Double(span)/rect.width * (number == 0 || people == 2 ? 1 : 0.61)
                        let location = [0.43,0.79,0.15][number]
                        let dx = Double(w)*location + 0.08*Double(w)*sin(t) - rect.midX*scale
                        let dy = Double(h)*0.56 + 0.05*Double(h)*cos(t*2) - rect.midY*scale
                        let face = source.transformed(by:.init(scaleX:scale,y:scale),highQualityDownsample:true)
                            .transformed(by:.init(translationX:dx,y:dy))
                            .applyingFilter("CIExposureAdjust",parameters:["inputEV":0.4*sin(2*t)])
                        background = face.composited(over:background)
                    }
                    context.render(background,to:frame)
                    try run.measure(frame)
                }
            }
            try run.report()
        }

        for (w,h,side) in [(1920,1080,178),(1080,1920,264),(2592,1944,264),(1280,720,264)] {
            let movie = AVURLAsset(url:URL(fileURLWithPath:args[4]))
            let reader = try AVAssetReader(asset:movie)
            guard let track = try await movie.loadTracks(withMediaType:.video).first else { throw Retry("track") }
            let out = AVAssetReaderTrackOutput(track:track,outputSettings:[
                kCVPixelBufferPixelFormatTypeKey as String:kCVPixelFormatType_32BGRA
            ])
            let frame = try buffer(w,h)
            let run = try Capture(mode,"clip-\(w)x\(h)-\(side)",path,model,pad)
            func measure(_ sample: CMSampleBuffer) throws {
                guard let raw = CMSampleBufferGetImageBuffer(sample) else { throw Retry("buffer") }
                try autoreleasepool {
                    let clip = CIImage(cvPixelBuffer:raw)
                    let scale = CGFloat(side)/clip.extent.width
                    let tile = clip.transformed(by:.init(scaleX:scale,y:scale),highQualityDownsample:true)
                        .transformed(by:.init(translationX:CGFloat((w-side)/2),y:CGFloat((h-side)/2)))
                    let background = CIImage(color:CIColor(red:0.5,green:0.5,blue:0.5))
                        .cropped(to:CGRect(x:0,y:0,width:w,height:h))
                    context.render(tile.composited(over:background),to:frame)
                    try run.measure(frame)
                }
            }
            if #available(macOS 26, *) {
                let samples = reader.outputProvider(for:out)
                try reader.start()
                while let sample = try await samples.next() {
                    try sample.withUnsafeSampleBuffer { try measure($0) }
                }
            } else {
                reader.add(out)
                guard reader.startReading() else { throw Retry("reader") }
                while let sample = out.copyNextSampleBuffer() { try measure(sample) }
            }
            guard reader.status == .completed else { throw Retry("reader") }
            try run.report()
        }
    }
}
