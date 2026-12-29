package studio.efface.facepass

import android.content.Context
import com.google.mediapipe.framework.image.ByteBufferImageBuilder
import com.google.mediapipe.framework.image.MPImage
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.vision.facelandmarker.FaceLandmarker
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Separate test-only mesh reader. Compact captures still require agreement
 * with both the full field and the independent detector on the native crop. */
internal class StudyOblique(private val context: Context) : AutoCloseable {
    data class Sample(val measured: Face, val aligned: Face, val resting: Boolean) {
        /** Signed turn of the measured tip, never inferred from the requested pose. */
        val turn: Double get() {
            val (a, b, tip) = measured.marks
            val dx = b.x - a.x
            val dy = b.y - a.y
            return ((tip.x - a.x) * dx + (tip.y - a.y) * dy) / (dx * dx + dy * dy) - 0.5
        }
    }

    companion object {
        private const val SIZE = 256

        fun capture(
            mesh: TrialLandmarks, profile: StudyOblique?, source: TrialPixels, w: Int, h: Int,
            face: Face, pitch: Double, compact: Boolean = false
        ): Sample {
            if (profile == null) {
                val detail = mesh.measure(source, w, h, face, pitch)
                return Sample(detail.face, detail.face, detail.pose.restHint == null)
            }
            return profile.measure(source, w, h, face, pitch, compact)
        }
    }

    private val tile = ByteBuffer.allocateDirect(SIZE * SIZE * 4).order(ByteOrder.nativeOrder())
    private val blank = ByteArray(tile.capacity())
    private val reader = lazy(LazyThreadSafetyMode.NONE) {
        val name = "face_landmarker.task"
        verifiedModel(context, name, BuildConfig.LANDMARK_SHA256)
        val options = FaceLandmarker.FaceLandmarkerOptions.builder()
            .setBaseOptions(BaseOptions.builder().setModelAssetPath(name).build())
            .setNumFaces(2)
            .setOutputFacialTransformationMatrixes(true)
            .build()
        FaceLandmarker.createFromOptions(context, options)
    }

    /** Compact patches share a native half-pixel lattice. Retain the
     * fractional sampling phase when resizing it to the fixed mesh tile. */
    private fun interpolate(
        source: TrialPixels, left: Int, top: Int, side: Int, col: Int, row: Int
    ): Int {
        val scale = 2 * SIZE
        val u = ((2 * col + 1) * side - SIZE).coerceIn(0, (side - 1) * scale)
        val v = ((2 * row + 1) * side - SIZE).coerceIn(0, (side - 1) * scale)
        val x = minOf(u / scale, side - 2)
        val y = minOf(v / scale, side - 2)
        val dx = u - x * scale
        val dy = v - y * scale
        val a = source.argb(left + x, top + y)
        val b = source.argb(left + x + 1, top + y)
        val c = source.argb(left + x, top + y + 1)
        val d = source.argb(left + x + 1, top + y + 1)
        var color = 0xff000000.toInt()
        for (shift in 0..16 step 8) {
            val upper = ((a ushr shift) and 255) * (scale - dx) + ((b ushr shift) and 255) * dx
            val lower = ((c ushr shift) and 255) * (scale - dx) + ((d ushr shift) and 255) * dx
            val channel = (upper * (scale - dy) + lower * dy + scale * scale / 2) / (scale * scale)
            color = color or (channel shl shift)
        }
        return color
    }

    private fun measure(
        source: TrialPixels, width: Int, height: Int, face: Face, pitch: Double, compact: Boolean
    ): Sample {
        val contextRatio = if (compact) 2.5 else 2.0
        val side = minOf(width, height, (max(face.width, face.height) * contextRatio).roundToInt())
        if (side < 64) throw Retry("closer")
        val left = (face.center.x - side * 0.5).roundToInt().coerceIn(0, width - side)
        val top = (face.center.y - side * 0.5).roundToInt().coerceIn(0, height - side)
        // Map either side to the same mesh convention. Restore all marks and
        // rotations before checking them against the unmirrored ML Kit box.
        val flipped = face.yaw < 0
        try {
            tile.clear()
            for (y in 0 until SIZE) {
                val py = top + ((2 * y + 1) * side / (2 * SIZE))
                for (x in 0 until SIZE) {
                    val col = if (flipped) SIZE - 1 - x else x
                    val color = if (compact) interpolate(source, left, top, side, col, y)
                        else source.argb(left + ((2 * col + 1) * side / (2 * SIZE)), py)
                    // Android arm64 and x86_64 store this ABGR int as RGBA bytes.
                    tile.putInt((color and 0xff00ff00.toInt()) or
                        ((color and 255) shl 16) or ((color ushr 16) and 255))
                }
            }
            tile.flip()
            val result = ByteBufferImageBuilder(tile, SIZE, SIZE, MPImage.IMAGE_FORMAT_RGBA).build().use {
                reader.value.detect(it)
            }
            if (result.faceLandmarks().size > 1) throw Retry("crowd")
            val marks = result.faceLandmarks().singleOrNull() ?: throw Retry("geometry:mesh")
            if (marks.size != 478) throw Retry("model")
            fun p(i: Int): Point {
                val point = marks[i]
                if (point.x() !in 0f..1f || point.y() !in 0f..1f) throw Retry("center")
                val x = if (flipped) 1.0 - point.x().toDouble() else point.x().toDouble()
                return Point(left + x * side, top + point.y().toDouble() * side)
            }
            fun center(i: Int, j: Int): Point {
                val a = p(i)
                val b = p(j)
                return Point((a.x + b.x) / 2, (a.y + b.y) / 2)
            }
            val a = if (flipped) center(362, 263) else center(33, 133)
            val b = if (flipped) center(33, 133) else center(362, 263)
            val features = listOf(a, b, p(1), p(if (flipped) 291 else 61), p(if (flipped) 61 else 291))
            if (a.distance(b) < 26) throw Retry("closer")
            // A crop can include a bystander. Require agreement with the independent
            // full-frame observations, in the same unmirrored coordinate system.
            if (features[2].distance(face.center) > face.width * 0.36 ||
                features.any { abs(it.x - face.center.x) > face.width * 0.58 ||
                    abs(it.y - face.center.y) > face.height * 0.58 }) throw Retry("changed")
            if (face.marks.size == 5) {
                if ((0..1).any { features[it].distance(face.marks[it]) > face.width * 0.14 })
                    throw Retry("coordinate:eye")
                if (a.distance(b) / checkNotNull(face.eyeSpan) !in 0.72..1.38)
                    throw Retry("coordinate:span")
            } else throw Retry("landmarks")
            val dx = b.x - a.x
            val dy = b.y - a.y
            val norm = dx * dx + dy * dy
            fun opening(upper: Int, lower: Int): Double {
                val t = p(upper)
                val d = p(lower)
                return abs((d.y - t.y) * dx - (d.x - t.x) * dy)
            }
            fun eye(upper: Int, lower: Int, l: Int, r: Int): Double {
                val x = p(l)
                val y = p(r)
                val span = abs((y.x - x.x) * dx + (y.y - x.y) * dy)
                if (span < norm * 0.10) throw Retry("landmarks")
                return opening(upper, lower) / span
            }
            val measured = face.copy(marks = features)
            val matrix = result.facialTransformationMatrixes().orElse(emptyList()).singleOrNull()
                ?: throw Retry("landmarks")
            if (matrix.size != 16 || !matrix.all { it.isFinite() }) throw Retry("landmarks")
            // The third column is the transformed facial normal. MediaPipe uses
            // column-major order and a vertical axis pointing upwards.
            val nx = if (flipped) -matrix[8].toDouble() else matrix[8].toDouble()
            val ny = matrix[9].toDouble()
            val nz = matrix[10].toDouble()
            if (nz <= 0.0) throw Retry("landmarks")
            val meshPitch = Math.toDegrees(kotlin.math.atan2(-ny,kotlin.math.hypot(nx,nz)))
            val meshYaw = -Math.toDegrees(kotlin.math.atan2(nx,nz))
            if (features.any { it.x !in 0.0..(width - 1.0) || it.y !in 0.0..(height - 1.0) })
                throw Retry("center")
            val bridge = p(195)
            val eye1 = eye(159, 145, 33, 133)
            val eye2 = eye(386, 374, 362, 263)
            val gap = opening(13, 14) / norm
            val plain = TrialPose.measure(measured, pitch, bridge, eye1, eye2, gap)
            if (plain != null && abs(plain.offset) <= 0.32) return Sample(measured, measured, false)
            val aligned = StudyProjection.fit(StudyProjection.Mesh(
                measured, pitch, bridge, eye1, eye2, gap, meshYaw, meshPitch
            ), plain)
            return Sample(measured, aligned, false)
        } finally {
            tile.clear()
            tile.put(blank)
            tile.clear()
        }
    }

    override fun close() {
        if (reader.isInitialized()) reader.value.close()
    }
}
