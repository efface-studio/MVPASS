package studio.efface.facepass

import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.tan

/**
 * Synthetic probe study. Fit a rigidly turned five-point target to the observed
 * mesh. Only the sampling grid turns. No pixels or enrollment poses are generated.
 */
internal object StudyProjection {
    private val target = listOf(
        Point(38.2946, 51.6963), Point(73.5318, 51.5014), Point(56.0252, 71.7366),
        Point(41.5493, 92.3655), Point(70.7299, 92.2041)
    )
    private val depth = doubleArrayOf(0.0, 0.0, 0.50, 0.08, 0.08)

    private fun template(theta: Double): List<Point> {
        val span = target[1].x - target[0].x
        val cx = target[0].x + 0.5 * span
        return target.mapIndexed { index, p ->
            Point(cx + (p.x - cx) * cos(theta) + depth[index] * span * sin(theta), p.y)
        }
    }

    internal data class Mesh(
        val face: Face, val pitch: Double, val bridge: Point, val eye1: Double, val eye2: Double,
        val gap: Double, val measuredYaw: Double, val measuredPitch: Double
    )

    fun fit(mesh: Mesh, original: TrialPose? = null): Face {
        val (face, pitch, bridge, eye1, eye2, gap, meshYaw, meshPitch) = mesh
        if (face.marks.size != 5 || !face.width.isFinite() || face.width <= 0 ||
            abs(face.yaw) !in 20.0..53.0 || abs(meshYaw) !in 20.0..53.0 ||
            abs(pitch) !in 0.0..36.0 || abs(meshPitch) !in 0.0..36.0 ||
            abs(face.yaw - meshYaw) > 16 || abs(pitch - meshPitch) > 16)
            throw Retry("geometry:attitude")

        val (a, b, nose, left, right) = face.marks
        val dx = b.x - a.x
        val dy = b.y - a.y
        val norm = dx * dx + dy * dy
        val span = a.distance(b)
        if (span < 26 || span / face.width !in 0.20..0.65) throw Retry("closer")
        fun along(q: Point) = ((q.x - a.x) * dx + (q.y - a.y) * dy) / norm - 0.5
        fun down(q: Point) = ((q.y - a.y) * dx - (q.x - a.x) * dy) / norm
        val lip = 0.5 * (along(left) + along(right))
        val length = 0.5 * (down(left) + down(right))
        val vertical = down(nose) / length
        val arc = along(nose) - lip * vertical
        // A moderate turn can still satisfy the unchanged frontal checks.
        // Do not force the profile model onto such a reading.
        if (length < 1.25 && original != null) {
            RgbFrame.fit(face, target, 0.15)
            return face
        }
        if (length !in 1.25..1.95) throw Retry("geometry:length")
        if (along(right) - along(left) !in 0.35..1.55 ||
            vertical !in 0.18..0.82 || abs(down(left) - down(right)) >= 0.42 ||
            abs(atan2(dy, dx)) > Math.toRadians(54.0) || abs(lip) >= 0.42)
            throw Retry("geometry:shape")
        // ML Kit yaw is in the subject's frame, u is in unmirrored image coordinates.
        if (arc * along(nose) <= 0 || arc * face.yaw >= 0 || arc * meshYaw >= 0)
            throw Retry("geometry:direction")

        val relief = Math.toDegrees(atan2(arc, 0.50))
        val height = Math.toDegrees(acos(minOf(1.0, 1.15 / length)))
        val angles = doubleArrayOf(abs(face.yaw), abs(meshYaw), abs(relief), height).also { it.sort() }
        val magnitude = 0.5 * (angles[1] + angles[2])
        if (magnitude < 30 && original != null) {
            RgbFrame.fit(face, target, 0.15)
            return face
        }
        if (magnitude !in 30.0..53.0) throw Retry("geometry:rotation")
        if (angles.last() - angles.first() > 27) throw Retry("geometry:agreement")
        val theta = Math.toRadians(Math.copySign(magnitude, relief))

        // Remove horizontal foreshortening for a consistency check only. Retain
        // measured pitch, eyelid ratios and lip opening. No pose is returned to
        // the enrollment or liveness state machine.
        fun plane(q: Point, z: Double): Point {
            val u = 0.5 + (along(q) - z * tan(theta)) / cos(theta)
            return Point(a.x + u * dx - down(q) * dy, a.y + u * dy + down(q) * dx)
        }
        if (eye1 !in 0.0..0.85 || eye2 !in 0.0..0.85 || gap !in 0.0..0.72)
            throw Retry("geometry:opening")
        val leveled = face.copy(marks = face.marks.mapIndexed { i, q -> plane(q, depth[i]) })
        if (TrialPose.measure(leveled, pitch, plane(bridge, 0.24), eye1, eye2, gap) == null)
            throw Retry("geometry:plane")

        val (x, y, tx, ty) = try {
            RgbFrame.fit(face, template(theta), 0.08)
            // Anchor the sampling window halfway between the front template
            // and the observed orientation, independent of every identity score.
            RgbFrame.fit(face, template(theta / 2), 0.15)
        } catch (failure: Retry) {
            if (failure.reason != "landmarks") throw failure
            throw Retry("alignment:residual")
        }
        // Supply the fitted sampling grid to the unchanged TrialInputs. Its
        // visibility, luma, blur, local texture and direction checks still run.
        return face.copy(marks = target.map { Point(x * it.x - y * it.y + tx, y * it.x + x * it.y + ty) })
    }
}
