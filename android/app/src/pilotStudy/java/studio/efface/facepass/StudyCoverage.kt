package studio.efface.facepass

import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.min

/** Standalone measurement of what the camera could observe. It cannot issue a
 * registration, complete a challenge or change the active session. */
internal data class StudyExposure(
    val time: Long, val center: Point, val width: Double, val pose: TrialPose,
    val quality: Double, val signature: Long, val sides: StudySides, val presentation: Float
) {
    fun follows(previous: StudyExposure): Boolean {
        val span = 0.30 * min(width, previous.width)
        return time - previous.time in 1..520 && signature != previous.signature &&
            abs(width - previous.width) < span && center.distance(previous.center) < span &&
            sides.direct.similarity(previous.sides.direct) >= TrialMatcher.REFERENCE &&
            sides.reflected.similarity(previous.sides.reflected) >= TrialMatcher.REFERENCE &&
            sides.similarity(previous.sides) >= 0.80
    }
}

/** The audit reports a usable five-direction *candidate* separately from a
 * service enrollment. Per-frame presentation scores alone prove no liveness. */
internal class StudyCoverage(ordered: List<StudyExposure>) {
    private val samples = ordered.filter { it.presentation >= 0.60f && it.quality in 0.0..1.0 }
    private val anchor = samples.firstOrNull { it.pose.restHint == null }
    private val consumed = mutableSetOf<Long>()
    private val segments = ViewAngle.entries.map { collect(it) }
    val counts = segments.map { it.size }
    val coverage = ViewAngle.entries.map { direction ->
        if (anchor == null) 0 else samples.count { qualifies(it, direction, anchor.pose, false) }
    }
    val changes = ordered.zipWithNext().count { (a, b) -> !b.follows(a) }
    private val picked = segments.mapNotNull { grouped -> grouped.maxByOrNull { it.quality }?.sides?.direct }
    val state = when {
        anchor == null -> "no_front"
        counts.any { it < 3 } -> "directions"
        changes != 0 -> "changed"
        !TrialMatcher.consistent(picked) -> "inconsistent"
        else -> "candidate"
    }

    fun conflicts(other: StudyCoverage): Boolean {
        require(state == "candidate" && other.state == "candidate")
        return TrialMatcher.overlaps(picked, listOf(other.picked))
    }

    private fun qualifies(sample: StudyExposure, angle: ViewAngle, base: TrialPose, holding: Boolean): Boolean {
        if (angle == ViewAngle.FRONT) return sample.pose.restHint == null && sample.pose.stable(base)
        return sample.pose.covers(angle, base, holding)
    }

    // Match the exposure spacing in TrialSession.Take. No frame can supply
    // evidence for two directions, even when yaw and pitch change together.
    private fun separated(chosen: List<StudyExposure>, sample: StudyExposure, moving: Boolean): Boolean {
        val last = chosen.lastOrNull() ?: return true
        val gap = sample.time - last.time
        if (gap >= 160) return true
        if (!moving) return false
        val motion = hypot(sample.pose.offset - last.pose.offset, sample.pose.vertical - last.pose.vertical)
        val span = sample.time - chosen.first().time
        return (chosen.size == 2 && gap >= 66 && span >= 196 && motion >= 0.028) ||
            (gap >= 96 && motion >= 0.018 && (chosen.size < 2 || span >= 192))
    }

    private fun collect(angle: ViewAngle): List<StudyExposure> {
        val front = anchor ?: return emptyList()
        val chosen = mutableListOf<StudyExposure>()
        for (sample in samples) {
            if (sample.time < front.time || sample.signature in consumed) continue
            if (!qualifies(sample, angle, front.pose, chosen.isNotEmpty())) continue
            if (!separated(chosen, sample, angle != ViewAngle.FRONT)) continue
            val vector = sample.sides.direct
            if (front.sides.direct.similarity(vector) < TrialMatcher.REFERENCE ||
                chosen.any { it.sides.direct.similarity(vector) < TrialMatcher.REFERENCE }) continue
            chosen.add(sample)
            consumed.add(sample.signature)
            if (chosen.size == 3) break
        }
        return chosen
    }
}
