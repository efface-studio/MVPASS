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
    private val frames = ArrayDeque<Reading>(6)
    private var previous: Long? = null
    private var observed = 0
    private var positive = 0
    private var weak = 0
    val count get() = minOf(3, frames.size)
    var stage = "collect"
        private set

    fun observe(now: Long, sample: TrialObservation, vector: Vector): List<TrialProbe>? {
        if (previous?.let { now - it < 95 } == true) return null
        previous = now
        val score = sample.assess()
        if (score !in 0f..1f) throw Retry("model")
        observed++
        if (score < 0.70f) {
            frames.clear()
            stage = "pad"
            if (++weak >= 3) throw Retry("presentation")
            return null
        }
        weak = 0
        positive++
        if (frames.size == 6) frames.removeFirst()
        frames.addLast(Reading(TrialProbe(now, sample.pose, vector, sample.quality), score))
        stage = "collect"
        if (frames.size < 3) return null
        stage = "pad"
        val last = frames.lastIndex
        val fresh = frames[last]
        val prior = frames[last - 1]
        val strongRecent = frames.takeLast(3).count { it.score >= 0.78f }
        if (positive * 3 < observed * 2 || strongRecent < 2) return null

        // Preserve the start of a gradual movement. Both newest observations
        // are mandatory. A weak score, track reset or interruption clears history.
        stage = "rotation"
        for (i in last - 2 downTo 0) {
            val start = frames[i]
            if (listOf(start,prior,fresh).count { it.score >= 0.78f } < 2) continue
            val a = start.probe.pose
            val b = prior.probe.pose
            val c = fresh.probe.pose
            if (supported(a,b,c) || supported(b,a,c) || supported(c,a,b))
                return listOf(start.probe,prior.probe,fresh.probe)
        }
        return null
    }

    fun timeoutReason() = when {
        observed >= 3 && positive * 3 < observed * 2 || stage == "pad" && observed >= 3 -> "presentation"
        stage in listOf("rotation","geometry","agreement") -> "motion"
        else -> "check_timeout"
    }

    private fun supported(origin: TrialPose, a: TrialPose, b: TrialPose): Boolean {
        val first = relief(origin,a) ?: return false
        val second = relief(origin,b) ?: return false
        stage = "agreement"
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
        if (stage == "rotation") stage = "geometry"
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
