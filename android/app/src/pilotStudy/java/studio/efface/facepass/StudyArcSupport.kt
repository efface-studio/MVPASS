package studio.efface.facepass

import kotlin.math.abs
import kotlin.math.sqrt

/**
 * Additional veto for a measured turn. No masked feature can contribute to
 * this review. A single reference image must support the whole track, in
 * every representation, together with that representation's unit centroid.
 */
internal object StudyArcSupport {
    private enum class Appearance { INTERIOR, CORRECTED_INTERIOR, UNCOVERED;
        fun cosine(a: StudyView, b: StudyView): Double {
            val oval = StudyCue.OVAL.similarity(a, b)
            if (this == INTERIOR) return oval
            val center = (oval + StudyCue.LIGHT.similarity(a, b)) / 2
            if (this == CORRECTED_INTERIOR) return center
            return (center + a.support(b)) / 2
        }
    }

    fun agrees(probes: List<StudyView>, reference: List<StudyView>): Boolean {
        if (probes.size != 3 || reference.size != 5 ||
            (probes + reference).any { it.regions == null || !it.turn.isFinite() }) return false
        if (probes.all { abs(it.turn) <= 0.18 }) return true
        if (reference.none { pose -> probes.all { it.turn * pose.turn > 0 } }) return false

        val available = BooleanArray(reference.size) { true }
        for (appearance in Appearance.entries) {
            val square = reference.sumOf { a -> reference.sumOf { b -> appearance.cosine(a, b) } }
            if (square !in 1e-9..25.001) return false
            val length = sqrt(square)
            val radius = length / reference.size
            // Preserve the enrollee-specific 4D angular envelope. No pooled
            // probe length is used to inflate weak individual measurements.
            val floor = (2 * radius * radius - 1).coerceIn(0.75, 1.0)
            val sum = DoubleArray(reference.size)
            for (probe in probes) {
                val row = DoubleArray(reference.size) { appearance.cosine(probe, reference[it]) }
                if (row.any { it !in -1.00001..1.00001 }) return false
                val centroid = (row.sum() / length).coerceIn(-1.0, 1.0)
                for (i in reference.indices) {
                    val vote = (centroid + row[i]) / 2
                    if (vote < floor - TrialMatcher.SEPARATION) available[i] = false
                    sum[i] += vote
                }
            }
            for (i in reference.indices) if (sum[i] / probes.size < floor) available[i] = false
            if (available.none { it }) return false
        }
        return true
    }
}
