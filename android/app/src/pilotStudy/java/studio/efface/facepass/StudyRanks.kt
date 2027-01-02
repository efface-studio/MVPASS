package studio.efface.facepass

import kotlin.math.acos

/** Independent 1:N study. The original whole-gallery decision is returned
 * separately even when it disagrees with this experiment. */
internal data class StudyVote(
    val single: Boolean, val direct: DoubleArray, val primary: StudyScores,
    val score: StudyScores, val minimum: Double
) {
    fun leads(other: StudyVote): Boolean {
        fun ahead(a: Double, b: Double) = a - b >= TrialMatcher.SEPARATION
        return ahead(primary.pooled, other.primary.pooled) && ahead(score.pooled, other.score.pooled) &&
            direct.indices.all { i -> ahead(direct[i], other.direct[i]) &&
                ahead(primary.frames[i], other.primary.frames[i]) &&
                ahead(score.frames[i], other.score.frames[i]) }
    }
}

internal data class StudyOutcomes(val primary: StudyDecision, val original: StudyDecision)

internal object StudyRanks {
    fun decide(votes: List<StudyVote>, original: TrialMatcher.Result): StudyDecision {
        val scores = votes.map { it.score.pooled }
        fun held(reason: String) = StudyDecision(TrialMatcher.Result(reason), scores)
        if (votes.isEmpty()) return held("empty")
        if (original.reason == "changed") return held("changed")
        val possible = votes.indices.filter { votes[it].score.pooled >= votes[it].minimum }
        if (possible.isEmpty()) {
            val isolated = votes.any { v -> v.score.frames.any { it >= v.minimum } }
            return held(if (isolated) "ambiguous" else "unknown")
        }
        val best = possible.singleOrNull() ?: return held("ambiguous")
        val selected = votes[best]
        if (!selected.single || original.index?.let { it != best } == true ||
            selected.score.frames.min() < selected.minimum - TrialMatcher.SEPARATION ||
            votes.indices.any { it != best && !selected.leads(votes[it]) }) return held("ambiguous")
        return StudyDecision(TrialMatcher.Result("match", best), scores)
    }
}

internal class StudyVisit(private val probes: List<StudyView>) {
    private val samples = if (probes.size == 3) StudySamples(probes) else null
    private val votes = mutableMapOf<StudySupport, StudyVote>()
    private val regional = listOf(StudyCue.OVAL, StudyCue.SOFT, StudyCue.WIDE, StudyCue.LIGHT, StudyCue.LIGHT_WIDE)
    private val stable = stableTrack(probes) && probes.indices.all { i ->
        (0 until i).all { j ->
            val a = probes[i]
            val b = probes[j]
            val floor = if (a.compact || b.compact) 0.65 else TrialMatcher.REFERENCE
            a.stable(b) && regional.all { it.similarity(a, b) >= floor } &&
                StudyCue.STRIP.similarity(a, b) >= floor && StudyCue.LOWER.similarity(a, b) >= floor
        }
    }

    // Fast rejection for negative controls only. This uses the same test
    // as compare(), including every pair of the mixed track.
    fun stableObservations(): Boolean = stable

    // A visit consists of three distinct, nearby observations. Even a crop which
    // resembles the same reference must also agree with both adjacent observations.
    // Each exposure contributes once to the original and once to the regional mean.
    private fun stableTrack(views: List<StudyView>): Boolean {
        if (views.size != 3) return false
        val pairs = DoubleArray(3)
        var k = 0
        for (i in 1 until views.size) for (j in 0 until i) {
            val a = views[i]
            val b = views[j]
            val extra = (regional.sumOf { it.similarity(a, b) } + a.maskedSupport(b)) / (regional.size + 1)
            pairs[k++] = (a.support(b) + extra) / 2
        }
        if (pairs.any { !it.isFinite() || it < 0.80 }) return false
        val greatest = acos(pairs.min().coerceAtMost(1.0))
        val least = acos(pairs.max().coerceAtMost(1.0))
        return greatest - least <= Math.toRadians(10.0)
    }

    fun compare(gallery: List<StudySupport>): StudyOutcomes {
        val unavailable = when {
            samples == null -> "incomplete"
            gallery.isEmpty() -> "empty"
            else -> null
        }
        if (unavailable != null) {
            val result = StudyDecision(TrialMatcher.Result(unavailable), emptyList())
            return StudyOutcomes(result, result)
        }
        require(gallery.size <= 32)
        val observations = checkNotNull(samples)
        val direct = TrialMatcher.identify(observations.originals, gallery.map { it.reference.originals })
        val memberships = gallery.map { support -> votes.getOrPut(support) { support.compare(observations) } }
        val original = StudyDecision(direct, memberships.map { it.direct.sorted()[1] })
        val study = if (!stable || !observations.usable || gallery.any { !it.reference.usable }) {
            StudyDecision(TrialMatcher.Result("changed"), memberships.map { it.score.pooled })
        } else StudyRanks.decide(memberships, direct)
        return StudyOutcomes(study, original)
    }
}
