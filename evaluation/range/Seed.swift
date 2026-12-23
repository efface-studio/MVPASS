// Freeze one crop of the site's demonstration asset. No camera, files
// supplied by a participant or external pictures are read by this benchmark.
import CoreGraphics
import ImageIO
import Foundation

let file = URL(fileURLWithPath: "web/public/product/check-in.webp")
guard CommandLine.arguments.count == 2,
      let source = CGImageSourceCreateWithURL(file as CFURL,nil),
      let photo = CGImageSourceCreateImageAtIndex(source,0,nil),
      photo.width == 1536, photo.height == 1024,
      let crop = photo.cropping(to: CGRect(x:602,y:12,width:600,height:600)) else {
    fatalError("fixture")
}
// The centre of the fixed Vision reference box is (902.22, 312.48)
// and its width is 259.69 px. No candidate detector sets the target scale.
var bytes = Data(count: 600*600*4)
bytes.withUnsafeMutableBytes { (p: UnsafeMutableRawBufferPointer) in
    let space = CGColorSpace(name:CGColorSpace.sRGB)!
    let ctx = CGContext(data: p.baseAddress, width:600, height:600, bitsPerComponent:8, bytesPerRow:2400,
                        space:space, bitmapInfo:CGImageAlphaInfo.premultipliedFirst.rawValue |
                            CGBitmapInfo.byteOrder32Little.rawValue)!
    ctx.draw(crop,in:CGRect(x:0,y:0,width:600,height:600))
}
try bytes.write(to:URL(fileURLWithPath:CommandLine.arguments[1]),options:.atomic)
