import AVFoundation
import CoreImage
import Foundation

// Exercise the exact RGB models and capture state machine without the kiosk
// network, camera, gallery or attendance writer. Never log frames or vectors.
@main
struct RGBReplay {
    static func main() async throws {
        let pad = try PresentationModel()
        let embedder = try Embedder()
        let context = CIContext()
        let fixtures = URL(fileURLWithPath:CommandLine.arguments[1])
        for name in ["T1","F1","F2"] {
            guard let image = CIImage(contentsOf:fixtures.appendingPathComponent(name+".jpg")) else {
                throw Retry("fixture")
            }
            var buffer: CVPixelBuffer?
            CVPixelBufferCreate(nil,Int(image.extent.width),Int(image.extent.height),
                                kCVPixelFormatType_32BGRA,nil,&buffer)
            guard let buffer else { throw Retry("buffer") }
            context.render(image,to:buffer)
            try withTrialFrame(buffer,enrollment:true,motionCheck:true) { faces,rgb in
                guard let i = RGBSession.foreground(faces) else { throw Retry("fixture-face") }
                let score = try pad.score(faces[i],rgb)
                print(name,"live-class score",String(format:"%.4f",score))
                precondition(name == "T1" ? score > 0.8 : score < 0.5)
            }
        }
        for source in CommandLine.arguments.dropFirst(2) {
            for enrolling in [true,false] {
                try await replay(URL(fileURLWithPath:source),enrolling:enrolling,pad:pad,embedder:embedder)
            }
        }
    }

    static func replay(_ url: URL, enrolling: Bool, pad: PresentationModel, embedder: Embedder) async throws {
        let movie = AVURLAsset(url:url)
        let reader = try AVAssetReader(asset:movie)
        guard let track = try await movie.loadTracks(withMediaType:.video).first else { throw Retry("track") }
        let out = AVAssetReaderTrackOutput(track:track,outputSettings:[
            kCVPixelBufferPixelFormatTypeKey as String:kCVPixelFormatType_32BGRA
        ])
        var session = RGBSession(enrolling:enrolling,gallery:[])
        var frames = 0, checks = 0, denied = 0
        var prompted = false
        func inspect(_ sample: CMSampleBuffer) throws {
            guard let image = CMSampleBufferGetImageBuffer(sample) else { throw Retry("buffer") }
            let now = CMTimeConvertScale(CMSampleBufferGetPresentationTimeStamp(sample),
                                         timescale:1000,method:.roundTowardZero).value
            frames += 1
            do {
                try autoreleasepool {
                    try withTrialFrame(image,enrollment:enrolling,motionCheck:true) { faces,rgb in
                        let result = try session.frame(faces,rgb:rgb,now:now,assess:{ face,frame in
                            checks += 1
                            return try pad.score(face,frame)
                        },extract:embedder.extract)
                        prompted = prompted || session.challenge != nil
                        // Check the gate itself. An empty gallery must not be
                        // the reason a replay failed to produce a match.
                        precondition(session.checkingPresence && session.samples.isEmpty && result == nil)
                    }
                }
            } catch let issue as Retry where issue.reason == "presentation" {
                denied += 1
                session.reset()
            }
        }
        if #available(macOS 26, *) {
            let samples = reader.outputProvider(for:out)
            try reader.start()
            while let sample = try await samples.next() {
                try sample.withUnsafeSampleBuffer { try inspect($0) }
            }
        } else {
            reader.add(out)
            guard reader.startReading() else { throw Retry("reader") }
            while let sample = out.copyNextSampleBuffer() { try inspect(sample) }
        }
        guard reader.status == .completed, checks > 0, prompted else { throw Retry("inconclusive") }
        print(url.lastPathComponent,enrolling ? "enroll":"check","frames",frames,
              "model calls",checks,"early rejections",denied,"presence passed 0")
    }
}
