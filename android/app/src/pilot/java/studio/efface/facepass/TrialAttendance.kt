package studio.efface.facepass

import kotlin.math.abs
import kotlin.math.tan

internal data class TrialProbe(
    val time: Long, val pose: TrialPose, val vector: Vector, val quality: Double
)

/** A short, visit-local RGB observation. Cropped and contextual PAD must agree
 * for a steady visitor. Relative motion is corroboration, not metric depth. */
internal class TrialAttendance {
    private data class Reading(val probe: TrialProbe, val score: Float, val crop: Float?)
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
        val crop = sample.cropScore
        if (score !in 0f..1f || (crop != null && crop !in 0f..1f)) throw Retry("model")
        observed++
        if (score < 0.70f || (crop != null && crop <= 0.50f)) {
            frames.clear()
            stage = "pad"
            if (++weak >= 3) throw Retry("presentation")
            return null
        }
        weak = 0
        positive++
        if (frames.size == 6) frames.removeFirst()
        frames.addLast(Reading(TrialProbe(now, sample.pose, vector, sample.quality), score, crop))
        stage = "collect"
        if (frames.size < 3) return null
        stage = "pad"
        val last = frames.lastIndex
        val fresh = frames[last]
        val prior = frames[last - 1]
        val strongRecent = frames.takeLast(3).count { it.score >= 0.78f }
        if (positive * 3 < observed * 2 || strongRecent < 2) return null

        // A steady visitor need not perform a gesture. Require strong agreement
        // on each of the three newest, distinct exposures before identity matching.
        // Missing crop evidence can never qualify via this route.
        val recent = frames.takeLast(3)
        if (recent.all { it.score >= 0.78f && (it.crop ?: 0f) >= 0.80f } &&
            recent.count { it.score >= 0.90f && (it.crop ?: 0f) >= 0.90f } >= 2) {
            stage = "passive"
            return recent.map { it.probe }
        }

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
        observed >= 3 && (positive * 3 < observed * 2 || stage == "pad") -> "presentation"
        stage in listOf("rotation","geometry","agreement") -> "motion"
        else -> "check_timeout"
    }

    private fun supported(origin: TrialPose, a: TrialPose, b: TrialPose): Boolean {
        // Both comparisons must agree on the same axis, with independent
        // full-frame and mesh rotation estimates for each observation.
        for (vertical in listOf(false, true)) {
            val first = relief(origin, a, vertical) ?: continue
            val second = relief(origin, b, vertical) ?: continue
            stage = "agreement"
            if (first.agrees(second)) return true
        }
        return false
    }

    private fun relief(a: TrialPose, b: TrialPose, vertical: Boolean): TrialRelief? {
        val x = a.attitude ?: return null
        val y = b.attitude ?: return null
        val rotation = if (vertical) b.pitch - a.pitch else a.yaw - b.yaw
        val meshRotation = if (vertical) y.pitch - x.pitch else x.yaw - y.yaw
        val drift = if (vertical) a.yaw - b.yaw else a.pitch - b.pitch
        if (abs(rotation) !in 2.5..32.0 || abs(meshRotation) !in 2.0..32.0 ||
            rotation * meshRotation <= 0 || abs(meshRotation - rotation) > 6.0 ||
            abs(drift) > 12 || abs(a.roll - b.roll) > 0.22) return null
        if (stage == "rotation") stage = "geometry"
        val tip: Double
        val bridge: Double
        val middle: Double
        if (vertical) {
            val angle = tan(Math.toRadians(b.pitch)) - tan(Math.toRadians(a.pitch))
            tip = ((b.projectedTipY ?: return null) - (a.projectedTipY ?: return null)) / angle
            bridge = (b.ridge.y - a.ridge.y) / angle
            middle = (b.vertical - a.vertical) / angle
            // Discard lip motion without corresponding motion against the lip centre.
            val center = (y.lipCenter - x.lipCenter) / angle
            if (center !in 0.08..0.78 || abs(center - middle) > maxOf(0.08, middle * 0.42) ||
                abs(a.gap - b.gap) > 0.035) return null
        } else {
            val angle = tan(Math.toRadians(a.yaw)) - tan(Math.toRadians(b.yaw))
            tip = (b.nose - a.nose) / angle
            bridge = (b.ridge.x - a.ridge.x) / angle
            middle = (b.midline - a.midline) / angle
        }
        if (tip !in 0.08..0.78 || bridge !in 0.018..0.62 || middle !in 0.08..0.78 ||
            tip - bridge <= 0.04 || bridge < tip * 0.10 || abs(tip - middle) > maxOf(0.08, tip * 0.42))
            return null
        return TrialRelief(tip,bridge)
    }
}
