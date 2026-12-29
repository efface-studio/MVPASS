package studio.efface.facepass

import kotlin.math.sqrt

/** These channels compare *the same exposures*. They are not additional frames. */
internal enum class StudyCue {
    PRIMARY, BROW, NOSE, EYES, OVAL, WIDE, SOFT, LIGHT, LIGHT_WIDE;

    fun similarity(a: StudyView, b: StudyView): Double {
        val left = requireNotNull(a.regions)
        val right = requireNotNull(b.regions)
        return when (this) {
            PRIMARY -> a.support(b)
            BROW -> cosine(left.brow, right.brow)
            NOSE -> cosine(left.nose, right.nose)
            EYES -> a.masked.similarity(b.masked)
            OVAL -> left.oval.similarity(right.oval)
            WIDE -> left.wide.similarity(right.wide)
            SOFT -> left.soft.similarity(right.soft)
            LIGHT -> left.corrected.similarity(right.corrected)
            LIGHT_WIDE -> left.correctedWide.similarity(right.correctedWide)
        }
    }

    private fun cosine(a: DoubleArray, b: DoubleArray): Double {
        require(a.size == b.size)
        var value = 0.0
        for (i in a.indices) value += a[i] * b[i]
        return value.coerceIn(-1.0, 1.0)
    }
}

internal class StudySamples(val views: List<StudyView>) {
    val originals = views.map { it.direct }
    private val norms = StudyCue.entries.map { cue ->
        val squared = views.sumOf { a -> views.sumOf { b -> cue.similarity(a, b) } }
        sqrt(squared.coerceAtLeast(0.0))
    }

    init { require(views.size in listOf(3, 5) && norms.all { it.isFinite() }) }

    fun length(cue: StudyCue): Double = norms[cue.ordinal] / views.size

    /** For one feature channel compare to the nearest actual pose and the
     * five-pose centroid. Aggregate the same pose across all probe frames. */
    fun scores(probes: StudySamples, cue: StudyCue): StudyScores {
        val refNorm = norms[cue.ordinal]
        val probeNorm = probes.norms[cue.ordinal]
        if (refNorm < 1e-6 || probeNorm < 1e-6) return StudyScores(0.0, DoubleArray(3))
        fun score(cosines: DoubleArray): Double {
            val center = (cosines.sum() / refNorm).coerceIn(-1.0, 1.0)
            return (center + cosines.max().coerceIn(-1.0, 1.0)) / 2
        }
        val sum = DoubleArray(views.size)
        val frames = DoubleArray(probes.views.size) { i ->
            val row = DoubleArray(views.size) { j -> cue.similarity(probes.views[i], views[j]) }
            for (j in row.indices) sum[j] += row[j]
            score(row)
        }
        for (j in sum.indices) sum[j] /= probeNorm
        return StudyScores(score(sum), frames)
    }
}

internal data class StudyScores(val pooled: Double, val frames: DoubleArray)

internal class StudySupport(val reference: StudySamples) {
    init {
        require(reference.views.size == 5 && reference.views.none { it.compact })
        require(TrialMatcher.consistent(reference.originals))
    }

    private val occlusion = listOf(StudyCue.EYES, StudyCue.WIDE, StudyCue.LIGHT_WIDE)
    private val angularFloor = reference.length(StudyCue.PRIMARY).let { (2 * it * it - 1).coerceIn(0.75, 1.0) }
    private val auxiliaryFloor = occlusion.map { reference.length(it).let { r -> r * r } }.average()

    fun compare(probes: StudySamples): StudyVote {
        require(probes.views.size == 3)
        val measures = StudyCue.entries.map { reference.scores(probes, it) }
        fun value(cue: StudyCue) = measures[cue.ordinal].pooled
        val primary = measures[StudyCue.PRIMARY.ordinal]
        val direct = DoubleArray(3) { i ->
            reference.originals.map { it.similarity(probes.originals[i]) }.sorted()[2]
        }
        val single = TrialMatcher.identify(probes.originals, listOf(reference.originals))
        val corroboration = (2 * primary.pooled + value(StudyCue.OVAL) +
            value(StudyCue.LIGHT) + value(StudyCue.LIGHT_WIDE)) / 5
        val auxiliary = occlusion.map(::value).average()
        val perFrame = DoubleArray(3) { i -> occlusion.map { measures[it.ordinal].frames[i] }.average() }
        // Upper-face changes can only use the auxiliary path with independently
        // supported views, a direct single-identity match and three stable frames.
        val contrast = minOf(value(StudyCue.BROW), value(StudyCue.NOSE))
        val useAuxiliary = contrast > 0 && contrast + TrialMatcher.SEPARATION < primary.pooled &&
            auxiliary >= maxOf(0.85, auxiliaryFloor) && auxiliary - primary.pooled > TrialMatcher.SEPARATION &&
            perFrame.min() >= 0.80 && value(StudyCue.LIGHT_WIDE) >= 0.85 && value(StudyCue.SOFT) >= 0.75
        val score = if (useAuxiliary) StudyScores(auxiliary,
            DoubleArray(3) { (primary.frames[it] + perFrame[it]) / 2 })
        else StudyScores(minOf(primary.pooled, corroboration), primary.frames)
        val minimum = if (useAuxiliary) maxOf(angularFloor, 0.85) else angularFloor
        return StudyVote(single.index == 0, direct, primary, score, minimum)
    }
}
