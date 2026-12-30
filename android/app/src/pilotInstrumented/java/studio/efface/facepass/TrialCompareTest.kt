package studio.efface.facepass

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Paint
import android.graphics.RectF
import android.os.SystemClock
import com.google.android.gms.tasks.Tasks
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.facelandmarker.FaceLandmarker
import com.google.mlkit.vision.face.FaceDetection
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.sin

/** Compare tracking and extraction only. No probe can be used to open a session or submit attendance. */
class TrialCompareTest {
    private data class Scene(val w: Int, val h: Int, val span: Int, val count: Int = 1)
    private enum class Mode { MLKIT, FULL, CROP, SENSOR, REDUCED }
    private val scenes = listOf(Scene(1920, 1080, 93), Scene(1080, 1920, 132), Scene(2592, 1944, 132),
        Scene(1280, 720, 132), Scene(1920, 1080, 510), Scene(1920, 1080, 178, 3), Scene(1920, 1080, 178, 2))

    // Each MPImage owns this benchmark bitmap. Release it after all readers have finished.
    private fun detectFull(model: FaceLandmarker, bitmap: Bitmap, time: Long): List<Face> =
        BitmapImageBuilder(bitmap).build().use { input ->
            model.detectForVideo(input, time).faceLandmarks().map { nodes ->
                fun p(i: Int) = Point(nodes[i].x().toDouble() * bitmap.width, nodes[i].y().toDouble() * bitmap.height)
                fun mid(i: Int, j: Int) = Point((p(i).x + p(j).x) / 2, (p(i).y + p(j).y) / 2)
                val left = nodes.minOf { it.x() }.toDouble() * bitmap.width
                val right = nodes.maxOf { it.x() }.toDouble() * bitmap.width
                val top = nodes.minOf { it.y() }.toDouble() * bitmap.height
                val bottom = nodes.maxOf { it.y() }.toDouble() * bitmap.height
                Face(Point((left + right) / 2, (top + bottom) / 2), right - left, 0.0,
                    listOf(mid(33, 133), mid(362, 263), p(1), p(61), p(291)), bottom - top)
            }
        }

    private fun render(image: Bitmap, crop: Face, scene: Scene, frame: Int): Bitmap {
        val out = Bitmap.createBitmap(scene.w, scene.h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        canvas.drawColor(Color.rgb(120, 120, 120))
        val t = 0.1 * frame
        val ev = Math.pow(2.0, sin(t * 2) * 0.4).toFloat()
        val paint = Paint(Paint.FILTER_BITMAP_FLAG)
        paint.colorFilter = ColorMatrixColorFilter(ColorMatrix().apply { setScale(ev, ev, ev, 1f) })
        for (index in 0 until scene.count) {
            val ratio = if (scene.count == 3 && index > 0) 0.56 else 1.0
            val size = (scene.span * ratio / crop.width).toFloat()
            val sx = (if (scene.count == 1) 0.5 else listOf(0.49, 0.81, 0.17)[index]) + sin(t) * 0.06
            val x = (scene.w * sx - crop.center.x * size).toFloat()
            val y = (scene.h * (0.52 + 0.06 * cos(t * 2)) - crop.center.y * size).toFloat()
            val rect = RectF(x, y, x + size * image.width, y + size * image.height)
            canvas.save()
            if (scene.count > 1) {
                val half = (scene.span * ratio).toFloat()
                val center = (scene.w * sx).toFloat()
                canvas.clipRect(center - half, 0f, center + half, scene.h.toFloat())
            }
            canvas.drawBitmap(image, null, rect, paint)
            canvas.restore()
        }
        return out
    }

    // Sample the first visible face without consulting pose, PAD, progress or match scores.
    // Move/relight the same image. Starting a challenge is allowed, completing it is not.
    private fun firstVisible(file: String, detector: com.google.mlkit.vision.face.FaceDetector): Pair<Bitmap,Face> {
        Replay.runner.context.assets.openFd(file).use { stream ->
            val reader = android.media.MediaMetadataRetriever()
            try {
                reader.setDataSource(stream.fileDescriptor, stream.startOffset, stream.length)
                val count = checkNotNull(reader.extractMetadata(
                    android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_FRAME_COUNT)).toInt()
                for (i in 0 until count step 6) {
                    val frame = reader.getFrameAtIndex(i) ?: continue
                    val found = Tasks.await(detector.process(Replay.input(frame))).singleOrNull()
                    if (found != null) {
                        Replay.report("INPUT $file frame=$i")
                        return frame to found.toFace()
                    }
                    frame.recycle()
                }
            } finally { reader.release() }
        }
        error("No input face in $file")
    }

    @Test fun frontPreparation() {
        val cases = listOf(Scene(1920,1080,93), Scene(1920,1080,132),
            Scene(2592,1944,132), Scene(1920,1080,510))
        FaceDetection.getClient(kioskDetectorOptions()).use { detector ->
            for (file in listOf("scan.mp4","enroll.mp4","portrait-960.mp4","portrait.jpg","check-in.webp")) {
                val (image, original) = if (file.endsWith(".mp4")) firstVisible(file, detector) else {
                    val photo = Replay.image(file)
                    photo to Tasks.await(detector.process(Replay.input(photo))).single().toFace()
                }
                try {
                    for (scene in cases) {
                        val data = CameraFixture(scene.w, scene.h)
                        val reasons = mutableMapOf<String,Int>()
                        var moved = -1
                        var ready = -1
                        var blocked = false
                        TrialCamera(Replay.context, true, emptyList(), detector).use { camera ->
                            for (i in 0 until 20) {
                                val frame = render(image, original, scene, i)
                                try { data.update(frame) } finally { frame.recycle() }
                                val result = camera.process(data.input(), data.source, scene.w, scene.h, 100L * i)
                                assertTrue(result.samples.isEmpty() && result.match == null)
                                assertTrue(result.boxes.none { it.state == "green" })
                                if (moved < 0 && result.frontSamples > 0) moved = i
                                assertTrue(result.light == null)
                                if (ready < 0 && result.preparation == null) {
                                    ready = i
                                }
                                if (ready < 0) reasons[result.message] = (reasons[result.message] ?: 0) + 1
                                if (result.failure != null) {
                                    blocked = result.failure == "presentation"
                                    break
                                }
                            }
                        }
                        Replay.report("PREP $file ${scene.w} ${scene.span} movement=$moved cue=$ready hints=$reasons")
                        // The front-facing, closed-mouth controls must progress regardless of size.
                        // Side views and open mouths must not enter the sweep. A still may fail PAD earlier.
                        val neutral = file == "scan.mp4" || file == "portrait-960.mp4"
                        if (neutral) assertTrue("Front capture stalled: $file $scene", (moved >= 0 && ready >= moved) || blocked)
                        else assertTrue("Unexpected frontal baseline: $file $scene", ready < 0)
                    }
                } finally { image.recycle() }
            }
        }
    }

    @Test fun assess() {
        val context = Replay.context
        val detector = FaceDetection.getClient(kioskDetectorOptions())
        val inputs = TrialInputs()
        val faces = listOf("portrait.jpg", "check-in.webp")
        val arguments = androidx.test.platform.app.InstrumentationRegistry.getArguments()
        val repeats = arguments.getString("frames")?.toInt() ?: 60
        val edge = arguments.getString("limit")?.toInt()
        val span = arguments.getString("span")?.toInt()
        val modes = if (edge != null) listOf(Mode.SENSOR, Mode.REDUCED) else listOf(Mode.MLKIT, Mode.CROP, Mode.FULL)
        require(repeats in 3..120)
        require(span == null || scenes.any { it.span == span })
        try {
            TrialModels(context).use { models ->
                TrialLandmarks(context).use { mesh ->
                    for (file in faces) {
                        val image = Replay.image(file)
                        val original = Tasks.await(detector.process(Replay.input(image))).single().toFace()
                        for (scene in scenes.filter {
                            (it.count == 1 || file == faces.first()) && (span == null || it.span == span)
                        }) {
                            val full = FaceLandmarker.createFromOptions(context,
                                FaceLandmarker.FaceLandmarkerOptions.builder()
                                    .setBaseOptions(BaseOptions.builder().setModelAssetPath("face_landmarker.task").build())
                                    .setRunningMode(RunningMode.VIDEO).setNumFaces(4).build())
                            try {
                                val data = edge?.let { CameraFixture(scene.w, scene.h) }
                                val locator = edge?.let { TrialLocator(scene.w,scene.h,it) }
                                val pixels = IntArray(if (edge == null) scene.w * scene.h else 0)
                                val source = data?.source ?: TrialPixels { x, y -> pixels[y * scene.w + x] }
                                val stats = modes.associateWith { Report() }
                                for (i in 0 until repeats) {
                                    val frame = render(image, original, scene, i)
                                    if (data == null) frame.getPixels(pixels, 0, scene.w, 0, 0, scene.w, scene.h)
                                    else data.update(frame)
                                    val order = if (i % 2 == 0) modes else listOf(modes[1],modes[0]) + modes.drop(2)
                                    for (mode in order) {
                                        val result = stats.getValue(mode)
                                        val start = SystemClock.elapsedRealtimeNanos()
                                        try {
                                            val detections = if (mode == Mode.FULL) null
                                                else detector.locate(data?.input() ?: Replay.input(frame), source,
                                                    if (mode == Mode.REDUCED) locator else null)
                                            val found = detections?.map { it.face } ?: detectFull(full, frame, i * 1000L / 30)
                                            if (found.size > 1) result.crowd++
                                            val selected = foreground(found) ?: continue
                                            result.detected++
                                            val winner = found[selected]
                                            if (scene.count == 3) {
                                                val expected = (0.49 + sin(0.1 * i) * 0.06) * scene.w
                                                assertTrue("selected bystander", kotlin.math.abs(winner.center.x - expected) < scene.span)
                                            }
                                            val measured = if (mode !in listOf(Mode.MLKIT, Mode.FULL)) {
                                                val pitch = checkNotNull(detections)[selected].pitch
                                                val detail = mesh.measure(source, scene.w, scene.h, winner, pitch)
                                                if (detail.pose.restHint == null) result.rest++
                                                detail.face
                                            } else winner
                                            if (measured.marks.size != 5) continue
                                            inputs.aligned(source, scene.w, scene.h, measured, true)
                                            val feature = models.embed(inputs.rgb)
                                            result.features++
                                            if (result.reference == null) result.reference = feature
                                            if (feature.similarity(checkNotNull(result.reference)) >= TrialMatcher.REFERENCE)
                                                result.consistent++
                                            inputs.presentation(source, scene.w, scene.h, winner)
                                            models.assess(inputs.bgr)
                                        } catch (retry: Retry) {
                                            if (retry.reason == "model") throw retry
                                            result.rejected++
                                            result.reasons[retry.reason] = (result.reasons[retry.reason] ?: 0) + 1
                                        } finally {
                                            val cost = (SystemClock.elapsedRealtimeNanos() - start) / 1e6
                                            if (i != 0) result.ms.add(cost)
                                            inputs.clear()
                                        }
                                    }
                                    if (!frame.isRecycled) frame.recycle()
                                }
                                for ((mode, r) in stats) {
                                    val p95 = r.ms.sorted()[ceil(0.95 * r.ms.size).toInt() - 1]
                                    Replay.report(String.format(Locale.ROOT, "%s,%s,%d,%d,%d,%d,%d,%d,%d,%d,%d,%d,%d,%.2f,%.2f",
                                        mode.name, file, scene.w, scene.h, scene.span, scene.count, repeats, r.detected, r.crowd,
                                        r.features, r.consistent, r.rest, r.rejected, r.ms.average(), p95))
                                    if (scene.count == 2) assertTrue("tied foreground", r.detected == 0 && r.features == 0)
                                    if (mode == Mode.REDUCED && scene.count == 3)
                                        assertTrue("missing foreground", r.crowd > 0 && r.features > 0)
                                    if (r.rejected > 0) Replay.report("reject $mode ${scene.span} ${r.reasons}")
                                }
                            } finally { full.close() }
                        }
                        image.recycle()
                    }
                }
            }
        } finally { detector.close() }
    }

    private class Report {
        var detected = 0
        var features = 0
        var consistent = 0
        var rest = 0
        var crowd = 0
        var rejected = 0
        val reasons = mutableMapOf<String,Int>()
        var reference: Vector? = null
        val ms = mutableListOf<Double>()
    }
}
