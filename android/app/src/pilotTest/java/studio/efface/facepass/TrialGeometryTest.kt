package studio.efface.facepass

import kotlin.math.cos
import kotlin.math.sin
import org.junit.Assert.*
import org.junit.Test

/** Ideal pinhole projections, not subjects or a physical distance test. The eye centres, lip
 * corners, tip and bridge are rounded from the MediaPipe canonical model (see pilot notices).
 * A planar control undergoes the identical perspective and roll. */
class TrialGeometryTest {
    private fun project(distance: Double, roll: Double = 0.0, yaw: Double = 0.0,
                        pitch: Double = 0.0, flat: Boolean = false): TrialPose {
        val a = Math.toRadians(yaw)
        val b = Math.toRadians(pitch)
        val c = Math.toRadians(roll)
        fun point(x: Double, y: Double, depth: Double): Point {
            val z = if (flat) 0.0 else depth - 3.47
            val side = x * cos(a) + z * sin(a)
            val normal = z * cos(a) - x * sin(a)
            val scale = 1200.0 / (distance - normal * cos(b) - y * sin(b))
            val down = -y * cos(b) + normal * sin(b)
            return Point(810 + scale * (side * cos(c) - down * sin(c)),
                560 + scale * (down * cos(c) + side * sin(c)))
        }
        val marks = listOf(point(-3.15,2.62,3.47),point(3.15,2.62,3.47),
            point(0.0,-1.13,7.48),point(-2.46,-4.34,4.28),point(2.46,-4.34,4.28))
        val face = Face(Point(810.0,560.0),18000 / distance,-yaw,marks)
        return checkNotNull(TrialPose.measure(face,pitch,point(0.0,1.06,6.77),0.23,0.23,0.02))
    }

    @Test fun mirroredPromptsWithCameraRollAndChangingScale() {
        for (distance in listOf(30.0,50.0,100.0,150.0,200.0)) for (roll in listOf(-18.0,0.0,18.0)) {
            val front = project(distance,roll)
            assertNull(front.restHint)
            for (direction in listOf(-1,1)) {
                val turn = project(distance,roll,20.0 * direction)
                val selected = if (direction > 0) ViewAngle.LEFT else ViewAngle.RIGHT
                val opposite = if (direction > 0) ViewAngle.RIGHT else ViewAngle.LEFT
                assertTrue(turn.covers(selected,front,false))
                assertFalse(turn.covers(opposite,front,false))
                assertNotNull("relief $distance $roll $direction",TrialRelief.between(front,turn,direction))
                assertNull(TrialRelief.between(front,turn,-direction))
                val tilted = project(distance,roll,pitch=10.0 * direction)
                assertTrue(tilted.covers(if (direction > 0) ViewAngle.DOWN else ViewAngle.UP,front,false))
                assertFalse(tilted.covers(if (direction < 0) ViewAngle.DOWN else ViewAngle.UP,front,false))
            }
        }
    }

    @Test fun aFlatPresentationNeverProducesRelativeDepth() {
        for (distance in listOf(30.0,50.0,100.0,150.0,200.0)) for (roll in listOf(-18.0,0.0,18.0)) {
            val front = project(distance,roll,flat=true)
            for (yaw in listOf(14.0,20.0,28.0,35.0)) for (direction in listOf(-1,1)) {
                val turn = project(distance,roll,yaw*direction,flat=true)
                assertNull(TrialRelief.between(front,turn,direction))
            }
        }
    }
}
