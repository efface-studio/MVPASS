package studio.efface.facepass

import kotlin.math.abs
import kotlin.math.tan

internal data class TrialProbe(
    val time: Long, val pose: TrialPose, val vector: Vector, val quality: Double
)

/** A short, visit-local RGB observation. Never accept a pose or a PAD score
 * on its own. This is a relative motion check, not measured metric depth. */
internal class TrialAttendance {
    private data class Reading(val probe: TrialProbe, val score: Float)
    private val frames = ArrayDeque<Reading>(3)
    private var previous: Long? = null
    private var observed = 0
    private var positive = 0
    private var weak = 0
    val count get() = frames.size

    fun observe(now: Long, sample: TrialObservation, vector: Vector): List<TrialProbe>? {
        if (previous?.let { now - it < 95 } == true) return null
        previous = now
        val score = sample.assess()
        if (score !in 0f..1f) throw Retry("model")
        observed++
        if (score < 0.70f) {
            frames.clear()
            if (++weak >= 3) throw Retry("presentation")
            return null
        }
        weak = 0
        positive++
        if (frames.size == 3) frames.removeFirst()
        frames.addLast(Reading(TrialProbe(now, sample.pose, vector, sample.quality), score))
        if (frames.size < 3 || positive * 3 < observed * 2 || frames.count { it.score >= 0.78f } < 2)
            return null
        // Require two corroborating changes against a common baseline. Either
        // approaching or receding motion is valid. A rigid translation is not.
        val a = frames[0].probe.pose
        val b = frames[1].probe.pose
        val c = frames[2].probe.pose
        if (!supported(a,b,c) && !supported(b,a,c) && !supported(c,a,b)) return null
        return frames.map { it.probe }
    }

    fun timeoutReason() = when {
        observed >= 3 && positive * 3 < observed * 2 -> "presentation"
        frames.size == 3 -> "motion"
        else -> "check_timeout"
    }

    private fun supported(origin: TrialPose, a: TrialPose, b: TrialPose): Boolean {
        val first = relief(origin,a) ?: return false
        val second = relief(origin,b) ?: return false
        return first.agrees(second)
    }

    private fun relief(a: TrialPose, b: TrialPose): TrialRelief? {
        val x = a.attitude ?: return null
        val y = b.attitude ?: return null
        val rotation = a.yaw - b.yaw
        val meshRotation = x.yaw - y.yaw
        if (abs(rotation) !in 2.5..32.0 || abs(meshRotation) !in 2.0..32.0 ||
            rotation * meshRotation <= 0 || abs(meshRotation - rotation) > 6.0 ||
            abs(a.pitch - b.pitch) > 12 || abs(a.roll - b.roll) > 0.22) return null
        val angle = tan(Math.toRadians(a.yaw)) - tan(Math.toRadians(b.yaw))
        val tip = (b.nose - a.nose) / angle
        val bridge = (b.ridge.x - a.ridge.x) / angle
        val middle = (b.midline - a.midline) / angle
        if (tip !in 0.08..0.78 || bridge !in 0.018..0.62 || middle !in 0.08..0.78 ||
            tip - bridge <= 0.04 || bridge < tip * 0.10 || abs(tip - middle) > maxOf(0.08, tip * 0.42))
            return null
        return TrialRelief(tip,bridge)
    }
}
