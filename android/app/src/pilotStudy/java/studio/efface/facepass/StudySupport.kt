package studio.efface.facepass

import kotlin.math.sqrt

/** These channels compare *the same exposures*. They are not additional frames. */
internal enum class StudyCue {
    PRIMARY, BROW, NOSE, EYES, OVAL, WIDE, SOFT, LIGHT, LIGHT_WIDE, EYE_PAIR, STRIP, LOWER;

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
            EYE_PAIR -> a.maskedSupport(b)
            STRIP -> left.strip.similarity(right.strip)
            LOWER -> left.lower.similarity(right.lower)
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

    val usable = norms.all { it.isFinite() && it > 1e-6 } && views.all { view ->
        StudyCue.BROW.similarity(view, view) > 1e-6 && StudyCue.NOSE.similarity(view, view) > 1e-6
    }
    init { require(views.size == 3 || views.size == 5) }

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

/** Strong directional lighting can depress every masked view at once. The
 * corrected branch must independently agree and may never raise raw support. */
internal fun boundedSupport(
    raw: Double, contrast: Double, masked: Double,
    oval: Double, corrected: Double, maskedCorrected: Double
): Double {
    val lowContrast = contrast > 0 && contrast + TrialMatcher.SEPARATION < raw
    val depressed = masked + TrialMatcher.SEPARATION < raw
    val unmasked = minOf(raw, oval, corrected)
    val corroboration = when {
        lowContrast && maskedCorrected + TrialMatcher.SEPARATION < unmasked && unmasked >= 0.85 ->
            unmasked
        lowContrast && depressed && corrected >= 0.75 && oval >= 0.70 ->
            (2 * raw + corrected) / 3
        else -> (2 * raw + oval + corrected + maskedCorrected) / 5
    }
    return minOf(raw, corroboration)
}

internal class StudySupport(val reference: StudySamples) {
    init {
        require(reference.views.size == 5 && reference.views.none { it.compact })
        require(TrialMatcher.consistent(reference.originals))
    }

    private val occlusion = listOf(StudyCue.EYES, StudyCue.WIDE, StudyCue.LIGHT_WIDE)
    private val angularFloor = angularMinimum(StudyCue.PRIMARY)
    private val translucentFloor = angularMinimum(StudyCue.SOFT)
    private fun angularMinimum(cue: StudyCue): Double =
        reference.length(cue).let { (2 * it * it - 1).coerceIn(0.75, 1.0) }

    private val auxiliaryFloor = occlusion.map { reference.length(it).let { r -> r * r } }.average()
    private val directional = listOf(StudyCue.EYE_PAIR, StudyCue.STRIP, StudyCue.LOWER)
    private val directionalFloor = directional.map { reference.length(it).let { r -> r * r } }.average()

    /** When upper-face contrast has changed, require agreement of every
     * orientation-averaged support and a separate translucent observation.
     * A cutout alone, or a sample below the enrollment envelope, cannot vote.
     */
    private fun directionalSupport(
        contrast: Double, measures: List<StudyScores>, primary: StudyScores, broad: Double
    ): StudyScores? {
        if (contrast <= 0 || contrast + 2 * TrialMatcher.SEPARATION >= primary.pooled) return null
        val soft = measures[StudyCue.SOFT.ordinal]
        if (soft.pooled < 0.75) return null
        val scores = directional.map { measures[it.ordinal] }
        if (scores.any { it.pooled < 0.85 || it.frames.min() < 0.80 }) return null
        val combined = scores.map { it.pooled }.average()
        if (combined < directionalFloor || combined - primary.pooled <= TrialMatcher.SEPARATION) return null

        // Removing eye detail can make different faces look alike. Require support both
        // before and after illumination correction. If glare prevents that, the partly
        // visible face must satisfy its own angular limit and the six views together
        // must reach the average agreement of the corresponding enrollment views.
        val unmasked = minOf(primary.pooled, measures[StudyCue.LIGHT.ordinal].pooled)
        if (unmasked < 0.75 &&
            (soft.pooled < translucentFloor || combined + broad < directionalFloor + auxiliaryFloor)) return null
        return StudyScores(combined, DoubleArray(3) { i ->
            val average = scores.map { it.frames[i] }.average()
            (average + soft.frames[i]) / 2
        })
    }

    fun compare(probes: StudySamples): StudyVote {
        require(probes.views.size == 3)
        val measures = StudyCue.entries.map { reference.scores(probes, it) }
        fun value(cue: StudyCue) = measures[cue.ordinal].pooled
        val primary = measures[StudyCue.PRIMARY.ordinal]
        val direct = DoubleArray(3) { i ->
            reference.originals.map { it.similarity(probes.originals[i]) }.sorted()[2]
        }
        val single = TrialMatcher.identify(probes.originals, listOf(reference.originals))
        val auxiliary = occlusion.map(::value).average()
        val perFrame = DoubleArray(3) { i -> occlusion.map { measures[it.ordinal].frames[i] }.average() }
        // Upper-face changes can only use the auxiliary path with independently
        // supported views, a direct single-identity match and three stable frames.
        val contrast = minOf(value(StudyCue.BROW), value(StudyCue.NOSE))
        val useAuxiliary = contrast > 0 && contrast + TrialMatcher.SEPARATION < primary.pooled &&
            auxiliary >= maxOf(0.85, auxiliaryFloor) && auxiliary - primary.pooled > TrialMatcher.SEPARATION &&
            perFrame.min() >= 0.80 && value(StudyCue.LIGHT_WIDE) >= 0.85 && value(StudyCue.SOFT) >= 0.75
        val directionalScore = if (perFrame.min() >= 0.80)
            directionalSupport(contrast, measures, primary, auxiliary) else null
        val score = directionalScore ?: if (useAuxiliary) StudyScores(auxiliary,
            DoubleArray(3) { (primary.frames[it] + perFrame[it]) / 2 })
        else StudyScores(boundedSupport(primary.pooled, contrast, auxiliary,
            value(StudyCue.OVAL), value(StudyCue.LIGHT), value(StudyCue.LIGHT_WIDE)), primary.frames)
        val minimum = if (useAuxiliary || directionalScore != null) maxOf(angularFloor, 0.85) else angularFloor
        return StudyVote(single.index == 0, direct, primary, score, minimum)
    }
}
