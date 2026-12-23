import Foundation

private let points = [Point(x:40,y:45),Point(x:80,y:45),Point(x:60,y:60),
                      Point(x:45,y:76),Point(x:75,y:76)]

private func reading(_ marks: [Point] = points, center: Point = Point(x:60,y:60), width: Double = 86) -> Face {
    Face(center:center,width:width,yaw:0,marks:marks)
}

private func nose(_ x: Double, _ y: Double = 60) -> Face {
    var marks = points
    marks[2] = Point(x:x,y:y)
    return reading(marks)
}

private var checks = 0
private func check(_ expected: Bool, _ readings: [Face], width: Int = 120, height: Int = 100,
                   line: UInt = #line) {
    precondition(FixtureCheck.repeatable(readings,width:width,height:height) == expected,
                 "fixture check failed at line \(line)")
    checks += 1
}

private let original = reading()
private let three = Array(repeating:original,count:3)
check(true,three)
check(true,[original,nose(61),nose(60.5)])
check(false,[])
check(false,[original,original])
check(false,three+[original])
check(false,three,width:0)
check(false,three,height:-1)
check(false,[original,nose(60.8),nose(59.2)])
check(false,[original,original,nose(60.8,60.8)])
check(false,[original,original,reading(width:87.01)])
check(false,[original,reading(center:Point(x:63,y:60)),original])
var eyes = points
eyes.swapAt(0,1)
var lips = points
lips.swapAt(3,4)
for invalid in [reading(eyes), reading(lips), reading([]), reading(Array(points.prefix(4))),
                reading(points+[points[0]]), reading(width:0), reading(width:121), reading(width:.nan),
                reading(center:Point(x:60,y:100)), nose(.infinity), nose(.nan), nose(-1), nose(120), nose(60,100)] {
    check(false,Array(repeating:invalid,count:3))
    check(false,[original,invalid,original])
}
print("Fixture checks passed: \(checks)")
