package studio.efface.facepass

import android.graphics.Bitmap
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.FaceDetector
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Isolated camera study only. Use a second ML Kit detection on a sensor-resolution crop
 * and an independent dense landmark fit. Neither changes the original field of view,
 * the recorded width, nor the coordinates used for the presentation score.
 */
internal object StudyDetail {
    private fun supports(face: Face): Boolean {
        if (face.marks.size != 5) return false
        val eyes = face.eyeSpan ?: return false
        // Individual compact measurements are provisional. All three must be present,
        // distinct, spatially consistent and pass both orientations in StudyComparison.
        // Bound interpolation on the SFace eye axis in actual sensor coordinates.
        return face.width >= 40 && eyes / face.width in 0.20..0.65 &&
            eyes * 2.5 >= 35.24 && eyes * eyes * 3 >= 26 * 26
    }

    private data class Crop(val x: Int, val y: Int, val side: Int, val detection: TrialDetection)

    private fun search(
        detector: FaceDetector, source: TrialPixels, face: Face, w: Int, h: Int, side: Int
    ): Crop? {
        val x0 = (face.center.x - side * 0.5).roundToInt().coerceIn(0, w - side)
        val y0 = (face.center.y - side * 0.5).roundToInt().coerceIn(0, h - side)
        val pixels = IntArray(side * side) { source.argb(x0 + it % side, y0 + it / side) }
        val tile = try {
            Bitmap.createBitmap(pixels, side, side, Bitmap.Config.ARGB_8888)
        } finally { pixels.fill(0) }
        val found = try {
            val local = detector.locate(InputImage.fromBitmap(tile, 0), source, null)
            if (local.isNotEmpty()) local else {
                // A second search scale may expose landmarks missed by the detector.
                // Convert back to native units before ANY size or geometry test.
                val zoom = Bitmap.createScaledBitmap(tile, side * 2, side * 2, true)
                try {
                    fun native(p: Point) = Point(p.x / 2, p.y / 2)
                    detector.locate(InputImage.fromBitmap(zoom, 0), source, null).map { d ->
                        val f = d.face
                        d.copy(face = f.copy(center = native(f.center), width = f.width / 2,
                            height = f.height / 2, marks = f.marks.map(::native)))
                    }
                } finally { zoom.recycle() }
            }
        } finally { tile.recycle() }
        if (found.isEmpty()) return null
        if (found.size != 1) throw Retry("crowd")
        return Crop(x0, y0, side, found.single())
    }

    fun refined(
        detector: FaceDetector, mesh: TrialLandmarks, inputs: TrialInputs, source: TrialPixels,
        w: Int, h: Int, initial: TrialDetection, profile: StudyOblique? = null
    ): StudyOblique.Sample {
        val face = initial.face
        if (!supports(face)) throw Retry("closer")
        // Change context only if the detector saw nobody. A crowd, conflicting
        // landmarks or failed geometry cannot advance to another crop.
        val span = maxOf(face.width, face.height)
        val sides = listOf(3, 5, 2).map { scale ->
            minOf(w, h, minOf(640, maxOf(160, ceil(span * scale).toInt())))
        }.distinct()
        val (x0, y0, side, nearby) = sides.firstNotNullOfOrNull {
            search(detector, source, face, w, h, it)
        } ?: throw Retry("landmarks")
        val crop = nearby.face
        if (!supports(crop)) throw Retry("closer")
        fun restore(point: Point) = Point(point.x + x0, point.y + y0)
        val width = min(face.width, crop.width)
        if (abs(face.width - crop.width) > width * 0.24 ||
            face.center.distance(restore(crop.center)) > width * 0.18 ||
            abs(face.yaw - crop.yaw) > 16 || abs(initial.pitch - nearby.pitch) > 16 ||
            face.marks.indices.any { face.marks[it].distance(restore(crop.marks[it])) > width * 0.12 })
            throw Retry("changed")

        // Mesh fitting and final warping share a half-pixel sampling grid. Compensate
        // for the scale before checking landmark agreement and native pixel support.
        fun scale(point: Point) = Point(point.x * 2, point.y * 2)
        val measured = crop.copy(center = scale(crop.center), width = 2 * crop.width,
            marks = crop.marks.map(::scale), height = 2 * crop.height)
        val patch = NativePatch(source, x0, y0, side)
        val detail = StudyOblique.capture(
            mesh, profile, patch, side * 2, side * 2, measured, nearby.pitch, compact = true, probe = true
        )
        val marks = detail.measured.marks.map { Point(it.x / 2, it.y / 2) }
        if (!supports(crop.copy(marks = marks))) throw Retry("closer")
        if ((0..1).any { marks[it].distance(crop.marks[it]) > width * 0.14 ||
                restore(marks[it]).distance(face.marks[it]) > width * 0.14 })
            throw Retry("changed")
        inputs.aligned(patch, side * 2, side * 2, detail.aligned, false)
        return detail
    }

    // Interpolate only the fractional sensor positions touched by alignment. The
    // bounded cubic kernel leaves integer samples untouched and prevents ringing.
    private class NativePatch(
        private val source: TrialPixels, private val left: Int, private val top: Int, private val size: Int
    ) : TrialPixels {
        private fun sample(x: Int, y: Int) =
            source.argb(left + x.coerceIn(0, size - 1), top + y.coerceIn(0, size - 1))

        private fun mid(a: Int, b: Int, c: Int, d: Int): Int {
            var color = 0xff000000.toInt()
            for (shift in 0..16 step 8) {
                val v = (b ushr shift) and 255
                val w = (c ushr shift) and 255
                val value = (9 * (v + w) - ((a ushr shift) and 255) - ((d ushr shift) and 255) + 8) shr 4
                color = color or (value.coerceIn(min(v, w), maxOf(v, w)) shl shift)
            }
            return color
        }

        private fun row(x: Int, y: Int): Int {
            val i = x / 2
            if (x % 2 == 0) return sample(i, y)
            return mid(sample(i - 1, y), sample(i, y), sample(i + 1, y), sample(i + 2, y))
        }

        override fun argb(x: Int, y: Int): Int {
            val j = y / 2
            if (y % 2 == 0) return row(x, j)
            return mid(row(x, j - 1), row(x, j), row(x, j + 1), row(x, j + 2))
        }
    }
}
