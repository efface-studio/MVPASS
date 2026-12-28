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

internal data class TrialDetail(val face: Face, val pose: TrialPose)

/** One fixed input per serial worker. Only the winning face reaches this stage. */
internal class TrialLandmarks(context: Context) : AutoCloseable {
    private val tile = ByteBuffer.allocateDirect(SIZE * SIZE * 4).order(ByteOrder.nativeOrder())
    private val blank = ByteArray(tile.capacity())
    private val task = run {
        val name = "face_landmarker.task"
        verifiedModel(context, name, BuildConfig.LANDMARK_SHA256)
        val options = FaceLandmarker.FaceLandmarkerOptions.builder()
            .setBaseOptions(BaseOptions.builder().setModelAssetPath(name).build())
            .setNumFaces(2)
            .setOutputFacialTransformationMatrixes(true)
            .build()
        FaceLandmarker.createFromOptions(context, options)
    }

    fun measure(source: TrialPixels, width: Int, height: Int, face: Face, pitch: Double): TrialDetail {
        val side = minOf(width, height, (max(face.width, face.height) * 1.66).roundToInt())
        if (side < 64) throw Retry("closer")
        val left = (face.center.x - side * 0.5).roundToInt().coerceIn(0, width - side)
        val top = (face.center.y - side * 0.5).roundToInt().coerceIn(0, height - side)
        try {
            tile.clear()
            for (y in 0 until SIZE) {
                val py = top + ((2 * y + 1) * side / (2 * SIZE))
                for (x in 0 until SIZE) {
                    val color = source.argb(left + ((2 * x + 1) * side / (2 * SIZE)), py)
                    // Android arm64 and x86_64 store this ABGR int as RGBA bytes.
                    tile.putInt((color and 0xff00ff00.toInt()) or
                        ((color and 255) shl 16) or ((color ushr 16) and 255))
                }
            }
            tile.flip()
            val result = ByteBufferImageBuilder(tile, SIZE, SIZE, MPImage.IMAGE_FORMAT_RGBA).build().use {
                task.detect(it)
            }
            val marks = result.faceLandmarks().singleOrNull() ?: throw Retry("landmarks")
            if (marks.size != 478) throw Retry("model")
            fun p(i: Int): Point {
                val point = marks[i]
                if (point.x() !in 0f..1f || point.y() !in 0f..1f) throw Retry("center")
                return Point(left + point.x().toDouble() * side, top + point.y().toDouble() * side)
            }
            fun center(i: Int, j: Int): Point {
                val a = p(i)
                val b = p(j)
                return Point((a.x + b.x) / 2, (a.y + b.y) / 2)
            }
            val a = center(33, 133)
            val b = center(362, 263)
            val features = listOf(a, b, p(1), p(61), p(291))
            if (a.distance(b) < 26) throw Retry("closer")
            // A crop can include a bystander. Require agreement with the independent
            // full-frame observations, in the same unmirrored coordinate system.
            if (features[2].distance(face.center) > face.width * 0.36 ||
                features.any { abs(it.x - face.center.x) > face.width * 0.58 ||
                    abs(it.y - face.center.y) > face.height * 0.58 }) throw Retry("changed")
            if (face.marks.size == 5) {
                if ((0..1).any { features[it].distance(face.marks[it]) > face.width * 0.14 } ||
                    a.distance(b) / checkNotNull(face.eyeSpan) !in 0.72..1.38) throw Retry("changed")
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
            val pose = TrialPose.measure(measured, pitch, p(195), eye(159, 145, 33, 133),
                eye(386, 374, 362, 263), opening(13, 14) / norm) ?: throw Retry("landmarks")
            val matrix = result.facialTransformationMatrixes().orElse(emptyList()).singleOrNull()
                ?: throw Retry("landmarks")
            if (matrix.size != 16 || !matrix.all { it.isFinite() }) throw Retry("landmarks")
            // The third column is the transformed facial normal. MediaPipe uses
            // column-major order and a vertical axis pointing upwards.
            val nx = matrix[8].toDouble()
            val ny = matrix[9].toDouble()
            val nz = matrix[10].toDouble()
            if (nz <= 0.0) throw Retry("landmarks")
            val meshPitch = Math.toDegrees(kotlin.math.atan2(-ny,kotlin.math.hypot(nx,nz)))
            val meshYaw = -Math.toDegrees(kotlin.math.atan2(nx,nz))
            fun belowEyes(q: Point) = (q.y - a.y) * dx - (q.x - a.x) * dy
            val centerRatio = belowEyes(features[2]) / belowEyes(center(13,14))
            val attitude = TrialAttitude(meshPitch,meshYaw,centerRatio)
            return TrialDetail(measured, pose.copy(attitude=attitude))
        } finally {
            tile.clear()
            tile.put(blank)
            tile.clear()
        }
    }

    override fun close() = task.close()
    private companion object { const val SIZE = 256 }
}
