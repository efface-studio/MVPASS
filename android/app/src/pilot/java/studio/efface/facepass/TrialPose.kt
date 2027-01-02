package studio.efface.facepass

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.tan

internal fun Point.distance(other: Point) = hypot(x - other.x, y - other.y)
internal val Face.eyeSpan: Double? get() = if (marks.size == 5) marks[0].distance(marks[1]) else null

/** Keep every rectangle for feedback. An ambiguous foreground never promotes the next face. */
internal fun foreground(faces: List<Face>): Int? {
    if (faces.isEmpty() || faces.any { !it.width.isFinite() || it.width <= 0 ||
            !it.height.isFinite() || it.height <= 0 || !it.center.x.isFinite() || !it.center.y.isFinite() }) return null
    val i = faces.indices.maxBy { faces[it].width }
    val f = faces[i]
    for (other in faces.indices) {
        if (other == i) continue
        val g = faces[other]
        val ratio = f.width / g.width
        if (f.center.distance(g.center) <= (f.width + g.width) * 0.45 || f.height <= g.height) return null
        val eyes = f.eyeSpan
        val next = g.eyeSpan
        if (eyes != null && next != null) {
            if (!(eyes > next * 1.08 && (ratio > 1.35 ||
                (ratio > 1.20 && eyes > next * 1.25 && f.height > g.height * 1.20)))) return null
        } else if (ratio <= 1.35) return null
    }
    return i
}

internal enum class ViewAngle(val cue: String) {
    FRONT("정면을 바라봐 주세요"), LEFT("왼쪽으로 조금만 더 돌려 주세요"),
    RIGHT("오른쪽으로 조금만 더 돌려 주세요"), UP("화면을 보며 턱을 살짝 들어 주세요"), DOWN("턱을 살짝 내려 주세요")
}

/** Independent full-frame and cropped rotations must agree for the alternative front check.
 * Measure the lip centre as well as the corners, which can rise when the visitor smiles. */
internal data class TrialAttitude(val pitch: Double, val yaw: Double, val lipCenter: Double) {
    fun level(face: TrialPose): Boolean =
        abs(face.pitch) <= 10 && abs(pitch) <= 10 && abs(face.pitch - pitch) <= 8 &&
            abs(face.yaw) <= 10 && abs(yaw) <= 10 && abs(face.yaw - yaw) <= 8 &&
            abs(face.offset) <= 0.065 && abs(face.midline) <= 0.065 && abs(face.lipOffset) <= 0.10 &&
            face.gap < 0.095 && lipCenter in 0.28..0.72 && abs(face.vertical - lipCenter) <= 0.10
}

internal data class TrialPose(
    val offset: Double, val vertical: Double, val lipOffset: Double, val mouth: Double,
    val roll: Double, val yaw: Double, val pitch: Double, val nose: Double, val ridge: Point,
    val smallerEye: Double, val largerEye: Double, val gap: Double, val attitude: TrialAttitude? = null,
    val projectedTipY: Double? = null
) {
    val midline get() = offset - vertical * lipOffset
    val frontHint: String? get() = when {
        abs(offset) >= 0.08 || abs(yaw) > 12 -> "카메라 렌즈를 정면으로 바라봐 주세요"
        abs(pitch) > 13 || (vertical !in 0.32..0.68 &&
            !(vertical in 0.28..0.72 && abs(midline) <= 0.07 && abs(lipOffset) <= 0.10) &&
            attitude?.level(this) != true) ->
            "카메라와 눈높이를 맞춰 주세요"
        else -> null
    }
    // Skip blinks and speech without asking the visitor to perform a gesture.
    val restHint: String? get() = frontHint ?: if (smallerEye < 0.12 || gap >= 0.095)
        ViewAngle.FRONT.cue else null

    fun stable(base: TrialPose) = abs(offset - base.offset) <= 0.095 &&
        abs(vertical - base.vertical) <= 0.075 && abs(roll - base.roll) <= 0.14 && abs(mouth - base.mouth) <= 0.19

    fun covers(angle: ViewAngle, base: TrialPose, holding: Boolean): Boolean {
        val scale = if (holding) 0.85 else 1.0
        val dx = offset - base.offset
        val dy = vertical - base.vertical
        return when (angle) {
            ViewAngle.FRONT -> frontHint == null
            ViewAngle.LEFT, ViewAngle.RIGHT -> {
                // Left is the visitor's left, to the right in unmirrored camera pixels.
                val sign = if (angle == ViewAngle.LEFT) 1.0 else -1.0
                val turned = abs(yaw) >= 24 && abs(yaw - base.yaw) >= 18
                val travel = min(offset * sign, dx * sign)
                val corroborated = attitude?.let { mesh ->
                    -yaw * sign >= 13 && (base.yaw - yaw) * sign >= 12 &&
                        -mesh.yaw * sign >= 12 && abs(mesh.yaw - yaw) <= 8 &&
                        (midline - base.midline) * sign >= 0.08 && (nose - base.nose) * sign >= 0.065
                } == true
                abs(dy) < 0.14 && abs(pitch) <= 20 &&
                    (travel >= (if (turned) 0.115 else 0.175) * scale ||
                        (corroborated && travel >= 0.105 * scale))
            }
            ViewAngle.UP, ViewAngle.DOWN -> {
                val sign = if (angle == ViewAngle.UP) -1 else 1
                val delta = (pitch - base.pitch) * sign
                val travel = dy * sign
                val baseline = base.attitude
                val corroborated = baseline != null && attitude != null &&
                    (attitude.pitch - baseline.pitch) * sign >= 7 * scale &&
                    abs(attitude.pitch - pitch) <= 8 && abs(attitude.yaw) <= 16 &&
                    delta >= 6 * scale && travel >= 0.025 * scale
                (corroborated && abs(dx) < 0.135 && abs(yaw) <= 18) ||
                    (abs(dx) < 0.10 && abs(yaw) <= 16 && delta >= -4 &&
                    ((delta >= 8 * scale && travel >= 0.025 * scale) || travel >= 0.075 * scale)) ||
                    (abs(dx) < 0.135 && abs(yaw) <= 18 && delta >= 8 && travel >= 0.075)
            }
        }
    }

    companion object {
        // Map both eye centres and lip corners to a unit square, cancelling planar motion.
        fun projected(marks: List<Point>, n: Point): Point? {
            if (marks.size != 5) return null
            val (a, b, _, d, c) = marks
            val x1 = b.x - c.x
            val y1 = b.y - c.y
            val x2 = d.x - c.x
            val y2 = d.y - c.y
            val x3 = a.x - b.x + c.x - d.x
            val y3 = a.y - b.y + c.y - d.y
            val det = x1 * y2 - x2 * y1
            val scale = (b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y)
            if (scale <= 0 || abs(det) <= scale * 0.20) return null
            val g = (x3 * y2 - x2 * y3) / det
            val h = (x1 * y3 - x3 * y1) / det
            val ux = b.x - a.x + g * (b.x - n.x)
            val uy = b.y - a.y + g * (b.y - n.y)
            val vx = d.x - a.x + h * (d.x - n.x)
            val vy = d.y - a.y + h * (d.y - n.y)
            val area = ux * vy - uy * vx
            if (area <= scale * 0.20) return null
            val u = ((n.x - a.x) * vy - (n.y - a.y) * vx) / area
            val v = (ux * (n.y - a.y) - uy * (n.x - a.x)) / area
            return if (u in -0.15..1.15 && v in 0.05..0.95) Point(u, v) else null
        }

        fun measure(face: Face, pitch: Double, bridge: Point, eye1: Double, eye2: Double, gap: Double): TrialPose? {
            val p = face.marks
            if (p.size != 5 || face.yaw !in -53.0..53.0 || pitch !in -36.0..36.0 ||
                eye1 !in 0.0..0.85 || eye2 !in 0.0..0.85 || gap !in 0.0..0.72) return null
            val (a, b, tip, left, right) = p
            val dx = b.x - a.x
            val dy = b.y - a.y
            val norm = dx * dx + dy * dy
            if (!norm.isFinite() || norm < 26.0 * 26) return null
            fun along(q: Point) = ((q.x - a.x) * dx + (q.y - a.y) * dy) / norm
            fun down(q: Point) = ((q.y - a.y) * dx - (q.x - a.x) * dy) / norm
            val lip = (down(left) + down(right)) * 0.5
            val mouth = along(right) - along(left)
            val vertical = down(tip) / lip
            val offset = along(tip) - 0.5
            val roll = atan2(dy, dx)
            if (lip !in 0.65..1.95 || mouth !in 0.35..1.55 || vertical !in 0.18..0.82 ||
                abs(down(left) - down(right)) >= 0.42 || offset !in -0.55..0.55 ||
                abs(roll) > Math.toRadians(54.0)) return null
            val projectedTip = projected(p, tip) ?: return null
            return TrialPose(offset, vertical, (along(left) + along(right)) * 0.5 - 0.5,
                mouth, roll, face.yaw, pitch, projectedTip.x,
                projected(p, bridge) ?: return null, min(eye1, eye2), max(eye1, eye2), gap, projectedTipY = projectedTip.y)
        }
    }
}

/** Estimate displacement relative to the eye/lip plane, never distance in metres. */
internal data class TrialRelief(val tip: Double, val bridge: Double) {
    fun agrees(other: TrialRelief) = abs(tip - other.tip) <= max(0.10, 0.45 * max(tip, other.tip)) &&
        abs(bridge - other.bridge) <= max(0.085, 0.50 * max(bridge, other.bridge))

    companion object {
        fun between(a: TrialPose, b: TrialPose, sign: Int): TrialRelief? {
            if (abs(a.yaw) > 12 || abs(b.yaw) !in 7.0..48.0 || abs(b.yaw - a.yaw) < 7 ||
                b.yaw * sign >= 0 || (b.yaw - a.yaw) * sign >= 0 ||
                abs(b.roll - a.roll) >= 0.26 || abs(b.vertical - a.vertical) >= 0.14 ||
                a.ridge.x !in 0.20..0.80 || b.ridge.x !in 0.02..0.98 || a.ridge.y !in 0.05..0.65 ||
                abs(b.ridge.y - a.ridge.y) > 0.15 || abs(b.pitch - a.pitch) > 16) return null
            b.attitude?.let {
                if (it.yaw * sign >= 0 || abs(it.yaw - b.yaw) > 12 || abs(it.pitch - b.pitch) > 13) return null
            }
            val separation = abs(tan(Math.toRadians(b.yaw)) - tan(Math.toRadians(a.yaw)))
            val dx = (b.nose - a.nose) * sign
            val dr = (b.ridge.x - a.ridge.x) * sign
            val midline = (b.midline - a.midline) * sign
            if (separation <= 0.12 || dx < 0.05 || midline < 0.06 || dr <= 0.009) return null
            val tip = dx * (1 + a.vertical * (a.mouth - 1))
            val bridge = dr / (1 + a.ridge.y * (1 / a.mouth - 1))
            if (abs(tip - midline) > max(0.035, 0.38 * midline) ||
                tip - bridge <= 0.005 || bridge < 0.1 * tip) return null
            val value = TrialRelief(tip / separation, bridge / separation)
            return value.takeIf { it.tip in 0.08..0.78 && it.bridge in 0.018..0.62 }
        }
    }
}
