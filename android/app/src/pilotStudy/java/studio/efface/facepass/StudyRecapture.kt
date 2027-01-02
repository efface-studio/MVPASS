package studio.efface.facepass

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Resolve an uncertain mesh at other sensor crop scales. This is one observation,
 * never additional frames, and runs before any identity vector is available.
 */
internal object StudyRecapture {
    private val uncertain = setOf("geometry:length", "geometry:shape", "geometry:mesh")

    fun acquire(
        face: Face, limit: Int, compact: Boolean, probe: Boolean,
        measure: (side: Int, interpolate: Boolean) -> StudyOblique.Sample
    ): StudyOblique.Sample {
        val span = max(face.width, face.height)
        fun side(scale: Double) = minOf(limit, (span * scale).roundToInt())
        val original = side(if (compact) 2.5 else 2.0)
        val initial = try {
            return measure(original, compact)
        } catch (failed: Retry) {
            if (!probe || failed.reason !in uncertain) throw failed
            failed
        }

        // Preserve sensor support, sign and coordinates. Every successful crop
        // must pass the original mesh and projection checks independently.
        val sizes = listOf(1.5, 1.75, 2.25, 2.75).map(::side).distinct().filter {
            it != original && it >= 64
        }
        if (sizes.size < 2) throw initial
        val observations = sizes.mapNotNull { size ->
            try {
                measure(size, true)
            } catch (failed: Retry) {
                if (failed.reason !in uncertain) throw failed
                null
            }
        }
        if (observations.size < 2) throw initial

        // No voting away an outlier. If the grids agree, keep the observation
        // closest to all the others; do not synthesize intermediate landmarks.
        fun separation(a: Face, b: Face) = (0..4).maxOf { a.marks[it].distance(b.marks[it]) }
        fun distance(a: StudyOblique.Sample, b: StudyOblique.Sample) =
            max(separation(a.measured, b.measured), separation(a.aligned, b.aligned))
        for (a in observations) {
            if (!a.turn.isFinite() || a.turn * face.yaw >= 0 ||
                observations.any { b ->
                    abs(a.turn - b.turn) > 0.08 || distance(a, b) !in 0.0..(face.width * 0.06)
                }) throw Retry("changed")
        }
        return observations.minBy { a -> observations.sumOf { b -> distance(a, b) } }
    }
}
