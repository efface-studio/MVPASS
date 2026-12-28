import CryptoKit
import Foundation

/// Operates only on the selected face of the approved ordinary-camera flow.
/// Retain no image between requests. The model uses an unwarped context crop,
/// not the aligned RGB input to the identity model.
final class PresentationModel {
    private let model: OpaquePointer

    init() throws {
        guard let url = Bundle.main.url(forResource:"minifasnet_v2",withExtension:"onnx"),
              let data = try? Data(contentsOf:url,options:.mappedIfSafe),
              SHA256.hash(data:data).map({ String(format:"%02x",$0) }).joined()
                == "d7b3cd9ba8a7ceb13baa8c4720902e27ca3112eff52f926c08804af6b6eecc7b",
              let handle = url.path.withCString({ FPPresentationCreate($0) }) else { throw Retry("model") }
        model = handle
    }

    deinit { FPPresentationDestroy(model) }

    func score(_ face: Face, _ frame: RgbFrame) throws -> Float {
        var input = try Self.crop(face,frame)
        defer { _ = input.withUnsafeMutableBytes { $0.initializeMemory(as:UInt8.self,repeating:0) } }
        var live: Float = 0
        guard FPPresentationScore(model,input,input.count,&live), (0...1).contains(live)
        else { throw Retry("model") }
        return live
    }

    static func crop(_ face: Face, _ frame: RgbFrame) throws -> [Float] {
        let w = Double(frame.width-1), h = Double(frame.height-1)
        guard w >= 1, h >= 1, frame.stride >= frame.width*4,
              frame.pixels.count >= frame.height*frame.stride,
              let height = face.height, (1...h).contains(height), (1...w).contains(face.width),
              (0...w).contains(face.center.x), (0...h).contains(face.center.y) else { throw Retry("center") }
        let scale = min(2.7,w/face.width,h/height)
        func span(_ center: Double, _ side: Double, _ limit: Double) -> (Double,Double) {
            let extent = side*scale
            let start = max(0,min(limit-extent,center-extent/2))
            let first = floor(start)
            return (first,(floor(start+extent)-first+1)/80)
        }
        let (x0,sx) = span(face.center.x,face.width,w)
        let (y0,sy) = span(face.center.y,height,h)
        var input = [Float](repeating:0,count:3*80*80)
        for y in 0..<80 {
            let v = max(0,min(h.nextDown,y0+(Double(y)+0.5)*sy-0.5))
            for x in 0..<80 {
                let u = max(0,min(w.nextDown,x0+(Double(x)+0.5)*sx-0.5))
                for c in 0..<3 {
                    input[c*6400+y*80+x] = Float(frame.sample(u,v,c).rounded())
                }
            }
        }
        return input
    }
}
