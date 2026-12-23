import Foundation

/// Repeatability of one immutable image on the simulator. Never scores a live subject.
enum FixtureCheck {
    static func repeatable(_ faces: [Face], width: Int, height: Int) -> Bool {
        guard width > 0, height > 0, faces.count == 3 else { return false }
        func inside(_ p: Point) -> Bool {
            (0..<Double(width)).contains(p.x) && (0..<Double(height)).contains(p.y)
        }
        // Allow up to one pixel of rounding drift between any two runs on the same pixels.
        func close(_ a: Point, _ b: Point) -> Bool { hypot(a.x-b.x,a.y-b.y) <= 1 }
        for (index, face) in faces.enumerated() {
            guard face.width.isFinite, face.width > 0, face.width <= Double(width),
                  inside(face.center), face.marks.count == 5, face.marks.allSatisfy(inside),
                  face.marks[0].x < face.marks[1].x, face.marks[3].x < face.marks[4].x
            else { return false }
            for previous in faces.prefix(index) {
                guard close(face.center,previous.center), abs(face.width-previous.width) <= 1,
                      zip(previous.marks,face.marks).allSatisfy({ close($0,$1) })
                else { return false }
            }
        }
        return true
    }
}
