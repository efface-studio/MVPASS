#if MVPASS_FOREGROUND_BENCH && os(macOS)
import AVFoundation

// Render the same repository fixture in separate regions, entirely in memory.
// This exercises Vision and spatial selection, not people's identities or PAD.
private func groupImage(_ photo: CGImage, _ source: Face, width: Int, height: Int,
                        count: Int, mirrored: Bool) throws -> CVPixelBuffer {
    var out: CVPixelBuffer?
    let attrs = [kCVPixelBufferIOSurfacePropertiesKey:[:] as CFDictionary] as CFDictionary
    guard CVPixelBufferCreate(nil,width,height,kCVPixelFormatType_32BGRA,attrs,&out) == kCVReturnSuccess,
          let image = out, CVPixelBufferLockBaseAddress(image,[]) == kCVReturnSuccess else { throw Retry("pixel") }
    defer { CVPixelBufferUnlockBaseAddress(image,[]) }
    guard let g = CGContext(data:CVPixelBufferGetBaseAddress(image),width:width,height:height,bitsPerComponent:8,
                            bytesPerRow:CVPixelBufferGetBytesPerRow(image),space:CGColorSpaceCreateDeviceRGB(),
                            bitmapInfo:CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
    else { throw Retry("context") }
    g.setFillColor(gray:0.8,alpha:1)
    g.fill(CGRect(x:0,y:0,width:width,height:height))
    let span = Double(width)/Double(count)
    for i in 0..<count {
        let scale = Double(155+11*i)/source.width
        g.saveGState()
        g.clip(to:CGRect(x:Double(i)*span,y:0,width:span,height:Double(height)))
        g.translateBy(x:span*(Double(i)+0.5),y:Double(height)/2+(i%2 == 1 ? -62:62))
        g.scaleBy(x:mirrored ? -scale:scale,y:scale)
        g.draw(photo,in:CGRect(x:-source.center.x,y:source.center.y-Double(photo.height),
                               width:Double(photo.width),height:Double(photo.height)))
        g.restoreGState()
    }
    return image
}

// Depth depends only on the input layout, never on the detected coordinates.
private func checkDepthOrder(_ faces: [Face], _ rgb: RgbFrame, count: Int) throws {
    guard faces.count == count else { throw Retry("group-count") }
    let w = rgb.width/3, h = rgb.height/3
    for front in 0..<count {
        let row: [Float] = (0..<w).map { i in
            let section = i*count/w
            return section == front ? 0.47 : 0.90+Float(section)/20
        }
        let z = Array(repeating:row,count:h).flatMap { $0 }
        try z.withUnsafeBufferPointer { values in
            let depth = DepthSurface(width:w,height:h,stride:w,pixels:values)
            guard let selected = ForegroundFace(faces,rgb:rgb,surface:depth),
                  Int(selected.face.center.x*Double(count)/Double(rgb.width)) == front
            else { throw Retry("group-depth") }
        }
    }
}

func measureForeground() throws -> [String:Int] {
    let (photo,source) = try fixture()
    var frames = 0, selections = 0
    for (w,h) in [(1440,1920),(1920,1440)] {
        for count in 2...5 {
            for mirror in [false,true] {
                for enrollment in [true,false] {
                    try autoreleasepool {
                        let image = try groupImage(photo,source,width:w,height:h,count:count,mirrored:mirror)
                        try withTrialFrame(image,enrollment:enrollment) { faces,rgb in
                            try checkDepthOrder(faces,rgb,count:count)
                            frames += 1
                            selections += count
                        }
                    }
                }
            }
        }
    }
    return ["fixture_frames":frames,"synthetic_depth_selections":selections]
}
#endif
