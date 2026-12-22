// Geometry-only regression sweep. Inputs are a texture and mathematical
// transforms of the target points. No camera, learned detector or face is used.
import Foundation

let width = 480, height = 640
let rules = TrialAlignment()
struct Stats: Codable {
    var total = 0
    var ok = 0
    var rejections: [String:Int] = [:]
    mutating func count(_ face: Face, frame: RgbFrame, border: RgbFrame.Border) throws {
        total += 1
        do {
            _ = try frame.align(face, rules, border:border)
            ok += 1
        } catch let problem as Retry {
            rejections[problem.reason,default:0] += 1
        }
    }
}

func example(scale: Double, x: Double, y: Double, roll: Double, offset: Double) -> Face {
    let size = scale*Double(width)
    let angle = roll * Double.pi / 180
    let center = Point(x: x*Double(width), y: y*Double(height))
    // A 35px canonical interocular distance spans 46% of this synthetic box.
    let zoom = size * 0.46 / 35.24
    var marks = rules.points.map { p -> Point in
        let u = (p.x-56)*zoom, v = (p.y-63)*zoom
        return Point(x: center.x+u*cos(angle)-v*sin(angle),y: center.y+u*sin(angle)+v*cos(angle))
    }
    marks[2] = Point(x:marks[2].x+offset*size*0.46,y:marks[2].y)
    return Face(center:center,width:size,yaw:offset*120,marks:marks,height:size*1.18)
}

var texture = [UInt8](repeating:255,count:width*height*4)
for p in 0..<(width*height) {
    let block = ((p%width)/7 + (p/width)/7)%2
    for channel in 0..<3 { texture[4*p+channel] = block == 0 ? 90 : 160 }
}
var groups = [String:Stats]()
try texture.withUnsafeBufferPointer { buf in
    let frame = RgbFrame(width:width,height:height,stride:width*4,pixels:buf)
    for scale in [0.30,0.42,0.54,0.60,0.66,0.72,0.78,0.84] {
        for x in [0.40,0.45,0.50,0.55,0.60] {
            for y in [0.45,0.50,0.55] {
                for roll in [-10.0,0,10] {
                    for offset in [-0.12,0,0.12] {
                        let face = example(scale:scale,x:x,y:y,roll:roll,offset:offset)
                        let clipped = x-scale/2 < 0 || x+scale/2 > 1
                        let label = clipped ? "clipped" : (scale < 0.60 ? "normal" : "close") + (offset == 0 ? "_front" : "_side")
                        try groups["strict_"+label,default:Stats()].count(face,frame:frame,border:.reject)
                        try groups["context_"+label,default:Stats()].count(face,frame:frame,border:.sfaceContext)
                    }
                }
            }
        }
    }
}
let encoder = JSONEncoder()
encoder.outputFormatting = [.prettyPrinted,.sortedKeys]
print(String(decoding:try encoder.encode(groups),as:UTF8.self))
