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

/// Separate, tight RGB crop. Never substitute a second context-model vote.
final class FaceCropModel {
    private let model: OpaquePointer

    init() throws {
        guard let url = Bundle.main.url(forResource:"anti-spoof-mn3",withExtension:"onnx"),
              let data = try? Data(contentsOf:url,options:.mappedIfSafe),
              SHA256.hash(data:data).map({ String(format:"%02x",$0) }).joined()
                == "c4c99af04603b62d7e44f6f4daeb33e0daeccc696008c0b1d62f6f5cebbb3262",
              let handle = url.path.withCString({ FPCropCreate($0) }) else { throw Retry("model") }
        model = handle
    }

    deinit { FPPresentationDestroy(model) }

    func score(_ face: Face, _ frame: RgbFrame) throws -> Float {
        let w = Double(frame.width), h = Double(frame.height)
        guard w > 1, h > 1, frame.stride >= frame.width*4,
              frame.pixels.count >= frame.height*frame.stride,
              let height = face.height, (1...h).contains(height), (1...w).contains(face.width)
        else { throw Retry("center") }
        // Vision's square can place the eyes near its midpoint. Include
        // forehead and chin, while keeping the 2.7x context model separate.
        let scale = min(1.5,w/face.width,h/height)
        let width = face.width*scale, extent = height*scale
        let left = min(w-width,max(0,face.center.x-width/2))
        let top = min(h-extent,max(0,face.center.y-extent/2))
        guard abs(left+width/2-face.center.x) <= face.width/4,
              abs(top+extent/2-face.center.y) <= height/4 else { throw Retry("center") }
        let plane = 128*128
        var input = [Float](repeating:0,count:3*plane)
        defer { _ = input.withUnsafeMutableBytes { $0.initializeMemory(as:UInt8.self,repeating:0) } }
        for y in 0..<128 {
            let v = min((h-1).nextDown,max(0,top+(Double(y)+0.5)*extent/128-0.5))
            for x in 0..<128 {
                let u = min((w-1).nextDown,max(0,left+(Double(x)+0.5)*width/128-0.5))
                let i = y*128+x
                input[i] = (Float(frame.sample(u,v,2))-151.2405)/63.0105
                input[i+plane] = (Float(frame.sample(u,v,1))-119.5950)/56.4570
                input[i+2*plane] = (Float(frame.sample(u,v,0))-107.8395)/55.0035
            }
        }
        var live: Float = 0
        guard FPCropScore(model,input,input.count,&live), (0...1).contains(live)
        else { throw Retry("model") }
        return live
    }
}
