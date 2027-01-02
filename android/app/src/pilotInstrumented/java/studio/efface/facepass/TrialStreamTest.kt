package studio.efface.facepass

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.media.MediaMetadataRetriever
import android.os.Debug
import android.os.SystemClock
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.FaceDetection
import java.nio.ByteBuffer
import java.util.Locale
import kotlin.math.ceil
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Camera-format input, original planes for alignment and PAD. Setup is outside the timed section. */
internal class CameraFixture(val w: Int, val h: Int) {
    private val frame = ByteArray(w * h * 3 / 2)
    private val pixels = IntArray(w * h)
    private val bytes = ByteBuffer.wrap(frame)
    private fun plane(start: Int, step: Int) = TrialYuv.Plane(bytes.duplicate().apply { position(start) }, w, step)
    val source = TrialYuv(w, h, 0, plane(0, 1), plane(w * h + 1, 2), plane(w * h, 2))
    fun input() = InputImage.fromByteArray(frame, w, h, 0, InputImage.IMAGE_FORMAT_NV21)

    fun update(bitmap: Bitmap) {
        require(bitmap.width == w && bitmap.height == h && w % 2 == 0 && h % 2 == 0)
        bitmap.getPixels(pixels, 0, w, 0, 0, w, h)
        var uv = w * h
        for (row in 0 until h) for (col in 0 until w) {
            val i = row * w + col
            val rgb = pixels[i]
            val r = (rgb ushr 16) and 255
            val g = (rgb ushr 8) and 255
            val b = rgb and 255
            frame[i] = (((66 * r + 129 * g + 25 * b + 128) shr 8) + 16).toByte()
            if ((row or col) and 1 == 0) {
                frame[uv++] = (((112 * r - 94 * g - 18 * b + 128) shr 8) + 128).toByte()
                frame[uv++] = (((-38 * r - 74 * g + 112 * b + 128) shr 8) + 128).toByte()
            }
        }
    }
}

class TrialStreamTest {
    private val visitDetector = FaceDetection.getClient(kioskDetectorOptions())

    @org.junit.After fun closeDetector() = visitDetector.close()

    // Share the stateless detector on the kiosk worker. All capture and match state is new per visit.
    private fun fullHdFixture(): CameraFixture {
        val image = Replay.upright("T1.jpg")
        val frame = Bitmap.createBitmap(1920, 1080, Bitmap.Config.ARGB_8888)
        val data = CameraFixture(frame.width, frame.height)
        try {
            val canvas = Canvas(frame)
            canvas.drawColor(0xff777777.toInt())
            val scale = minOf(frame.width.toFloat() / image.width, frame.height.toFloat() / image.height)
            val x = (frame.width - scale * image.width) / 2
            val y = (frame.height - scale * image.height) / 2
            canvas.drawBitmap(image, null, RectF(x, y, frame.width - x, frame.height - y),
                Paint(Paint.FILTER_BITMAP_FLAG))
            data.update(frame)
        } finally {
            image.recycle()
            frame.recycle()
        }
        return data
    }

    @Test fun separateVisitsShareOnlyWeights() {
        val data = fullHdFixture()
        val cold = mutableListOf<Long>()
        val warm = mutableListOf<Long>()
        val ready = mutableListOf<Long>()
        fun measure(shared: TrialWeights?, timings: MutableList<Long>) {
            val start = SystemClock.elapsedRealtime()
            TrialCamera(Replay.context,false,emptyList(),visitDetector,shared).use { camera ->
                val loaded = SystemClock.elapsedRealtime()
                val result = camera.process(data.input(),data.source,1920,1080,1000)
                val end = SystemClock.elapsedRealtime()
                timings.add(end-start)
                if (shared != null) ready.add(end-loaded)
                assertTrue(result.boxes.isNotEmpty() && result.match == null && result.samples.isEmpty())
                assertTrue(result.failure == null)
            }
        }
        measure(null,mutableListOf())
        repeat(8) { measure(null,cold) }
        TrialWeights(Replay.context).use { weights ->
            measure(weights,mutableListOf())
            repeat(12) { measure(weights,warm) }
        }
        Replay.report("VISIT_TIMING reopenMs=$cold reuseMs=$warm processMs=$ready")
    }

    @Test fun openAndCloseTwelveIndependentVisits() {
        val data = fullHdFixture()
        val latencies = ArrayList<Long>()
        val heap = ArrayList<Long>()
        val pss = ArrayList<Long>()
        val threads = ArrayList<Int>()
        repeat(12) {
            val start = SystemClock.elapsedRealtime()
            TrialCamera(Replay.context, true, emptyList(), visitDetector).use { camera ->
                repeat(4) { i ->
                    val result = camera.process(data.input(), data.source, 1920, 1080, i * 100L)
                    if (i == 0) latencies.add(SystemClock.elapsedRealtime() - start)
                    assertTrue(result.boxes.isNotEmpty())
                    assertTrue(result.samples.isEmpty() && result.match == null && result.failure == null)
                }
            }
            heap.add(Debug.getNativeHeapAllocatedSize() / 1024)
            pss.add(Debug.getPss())
            threads.add(checkNotNull(java.io.File("/proc/self/task").list()).size)
        }
        Replay.report("VISITS firstFrameMs=$latencies")
        Replay.report("VISITS nativeKiB=$heap")
        Replay.report("VISITS pssKiB=$pss")
        Replay.report("VISITS threads=$threads")
        // Fixed input, unchanged process. Catch a new native model allocation per visitor
        // without requiring that the VM give every temporary allocation back immediately.
        assertTrue("Native allocations keep growing across visitors",
            heap.takeLast(3).average() - heap.take(3).average() < 32 * 1024)
    }

    @Test fun cameraFormat() {
        val inputs = TrialInputs()
        val image = Replay.upright("T1.jpg")
        val paint = Paint(Paint.FILTER_BITMAP_FLAG)
        try {
            FaceDetection.getClient(kioskDetectorOptions()).use { detector ->
                val original = Tasks.await(detector.process(Replay.input(image))).single().toFace()
                TrialLandmarks(Replay.context).use { mesh ->
                    TrialModels(Replay.context).use { models ->
                        for ((w, h, span) in listOf(Triple(1280,720,132), Triple(1920,1080,93),
                            Triple(1920,1080,340), Triple(2592,1944,132))) for (limit in listOf(w,1280,960).distinct()) {
                            val locator = TrialLocator(w,h,limit)
                            val canvasBitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                            val canvas = Canvas(canvasBitmap)
                            val data = CameraFixture(w, h)
                            val elapsed = arrayListOf<Double>()
                            val detect = arrayListOf<Double>()
                            val failures = mutableMapOf<String, Int>()
                            var extracted = 0
                            var ready = 0
                            var reference: Vector? = null
                            var consistent = 0
                            val trials = 30
                            for (frame in 0 until trials) {
                                val size = span.toFloat() / original.width.toFloat()
                                val x = (w / 2f - original.center.x * size + (frame - 15) * 1.3).toFloat()
                                val y = (h / 2f - original.center.y * size + (frame % 3 - 1) * 0.5).toFloat()
                                canvas.drawColor(0xff777777.toInt())
                                canvas.drawBitmap(image, null,
                                    RectF(x,y,x + image.width * size,y + image.height * size), paint)
                                data.update(canvasBitmap)
                                val start = SystemClock.elapsedRealtimeNanos()
                                try {
                                    val results = detector.locate(data.input(), data.source, locator)
                                    if (frame > 0) detect.add((SystemClock.elapsedRealtimeNanos() - start) / 1e6)
                                    val faces = results.map { it.face }
                                    val index = foreground(faces) ?: throw Retry("subject")
                                    val face = faces[index]
                                    val detail = mesh.measure(data.source, w, h, face, results[index].pitch)
                                    inputs.aligned(data.source, w, h, detail.face, true)
                                    val feature = models.embed(inputs.rgb)
                                    extracted++
                                    if (reference == null) reference = feature
                                    if (feature.similarity(reference) >= TrialMatcher.REFERENCE) consistent++
                                    inputs.presentation(data.source, w, h, face)
                                    models.assess(inputs.bgr)
                                    val hint = detail.pose.restHint
                                    if (hint == null) ready++ else failures[hint] = (failures[hint] ?: 0) + 1
                                } catch (retry: Retry) {
                                    if (retry.reason == "model") throw retry
                                    failures[retry.reason] = (failures[retry.reason] ?: 0) + 1
                                } finally {
                                    inputs.clear()
                                    if (frame > 0) elapsed.add((SystemClock.elapsedRealtimeNanos() - start) / 1e6)
                                }
                            }
                            canvasBitmap.recycle()
                            val p95 = elapsed.sorted()[ceil(0.95 * elapsed.size).toInt() - 1]
                            Replay.report(String.format(Locale.ROOT,
                                "NV21,%d,%d,%d,%d,%d,%d,%d,%d,%.2f,%.2f,%.2f issues=%s", w, h, span, limit, trials,
                                extracted, consistent, ready, detect.average(), elapsed.average(), p95, failures))
                            if (limit == w) {
                                assertTrue("No usable input at $w x $h, $span px", extracted > 0)
                                assertEquals(extracted, consistent)
                            }
                        }
                    }
                }
            }
        } finally {
            image.recycle()
            inputs.clear()
        }
    }

    @Test fun translatedStillCannotQualifyForPassiveAttendance() {
        val image = Replay.upright("T1.jpg")
        val frame = Bitmap.createBitmap(1280, 720, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(frame)
        val paint = Paint(Paint.FILTER_BITMAP_FLAG)
        val data = CameraFixture(frame.width, frame.height)
        val scale = minOf(frame.width.toFloat() / image.width, frame.height.toFloat() / image.height)
        val x = (frame.width - scale * image.width) / 2
        val y = (frame.height - scale * image.height) / 2
        fun render(dx: Float) {
            canvas.drawColor(0xff777777.toInt())
            canvas.drawBitmap(image, null, RectF(x + dx, y, frame.width - x + dx, frame.height - y), paint)
            data.update(frame)
        }
        try {
            render(0f)
            TrialWeights(Replay.context).use { weights ->
                val hit = visitDetector.locate(data.input(), data.source, TrialLocator(1280,720,960)).single()
                val detail = weights.mesh.measure(data.source,1280,720,hit.face,hit.pitch)
                val inputs = TrialInputs()
                val reference = try {
                    inputs.aligned(data.source,1280,720,detail.face,false)
                    weights.models.embed(inputs.rgb)
                } finally { inputs.clear() }
                val gallery = listOf(List(3) { reference })
                assertEquals(0,TrialMatcher.identify(gallery.single(),gallery).index)
                TrialCamera(Replay.context,false,gallery,visitDetector,weights).use { camera ->
                    for (i in 0..6) {
                        render(i * 1.35f)
                        val result = camera.process(data.input(),data.source,1280,720,i * 160L)
                        assertTrue(result.boxes.isNotEmpty())
                        assertTrue(result.match == null && result.boxes.none { it.state == "green" })
                        if (result.failure != null) {
                            assertTrue(result.failure == "presentation")
                            break
                        }
                    }
                }
            }
        } finally {
            image.recycle()
            frame.recycle()
        }
    }

    @Test fun recordedVideoCannotFinish() {
        for (video in listOf("scan.mp4", "enroll.mp4", "portrait-960.mp4")) checkVideo(video)
    }

    private fun checkVideo(video: String) {
        val file = Replay.runner.context.assets.openFd(video)
        val reader = MediaMetadataRetriever()
        val w = 1920
        val h = 1080
        val buffer = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(buffer)
        val paint = Paint(Paint.FILTER_BITMAP_FLAG)
        val data = CameraFixture(w, h)
        try {
            reader.setDataSource(file.fileDescriptor, file.startOffset, file.length)
            val frames = checkNotNull(reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_FRAME_COUNT)).toInt()
            val duration = checkNotNull(reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)).toLong()
            val tested = minOf(96, frames)
            fun decode(i: Int): Long {
                val index = (i.toLong() * (frames - 1) / maxOf(1, tested - 1)).toInt()
                val frame = checkNotNull(reader.getFrameAtIndex(index))
                try {
                    val scale = minOf(w.toFloat() / frame.width, h.toFloat() / frame.height)
                    val x = (w - scale * frame.width) / 2
                    val y = (h - scale * frame.height) / 2
                    canvas.drawColor(0xff777777.toInt())
                    canvas.drawBitmap(frame, null, RectF(x, y, w - x, h - y), paint)
                    data.update(buffer)
                } finally { frame.recycle() }
                return 1L + index.toLong() * duration / frames
            }
            // Compare with templates from this exact clip. Using an unrelated gallery could
            // mask a liveness regression because identity matching would reject it anyway.
            val reference = ArrayList<Vector>()
            val samples = TrialInputs()
            val locator = TrialLocator(w, h, 960)
            FaceDetection.getClient(kioskDetectorOptions()).use { detector ->
                TrialLandmarks(Replay.context).use { mesh ->
                    TrialModels(Replay.context).use { models ->
                        for (i in 0 until tested) {
                            decode(i)
                            val detections = detector.locate(data.input(), data.source, locator)
                            val idx = foreground(detections.map { it.face }) ?: continue
                            val hit = detections[idx]
                            try {
                                val detail = mesh.measure(data.source, w, h, hit.face, hit.pitch)
                                samples.aligned(data.source, w, h, detail.face, true)
                                val probe = models.embed(samples.rgb)
                                if (reference.all { it.similarity(probe) >= TrialMatcher.REFERENCE }) reference.add(probe)
                                if (reference.size == 3) break
                            } catch (e: Retry) {
                                if (e.reason == "model") throw e
                            } finally { samples.clear() }
                        }
                    }
                }
            }
            assertEquals("Clip must match without liveness: $video", 0,
                TrialMatcher.identify(reference, listOf(reference)).index)
            for (enrolling in listOf(true, false)) {
                var attempts = 0
                var boxes = 0
                var failures = 0
                var challenged = 0
                val gallery = if (enrolling) emptyList() else listOf(reference)
                var trial = TrialCamera(Replay.context, enrolling, gallery, visitDetector)
                val start = SystemClock.elapsedRealtime()
                try {
                    for (i in 0 until tested) {
                        val now = decode(i)
                        val result = trial.process(data.input(), data.source, w, h, now)
                        attempts++
                        if (result.boxes.isNotEmpty()) boxes++
                        if (result.frontSamples > 0) challenged++
                        assertTrue(result.samples.isEmpty() && result.match == null)
                        assertTrue(result.boxes.none { it.state == "green" })
                        if (result.failure != null) {
                            assertTrue(result.failure == "presentation" || if (enrolling)
                                result.failure in setOf("front_timeout","capture_gap")
                            else result.failure in setOf("check_timeout","motion"))
                            trial.close()
                            failures++
                            trial = TrialCamera(Replay.context, enrolling, gallery, visitDetector)
                        }
                    }
                } finally { trial.close() }
                Replay.report("VIDEO $video enroll=$enrolling frames=$attempts face=$boxes challenge=$challenged blocked=$failures " +
                    "completion=0 durationMs=" + (SystemClock.elapsedRealtime() - start))
                assertTrue(boxes > 0)
            }
        } finally {
            buffer.recycle()
            reader.release()
            file.close()
        }
    }
}
