package studio.efface.facepass

import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.sqrt

internal class StudySides(val direct: Vector, val reflected: Vector) {
    fun similarity(other: StudySides): Double =
        (direct.similarity(other.direct) + reflected.similarity(other.reflected)) / 2
}

/** Transient derivatives of a validated crop. No raw frames or enrollment authority. */
internal class StudyRegions(
    val brow: DoubleArray, val nose: DoubleArray, val oval: Vector, val wide: Vector,
    val soft: Vector, val corrected: Vector, val correctedWide: Vector,
    val strip: StudySides, val lower: StudySides
) {
    fun clear() {
        brow.fill(0.0)
        nose.fill(0.0)
    }
}

/** Planar SFace pixels are 0..255 here. All illumination statistics and gradients
 * use the symmetric -1..1 interval; the same conversion is undone before inference.
 */
internal class StudyRegionSampler {
    private val input = FloatArray(PIXELS)
    private val corrected = FloatArray(PIXELS)
    private val gray = DoubleArray(SIDE * SIDE)
    private val oval = weights { x, y ->
        ((1.10 - hypot((x - 56) / 40.0, (y - 62) / 47.0)) * 5).coerceIn(0.0, 1.0)
    }
    private val wide = mask(14, 8, 36, 1.0)
    private val soft = mask(12, 5, 35, 0.5)
    private val normalized = mask(13, 8, 38, 1.0)
    private val strip = weights { _, y -> ((abs(y - 52) - 16) / 8.0).coerceIn(0.0, 1.0) }
    private val lower = weights { _, y -> ((y - 62) / 8.0).coerceIn(0.0, 1.0) }

    private fun weights(weight: (Int, Int) -> Double) =
        FloatArray(SIDE * SIDE) { i -> weight(i % SIDE, i / SIDE).toFloat() }

    private fun mask(height: Int, feather: Int, width: Int, strength: Double) = weights { x, y ->
        val offset = maxOf(abs(x - 56) - width, abs(y - 52) - height, 0)
        1.0 - strength * (1.0 - (offset.toDouble() / feather).coerceAtMost(1.0))
    }

    private fun window(source: FloatArray, opacity: FloatArray, embed: (FloatArray) -> Vector): Vector {
        for (plane in 0..2) {
            val start = plane * opacity.size
            for (i in opacity.indices) {
                input[start + i] = 127.5f + (source[start + i] - 127.5f) * opacity[i]
            }
        }
        return embed(input)
    }

    /** Use the already-consumed lighting buffer as reflection scratch. */
    private fun bothSides(band: FloatArray, opacity: FloatArray, embed: (FloatArray) -> Vector): StudySides {
        val direct = window(band, opacity, embed)
        for (y in 0 until SIDE * 3) for (x in 0 until SIDE) {
            corrected[y * SIDE + x] = input[(y + 1) * SIDE - 1 - x]
        }
        return StudySides(direct, embed(corrected))
    }

    private fun gradients(left: Int, top: Int, width: Int, height: Int): DoubleArray {
        val histogram = DoubleArray(width * height / 8)
        var n = 0
        var squared = 0.0
        for (y in top until top + height step 4) for (x in left until left + width step 4) {
            val i = y * SIDE + x
            val horizontal = gray[i + 3] - gray[i - 3]
            val vertical = gray[i + 3 * SIDE] - gray[i - 3 * SIDE]
            val length = sqrt(0.005 + horizontal * horizontal + vertical * vertical)
            val dx = horizontal / length
            val dy = vertical / length
            histogram[n++] = dx
            histogram[n++] = dy
            squared += dx * dx + dy * dy
        }
        val norm = sqrt(squared).coerceAtLeast(1e-6)
        for (i in histogram.indices) histogram[i] /= norm
        return histogram
    }

    private fun normalize(band: FloatArray) {
        val size = gray.size
        for (i in gray.indices) {
            val light = 0.3 * band[i] + 0.6 * band[size + i] + 0.1 * band[2 * size + i]
            gray[i] = light / 127.5 - 1.0
        }
        var sum = 0.0
        var squares = 0.0
        var n = 0
        for (y in 28..96 step 2) for (x in 24..88 step 2) {
            val value = gray[y * SIDE + x]
            sum += value
            squares += value * value
            n++
        }
        val mean = sum / n
        val sigma = sqrt((squares / n - mean * mean).coerceAtLeast(0.0001))
        val gain = (0.30 / sigma).coerceIn(0.75, 2.5)
        for (i in band.indices) {
            val value = (band[i] / 127.5 - 1.0 - mean) * gain + 0.05
            corrected[i] = ((value.coerceIn(-1.0, 1.0) + 1) * 127.5).toFloat()
        }
    }

    fun measure(band: FloatArray, embed: (FloatArray) -> Vector): StudyRegions {
        require(band.size == PIXELS)
        try {
            normalize(band)
            val ovalView = window(band, oval, embed)
            val wideView = window(band, wide, embed)
            val softView = window(band, soft, embed)
            val illumination = embed(corrected)
            val masked = window(corrected, normalized, embed)
            return StudyRegions(gradients(20, 32, 72, 28), gradients(32, 60, 48, 24),
                ovalView, wideView, softView, illumination, masked,
                bothSides(band, strip, embed), bothSides(band, lower, embed))
        } finally {
            input.fill(0f)
            corrected.fill(0f)
            gray.fill(0.0)
        }
    }
}
