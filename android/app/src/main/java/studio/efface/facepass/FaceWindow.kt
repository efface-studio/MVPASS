package studio.efface.facepass

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.hypot

internal enum class DetailOutcome { PRIMARY, RECOVERED, UNRESOLVED, CONFLICT }

// ML Kit returns upright, unmirrored points. Translate the raw square into
// sensor coordinates exactly once, then let ML Kit apply the same rotation.
internal class FaceWindow private constructor(val left: Int, val top: Int, val side: Int,
                                                  val sensorX: Int, val sensorY: Int) {
    fun restore(face: Face): Face {
        fun shift(p: Point) = Point(p.x + left,p.y + top)
        return face.copy(center = shift(face.center),marks = face.marks.map(::shift))
    }

    private fun visible(face: Face) = face.marks.all { it.x >= 0 && it.x < side && it.y >= 0 && it.y < side }

    companion object {
        fun create(face: Face, rgb: RgbFrame, rotation: Int, rules: Profile): FaceWindow? {
            val w = face.width
            val h = face.height
            val (cx,cy) = face.center
            if (w !in 64.0..280.0 || !h.isFinite() || h <= 0 || h > 320 || !face.yaw.isFinite() ||
                cx !in w/2..(rgb.width-w/2) || cy !in h/2..(rgb.height-h/2) ||
                face.marks.size !in 2..5 || face.marks.any { !it.x.isFinite() || !it.y.isFinite() ||
                    it.x < 0 || it.x >= rgb.width || it.y < 0 || it.y >= rgb.height }) return null
            // No retry for a good fit, distance or placement rejection.
            try {
                rgb.transform(face,rules)
                return null
            } catch (e: Retry) {
                if (e.reason != "landmarks") return null
            }
            val n = maxOf(260,ceil(maxOf(w,h)*2.2).toInt())
            if (n > minOf(rgb.width,rgb.height)) return null
            val x = (cx.toInt()-n/2).coerceIn(0,rgb.width-n)
            val y = (cy.toInt()-n/2).coerceIn(0,rgb.height-n)
            return when (rotation) {
                0 -> FaceWindow(x,y,n,x,y)
                90 -> FaceWindow(x,y,n,y,rgb.width-x-n)
                180 -> FaceWindow(x,y,n,rgb.width-x-n,rgb.height-y-n)
                270 -> FaceWindow(x,y,n,rgb.height-y-n,x)
                else -> null
            }
        }

        // Horizontal nose position and nod ratio in the eye-line frame.
        private fun pose(m: List<Point>): Point? {
            val dx = m[1].x-m[0].x
            val dy = m[1].y-m[0].y
            val norm = dx*dx + dy*dy
            if (dx <= 0 || norm <= 1 || m[3].x >= m[4].x) return null
            fun d(i: Int) = (m[i].y-m[0].y)*dx-(m[i].x-m[0].x)*dy
            val nose = ((m[2].x-m[0].x)*dx + (m[2].y-m[0].y)*dy)/norm - 0.5
            val vertical = 2*d(2)/(d(3)+d(4))
            return if (nose.isFinite() && vertical.isFinite()) Point(nose,vertical) else null
        }

        private fun agrees(a: Face, b: Face, scale: Double): Boolean {
            fun near(p: Point, q: Point) = hypot(p.x-q.x,p.y-q.y) <= 0.12*scale
            if (b.marks.size != 5 || !b.yaw.isFinite() || abs(a.yaw-b.yaw) > 15) return false
            val offset = pose(b.marks) ?: return false
            if (a.marks.size < 5) {
                val remaining = b.marks.toMutableList()
                for (p in a.marks) {
                    val i = remaining.indexOfFirst { near(p,it) }
                    if (i < 0) return false
                    remaining.removeAt(i)
                }
                return true
            }
            val original = pose(a.marks) ?: return false
            return abs(offset.x-original.x) <= 0.10 &&
                (offset.x*original.x >= 0 || maxOf(abs(offset.x),abs(original.x)) < 0.08) &&
                abs(offset.y-original.y) <= 0.075 && a.marks.indices.all { near(a.marks[it],b.marks[it]) }
        }

        fun refine(faces: List<Face>, rgb: RgbFrame, rotation: Int, rules: Profile?,
                   report: (DetailOutcome) -> Unit = {}, detect: (FaceWindow) -> List<Face>): List<Face> {
            val first = faces.singleOrNull() ?: return faces
            val window = create(first,rgb,rotation,rules ?: return faces) ?: return faces
            val local = detect(window)
            val other = local.firstOrNull()?.let(window::restore)
            if (other == null) { report(DetailOutcome.UNRESOLVED); return faces }
            val scale = minOf(first.width,other.width)
            if (local.size != 1 || !scale.isFinite() || scale <= 0 ||
                !other.center.x.isFinite() || !other.center.y.isFinite() || !other.height.isFinite() ||
                hypot(first.center.x-other.center.x,first.center.y-other.center.y) > scale*0.15 ||
                abs(first.width-other.width) > scale*0.20 ||
                abs(first.height-other.height) > minOf(first.height,other.height)*0.20) {
                report(DetailOutcome.CONFLICT)
                return faces + local.map(window::restore)
            }
            // A secondary detection never changes pose or coverage. Check
            // distance, placement and residuals against the original frame.
            if (window.visible(local[0]) && agrees(first,other,scale)) {
                val corrected = first.copy(marks = other.marks)
                try {
                    rgb.transform(other,rules)
                    rgb.transform(corrected,rules)
                    report(DetailOutcome.RECOVERED)
                    return listOf(corrected)
                } catch (_: Retry) { /* Preserve the original rejection. */ }
            }
            report(DetailOutcome.UNRESOLVED)
            return faces
        }
    }
}
