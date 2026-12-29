package studio.efface.facepass

import kotlin.math.abs
import kotlin.math.min
import kotlin.math.sqrt

/** All spatial bands and orientations of one exposure count as one observation. */
internal data class StudyView(
    val direct: Vector, val mirrored: Vector, val low: Vector, val lowMirrored: Vector,
    val center: Point, val width: Double,
    val compact: Boolean, val signature: Long
) {
    fun support(other: StudyView) =
        (direct.similarity(other.direct) + mirrored.similarity(other.mirrored) +
            low.similarity(other.low) + lowMirrored.similarity(other.lowMirrored)) / 4

    fun stable(other: StudyView): Boolean {
        val radius = min(width, other.width) * 0.35
        val minimum = if (compact || other.compact) 0.65 else TrialMatcher.REFERENCE
        return radius.isFinite() && radius > 0 && signature != other.signature && abs(width - other.width) <= radius &&
            center.distance(other.center) <= radius && direct.similarity(other.direct) >= minimum &&
            mirrored.similarity(other.mirrored) >= minimum && low.similarity(other.low) >= minimum &&
            lowMirrored.similarity(other.lowMirrored) >= minimum
    }
}

internal data class StudyDecision(val result: TrialMatcher.Result, val scores: List<Double>)

/** No identity, distance or camera labels. Compute a pose centroid once per template. */
internal class StudyTemplate(views: List<StudyView>) {
    private val poses = views.toList()
    val originals = poses.map { it.direct }

    // Unit concatenation of four equal-weight embeddings of the same exposure.
    private val length = sqrt(poses.sumOf { a -> poses.sumOf { b -> a.support(b) } }) / poses.size

    init {
        require(poses.size == 5 && length.isFinite() && length > 0 && poses.none { it.compact })
        require(TrialMatcher.consistent(originals))
    }

    // Best corresponding pose and cosine against the unit centroid of all five poses.
    private fun support(similarities: DoubleArray): Double {
        val centroid = (similarities.average() / length).coerceIn(-1.0, 1.0)
        return (centroid + similarities.max().coerceIn(-1.0, 1.0)) / 2
    }

    data class Evidence(val frames: DoubleArray, val visit: Double)

    fun evaluate(probes: List<StudyView>, norm: Double): Evidence {
        // Pool observations of the SAME pose before choosing the best one. The
        // norm of the visit sum is obtained from the unmodified unit vectors.
        val pooled = DoubleArray(poses.size)
        val frames = DoubleArray(probes.size) { i ->
            val scores = DoubleArray(poses.size) { j -> probes[i].support(poses[j]) }
            for (j in poses.indices) pooled[j] += scores[j]
            support(scores)
        }
        for (j in pooled.indices) pooled[j] /= norm
        return Evidence(frames, support(pooled))
    }
}

/** Additional evidence in an independent evaluation, never an attendance decision. */
internal object StudyComparison {
    private const val SUPPORT = 0.75

    fun assess(probes: List<StudyView>, records: List<StudyTemplate>): StudyDecision {
        if (probes.size != 3) return StudyDecision(TrialMatcher.Result("incomplete"), emptyList())
        if (records.isEmpty()) return StudyDecision(TrialMatcher.Result("empty"), emptyList())
        require(records.size <= 32)
        val norm = sqrt(probes.sumOf { a -> probes.sumOf { b -> a.support(b) } })
        if (!norm.isFinite() || norm <= 1e-12) {
            return StudyDecision(TrialMatcher.Result("changed"), List(records.size) { 0.0 })
        }
        val evidence = records.map { it.evaluate(probes, norm) }
        val frames = probes.indices.map { i -> evidence.map { it.frames[i] } }
        val scores = evidence.map { it.visit }
        fun reject(reason: String) = StudyDecision(TrialMatcher.Result(reason), scores)
        for (i in probes.indices) for (j in 0 until i) {
            if (!probes[i].stable(probes[j])) return reject("changed")
        }
        val best = scores.indices.maxBy { scores[it] }
        if (scores[best] < SUPPORT) {
            // A contradictory positive observation is not a confirmed rejection.
            return reject(if (frames.any { it.max() >= SUPPORT }) "ambiguous" else "unknown")
        }
        // Independent paired evidence may veto, never overrule the ordinary matcher.
        val result = TrialMatcher.identify(probes.map { it.direct }, records.map { it.originals })
        if (result.index != best) return reject("ambiguous")
        for (frame in frames) {
            if (frame[best] < SUPPORT - TrialMatcher.SEPARATION ||
                frame.indices.any { it != best && frame[best] - frame[it] < TrialMatcher.SEPARATION })
                return reject("ambiguous")
        }
        return StudyDecision(result, scores)
    }
}
