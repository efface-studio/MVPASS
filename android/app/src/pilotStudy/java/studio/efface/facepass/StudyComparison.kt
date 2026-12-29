package studio.efface.facepass

import kotlin.math.abs
import kotlin.math.min
import kotlin.math.sqrt

/** Two orientations of one exposure are one observation, never two votes. */
internal data class StudyView(
    val direct: Vector, val mirrored: Vector, val center: Point, val width: Double,
    val compact: Boolean, val signature: Long
) {
    fun support(other: StudyView) =
        (direct.similarity(other.direct) + mirrored.similarity(other.mirrored)) / 2

    fun stable(other: StudyView): Boolean {
        val radius = min(width, other.width) * 0.35
        val minimum = if (compact || other.compact) 0.65 else TrialMatcher.REFERENCE
        return signature != other.signature && abs(width - other.width) <= radius &&
            center.distance(other.center) <= radius && direct.similarity(other.direct) >= minimum &&
            mirrored.similarity(other.mirrored) >= minimum
    }
}

internal data class StudyDecision(val result: TrialMatcher.Result, val scores: List<Double>)

/** No identity, distance or camera labels. Compute a pose centroid once per template. */
internal class StudyTemplate(views: List<StudyView>) {
    private val poses = views.toList()
    val originals = poses.map { it.direct }

    // Each observation represents a unit concatenation of direct and mirrored features.
    private val length = sqrt(poses.sumOf { a -> poses.sumOf { b -> a.support(b) } }) / poses.size

    init {
        require(poses.size == 5 && length.isFinite() && length > 0 && poses.none { it.compact })
        require(TrialMatcher.consistent(originals))
    }

    // Best corresponding pose and cosine against the unit centroid of all five poses.
    fun support(probe: StudyView): Double {
        val paired = poses.map { probe.support(it) }
        val centroid = (paired.average() / length).coerceIn(-1.0, 1.0)
        return (centroid + paired.max()) / 2
    }
}

/** Additional evidence in an independent evaluation, never an attendance decision. */
internal object StudyComparison {
    private const val SUPPORT = 0.75

    fun assess(probes: List<StudyView>, records: List<StudyTemplate>): StudyDecision {
        if (probes.size != 3) return StudyDecision(TrialMatcher.Result("incomplete"), emptyList())
        if (records.isEmpty()) return StudyDecision(TrialMatcher.Result("empty"), emptyList())
        require(records.size <= 32)
        val frames = probes.map { probe -> records.map { it.support(probe) } }
        val scores = records.indices.map { i -> frames.map { it[i] }.sorted()[1] }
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
