import Accelerate
import AVFoundation
import CryptoKit
import MediaPipeTasksCommon
import MediaPipeTasksVision
import Vision

// Benchmark only. A mesh is a source of image-space features, never proof
// of a live face. The same alignment, enrollment, PAD and matching code runs
// on the original camera pixels for every detector.
final class LandmarkDetector {
    enum Mode: String { case vision, mesh, hybrid, targeted }
    let mode: Mode
    private let task: FaceLandmarker?
    private var tile: CVPixelBuffer?
    private let pixels = 256

    init(_ mode: Mode, model: URL) throws {
        self.mode = mode
        if mode == .mesh || mode == .hybrid {
            let bytes = try Data(contentsOf:model,options:.mappedIfSafe)
            let hash = SHA256.hash(data:bytes).map { String(format:"%02x",$0) }.joined()
            guard hash == "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff" else {
                throw Retry("model")
            }
            // Only the full frame has a stable coordinate space across video frames.
            task = try FaceLandmarker(options:.init(baseOptions:.init(modelAssetPath:model.path),
                runningMode:mode == .mesh ? .video : .image,numFaces:mode == .mesh ? 4:1,
                outputFacialTransformationMatrixes:true))
        } else { task = nil }
    }

    func inspect(_ image: CVPixelBuffer, at time: Int64, enrolling: Bool,
                 _ body: ([Face], RgbFrame) throws -> Void) throws {
        if mode == .vision {
            try withTrialFrame(image,enrollment:enrolling,motionCheck:true,body)
            return
        }
        let width = CVPixelBufferGetWidth(image), height = CVPixelBufferGetHeight(image)
        let faces: [Face]
        if mode == .mesh, let task {
            let result = try task.detect(videoFrame:MPImage(pixelBuffer:image),timestampInMilliseconds:Int(time))
            faces = try decode(result,in:CGRect(x:0,y:0,width:width,height:height))
        } else {
            let handler = VNImageRequestHandler(cvPixelBuffer:image,orientation:.up)
            let boxes = VNDetectFaceRectanglesRequest()
            boxes.revision = VNDetectFaceRectanglesRequestRevision3
            try handler.perform([boxes])
            let observations = boxes.results ?? []
            var found = observations.map { $0.measurements(width:width,height:height) }
            if let i = RGBSession.foreground(found) {
                if mode == .targeted {
                    let details = VNDetectFaceLandmarksRequest()
                    details.inputFaceObservations = [observations[i]]
                    try handler.perform([details])
                    if let match = details.results?.first {
                        var face = match.measurements(width:width,height:height,alignToEyes:true,motionCheck:true)
                        if face.pitch == nil { face.pitch = found[i].pitch }
                        if !face.yaw.isFinite { face.yaw = found[i].yaw }
                        found[i] = face
                    }
                } else if let task, let region = try crop(image,around:found[i]), let tile {
                    let result = try task.detect(image:MPImage(pixelBuffer:tile))
                    let matches = try decode(result,in:region)
                    if matches.count == 1, var face = matches.first,
                       hypot(face.center.x-found[i].center.x,face.center.y-found[i].center.y) < found[i].width*0.25,
                       (0.68...1.4).contains(face.width/found[i].width) {
                        // No estimates of frontal depth or imputed yaw from nose displacement.
                        if found[i].yaw.isFinite { face.yaw = found[i].yaw }
                        face.pitch = found[i].pitch ?? face.pitch
                        found[i] = Face(center:found[i].center,width:found[i].width,yaw:face.yaw,
                                        marks:face.marks,height:found[i].height,pitch:face.pitch,
                                        confidence:found[i].confidence,expression:face.expression)
                    }
                }
            }
            faces = found
        }
        guard CVPixelBufferLockBaseAddress(image,.readOnly) == kCVReturnSuccess else { throw Retry("camera") }
        defer { CVPixelBufferUnlockBaseAddress(image,.readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(image) else { throw Retry("camera") }
        let stride = CVPixelBufferGetBytesPerRow(image)
        let data = UnsafeBufferPointer(start:base.assumingMemoryBound(to:UInt8.self),count:stride*height)
        try body(faces,RgbFrame(width:width,height:height,stride:stride,pixels:data))
    }

    private func crop(_ image: CVPixelBuffer, around face: Face) throws -> CGRect? {
        guard CVPixelBufferGetPixelFormatType(image) == kCVPixelFormatType_32BGRA else { throw Retry("camera") }
        let w = CVPixelBufferGetWidth(image), h = CVPixelBufferGetHeight(image)
        let side = min(w,h,Int(max(face.width,face.height ?? face.width)*1.66))
        guard side > 0 else { return nil }
        let x = max(0,min(w-side,Int(face.center.x)-side/2))
        let y = max(0,min(h-side,Int(face.center.y)-side/2))
        if tile == nil {
            guard CVPixelBufferCreate(nil,pixels,pixels,kCVPixelFormatType_32BGRA,nil,&tile) == kCVReturnSuccess
            else { throw Retry("buffer") }
        }
        guard let tile, CVPixelBufferLockBaseAddress(tile,[]) == kCVReturnSuccess else { throw Retry("buffer") }
        defer { CVPixelBufferUnlockBaseAddress(tile,[]) }
        guard CVPixelBufferLockBaseAddress(image,.readOnly) == kCVReturnSuccess else { throw Retry("camera") }
        defer { CVPixelBufferUnlockBaseAddress(image,.readOnly) }
        guard let raw = CVPixelBufferGetBaseAddress(image), let out = CVPixelBufferGetBaseAddress(tile)
        else { throw Retry("camera") }
        let stride = CVPixelBufferGetBytesPerRow(image)
        var src = vImage_Buffer(data:raw.advanced(by:stride*y+4*x),height:UInt(side),width:UInt(side),rowBytes:stride)
        var dest = vImage_Buffer(data:out,height:UInt(pixels),width:UInt(pixels),rowBytes:CVPixelBufferGetBytesPerRow(tile))
        guard vImageScale_ARGB8888(&src,&dest,nil,vImage_Flags(kvImageNoFlags)) == kvImageNoError
        else { throw Retry("camera") }
        return CGRect(x:x,y:y,width:side,height:side)
    }

    private func decode(_ result: FaceLandmarkerResult, in frame: CGRect) throws -> [Face] {
        guard result.faceLandmarks.count == result.facialTransformationMatrixes.count else {
            throw Retry("landmarks")
        }
        return try result.faceLandmarks.enumerated().map { i, nodes in
            let matrix = result.facialTransformationMatrixes[i]
            guard nodes.count == 478, matrix.rows == 4, matrix.columns == 4,
                  matrix.data.allSatisfy(\.isFinite), nodes.allSatisfy({ $0.x.isFinite && $0.y.isFinite })
            else { throw Retry("landmarks") }
            func p(_ j: Int) -> Point {
                Point(x:frame.minX+Double(nodes[j].x)*frame.width,y:frame.minY+Double(nodes[j].y)*frame.height)
            }
            func midpoint(_ a: Int, _ b: Int) -> Point {
                Point(x:(p(a).x+p(b).x)/2,y:(p(a).y+p(b).y)/2)
            }
            let a = midpoint(33,133), b = midpoint(362,263)
            let dx = b.x-a.x, dy = b.y-a.y, norm = dx*dx + dy*dy
            let marks = [a,b,p(1),p(61),p(291)]
            func aperture(_ top: Int,_ bottom: Int,_ left: Int,_ right: Int) -> Double {
                let s = (p(right).x-p(left).x)*dx+(p(right).y-p(left).y)*dy
                let h = (p(bottom).y-p(top).y)*dx-(p(bottom).x-p(top).x)*dy
                return s > norm*0.1 ? abs(h/s) : .nan
            }
            let l = aperture(159,145,33,133), r = aperture(386,374,362,263)
            let mouth = abs((p(14).y-p(13).y)*dx-(p(14).x-p(13).x)*dy)/norm
            let expression = Face.Expression(smallerEye:min(l,r),largerEye:max(l,r),innerLipGap:mouth,
                                              bridge:RGBPresence.projectedFeature(marks,landmark:p(195)))
            func m(_ row: Int,_ column: Int) -> Double { Double(matrix.value(atRow:row,column:column)) }
            let yaw = atan2(m(0,2),m(2,2))*180/Double.pi
            let pitch = atan2(-m(1,2),hypot(m(0,2),m(2,2)))*180/Double.pi
            var x0 = Double.infinity, y0 = x0, x1 = -x0, y1 = x1
            for index in nodes.indices {
                let point = p(index)
                x0 = min(x0,point.x); x1 = max(x1,point.x)
                y0 = min(y0,point.y); y1 = max(y1,point.y)
            }
            return Face(center:Point(x:(x0+x1)/2,y:(y0+y1)/2),width:x1-x0,yaw:yaw,
                        marks:marks,height:y1-y0,pitch:pitch,expression:expression)
        }
    }
}
