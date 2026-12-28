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
        for (index,source) in CommandLine.arguments.dropFirst(2).enumerated() {
            for enrolling in [true,false] {
                let url = URL(fileURLWithPath:source)
                try await replay(url,enrolling:enrolling,pad:pad,embedder:embedder)
                // Put the same 30 Hz clip into real BGRA buffers in memory.
                // This measures preprocessing, not distance or real liveness.
                if index == 0 {
                    for (w,h,side) in [(1920,1080,264),(1080,1920,264),(2592,1944,264),
                                       (1944,2592,264),(1920,1080,178),(1080,1920,178)] {
                        try await replay(url,enrolling:enrolling,pad:pad,embedder:embedder,
                                         canvas:try Canvas(context,w,h,side))
                    }
                }
            }
        }
    }

    struct Canvas {
        let context: CIContext
        let buffer: CVPixelBuffer
        let width, height, side: Int

        init(_ context: CIContext,_ width: Int,_ height: Int,_ side: Int) throws {
            self.context = context
            self.width = width
            self.height = height
            self.side = side
            var output: CVPixelBuffer?
            guard CVPixelBufferCreate(nil,width,height,kCVPixelFormatType_32BGRA,nil,&output) == kCVReturnSuccess,
                  let output, RGBStream.deliveredSize(output) == CGSize(width:width,height:height)
            else { throw Retry("buffer") }
            buffer = output
        }

        func render(_ input: CVPixelBuffer) -> CVPixelBuffer {
            let clip = CIImage(cvPixelBuffer:input)
            let scale = CGFloat(side)/clip.extent.width
            let tile = clip.transformed(by:.init(scaleX:scale,y:scale),highQualityDownsample:true)
                .transformed(by:.init(translationX:CGFloat((width-side)/2),y:CGFloat((height-side)/2)))
            let grey = CIColor(red:0.5,green:0.5,blue:0.5)
            let backdrop = CIImage(color:grey).cropped(to:CGRect(x:0,y:0,width:width,height:height))
            context.render(tile.composited(over:backdrop),to:buffer)
            return buffer
        }
    }

    static func replay(_ url: URL, enrolling: Bool, pad: PresentationModel, embedder: Embedder,
                       canvas: Canvas? = nil) async throws {
        let movie = AVURLAsset(url:url)
        let reader = try AVAssetReader(asset:movie)
        guard let track = try await movie.loadTracks(withMediaType:.video).first else { throw Retry("track") }
        let out = AVAssetReaderTrackOutput(track:track,outputSettings:[
            kCVPixelBufferPixelFormatTypeKey as String:kCVPixelFormatType_32BGRA
        ])
        var session = RGBSession(enrolling:enrolling,gallery:[])
        var frames = 0, checks = 0, denied = 0
        var widths: [Int] = [], extracted = 0
        var prompted = false
        func inspect(_ sample: CMSampleBuffer) throws {
            guard let input = CMSampleBufferGetImageBuffer(sample) else { throw Retry("buffer") }
            let now = CMTimeConvertScale(CMSampleBufferGetPresentationTimeStamp(sample),
                                         timescale:1000,method:.roundTowardZero).value
            frames += 1
            do {
                try autoreleasepool {
                    let image = canvas?.render(input) ?? input
                    try withTrialFrame(image,enrollment:enrolling,motionCheck:true) { faces,rgb in
                        if let i = RGBSession.foreground(faces) {
                            widths.append(Int(faces[i].width.rounded()))
                        }
                        let result = try session.frame(faces,rgb:rgb,now:now,assess:{ face,frame in
                            checks += 1
                            return try pad.score(face,frame)
                        },extract:{ pixels in
                            let vector = try embedder.extract(pixels)
                            extracted += 1
                            return vector
                        })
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
        let geometry = canvas.map { "\($0.width)x\($0.height)/\($0.side)" } ?? "native"
        print(url.lastPathComponent,enrolling ? "enroll":"check",geometry,"frames",frames,
              "detected",widths.count,"median px",widths.isEmpty ? 0 : widths.sorted()[widths.count/2],
              "features",extracted,"prompt",prompted,
              "model calls",checks,"early rejections",denied,"presence passed 0")
        guard reader.status == .completed, checks > 0, prompted else { throw Retry("inconclusive") }
    }
}
