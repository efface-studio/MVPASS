package studio.efface.facepass

import android.content.Context
import android.graphics.ImageFormat
import android.os.PowerManager
import android.os.SystemClock
import androidx.camera.core.ImageProxy
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.FaceDetector
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CompletionException
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.min

internal data class TrialDetection(val face: Face, val pitch: Double)

/** The detector is synchronously awaited before either the ImageProxy or scratch space is reused. */
internal fun FaceDetector.locate(input: InputImage, source: TrialPixels, locator: TrialLocator?): List<TrialDetection> {
    if (source !is TrialYuv || locator == null || !locator.reduced)
        return Tasks.await(process(input)).map { TrialDetection(it.toFace(), -it.headEulerAngleX.toDouble()) }
    return try {
        val image = InputImage.fromByteArray(locator.prepare(source), locator.width, locator.height,
            source.rotation, InputImage.IMAGE_FORMAT_NV21)
        Tasks.await(process(image)).map {
            TrialDetection(locator.restore(it.toFace(), source.rotation), -it.headEulerAngleX.toDouble())
        }
    } finally {
        locator.clear()
    }
}

internal class TrialPacer {
    private var empty = 0
    private var cost = 0.0
    private var loaded = 0
    private var limited = false

    fun observe(elapsedMs: Long, seen: Boolean) {
        empty = if (seen) 0 else min(3, empty + 1)
        cost = 0.75 * cost + 0.25 * elapsedMs.coerceIn(0, 120)
        loaded = if (elapsedMs > 26) min(2, loaded + 1) else 0
        if (cost > 26 && loaded == 2) limited = true
        if (cost < 18) limited = false
    }

    fun delay(conserving: Boolean): Long {
        if (empty >= 3) return 120
        val floor = if (conserving) 48L else 30L
        return if (limited) max(floor, min(78L, Math.round(cost * 1.4))) else floor
    }
}

/** Only stateless inference engines are shared on the serial worker. Input buffers
 * are wiped by each model. Galleries, images and challenge state stay per visit. */
internal class TrialWeights(context: Context) : AutoCloseable {
    val models = TrialModels(context)
    val mesh = try { TrialLandmarks(context) } catch (e: Throwable) {
        models.close()
        throw e
    }
    override fun close() {
        try { mesh.close() } finally { models.close() }
    }
}

/** Synchronous on the kiosk's serial worker. The caller owns and closes the ImageProxy. */
@androidx.annotation.OptIn(androidx.camera.core.ExperimentalGetImage::class)
internal class TrialCamera(context: Context, private val enrolling: Boolean,
                           gallery: List<List<Vector>>, private val detector: FaceDetector,
                           shared: TrialWeights? = null) : AutoCloseable {
    private val power = context.getSystemService(PowerManager::class.java)
    private val session = TrialSession(enrolling, gallery)
    private val inputs = TrialInputs()
    private val owned = if (shared == null) TrialWeights(context) else null
    private val engines = shared ?: checkNotNull(owned)
    private val models = engines.models
    private val mesh = engines.mesh
    private var pacing = TrialPacer()
    private var lastCapture: Long? = null
    private var lastWork: Long? = null
    private var previousWorkMs = 0L
    private var geometry: Triple<Int, Int, Int>? = null
    private var locator: TrialLocator? = null
    private var nearby: TrialLocator? = null
    private val compact = !android.os.Process.is64Bit()
    private val padWorker = if (compact && !enrolling && Runtime.getRuntime().availableProcessors() >= 6)
        Executors.newSingleThreadExecutor() else null
    private var singleCloseFace = false
    private var lastUpdate = TrialUpdate("카메라를 바라봐 주세요")

    fun analyze(proxy: ImageProxy, nowMs: Long): TrialUpdate {
        val rotation = proxy.imageInfo.rotationDegrees
        val w = if (rotation % 180 == 0) proxy.width else proxy.height
        val h = if (rotation % 180 == 0) proxy.height else proxy.width
        val shape = Triple(w, h, rotation)
        if (shape != geometry) {
            interrupted()
            geometry = shape
        }
        val image = proxy.image ?: throw Retry("camera")
        if (proxy.format != ImageFormat.YUV_420_888 || proxy.planes.size != 3 ||
            !TrialFormat.supports(w,h)) throw Retry("camera")
        val captured = proxy.imageInfo.timestamp / 1_000_000L
        if (captured < 0) throw Retry("camera")
        val elapsed = lastCapture?.let { captured - it }
        val real = lastWork?.let { nowMs - it }
        if (elapsed != null && real != null) {
            if (elapsed <= 0 || real < 0 || kotlin.math.abs(elapsed - real) > 520) {
                interrupted()
                return lastUpdate
            }
            val constrained = power.isPowerSaveMode || power.currentThermalStatus >= PowerManager.THERMAL_STATUS_MODERATE
            if (elapsed < pacing.delay(constrained)) return lastUpdate
        }
        lastCapture = captured
        lastWork = nowMs
        fun plane(i: Int) = proxy.planes[i].let { TrialYuv.Plane(it.buffer, it.rowStride, it.pixelStride) }
        val source = TrialYuv(proxy.width, proxy.height, rotation, plane(0), plane(1), plane(2))
        val input = InputImage.fromMediaImage(image, rotation)
        val observation = process(input, source, w, h, captured, nowMs)
        previousWorkMs = SystemClock.elapsedRealtime() - nowMs
        pacing.observe(previousWorkMs, observation.boxes.isNotEmpty())
        if (android.util.Log.isLoggable("MvTrialTiming", android.util.Log.DEBUG)) {
            // Opt-in ADB diagnostics only. No user, gallery position, images or model scores.
            val phase = when {
                observation.failure == "check_timeout" -> "timeout"
                observation.failure == "motion" -> "motion"
                observation.failure == "presentation" -> "presentation"
                observation.failure == "capture_gap" -> "gap"
                observation.failure != null -> "retry"
                observation.samples.isNotEmpty() || observation.match != null -> "done"
                observation.boxes.isEmpty() -> "search"
                !enrolling -> "check"
                observation.preparation != null -> "front"
                else -> "sweep"
            }
            android.util.Log.d("MvTrialTiming", "work=$previousWorkMs gap=$elapsed phase=$phase progress=${observation.progress} stage=${session.attendanceStage}")
        }
        lastUpdate = observation
        return observation
    }

    internal fun process(input: InputImage, source: TrialYuv, w: Int, h: Int, captured: Long, arrived: Long = captured): TrialUpdate {
        if (locator?.w != source.w || locator?.h != source.h) {
            locator = TrialLocator(source.w, source.h, 960)
            nearby = null
            singleCloseFace = false
        }
        // Reduce only the full-field locator on slow 32-bit tablets. Keep the
        // original pixels for landmarks, PAD and identity, and reacquire at 960.
        val limit = max(w,h) * 0.18
        val quick = if (singleCloseFace) nearby ?: TrialLocator(source.w, source.h, 640).also { nearby = it } else null
        var detections = detector.locate(input, source, quick ?: locator)
        if (quick != null && (detections.singleOrNull()?.face?.width ?: 0.0) < limit)
            detections = detector.locate(input, source, locator)
        singleCloseFace = compact && (detections.singleOrNull()?.face?.width ?: 0.0) >= limit
        val faces = detections.map { it.face }
        return try {
            session.frame(faces, w, h, captured, previousWorkMs, arrived) { selected ->
                val face = faces[selected]
                val detail = mesh.measure(source, w, h, face, detections[selected].pitch)
                val quality = inputs.aligned(source, w, h, detail.face, enrolling)
                val worker = padWorker
                if (enrolling) {
                    TrialObservation(detail.pose, quality, inputs.signature(), { models.embed(inputs.rgb) }) {
                        inputs.presentation(source, w, h, face)
                        models.assess(inputs.bgr)
                    }
                } else {
                    // Only the camera worker reads the ImageProxy. The two ONNX sessions
                    // consume separate tensors. Drain the task even on embedding failure
                    // before the finally block clears or recycles this frame's buffers.
                    inputs.presentation(source, w, h, face)
                    inputs.faceCrop(source, w, h, face)
                    fun evaluate() = models.assess(inputs.bgr) to models.assessCrop(inputs.crop)
                    val check = worker?.let { CompletableFuture.supplyAsync({ evaluate() }, it) }
                    val scores: Pair<Float, Float>
                    val vector = try {
                        models.embed(inputs.rgb)
                    } finally {
                        scores = try { check?.join() ?: evaluate() } catch (_: CompletionException) { throw Retry("model") }
                    }
                    TrialObservation(detail.pose, quality, inputs.signature(), { vector }, scores.second) { scores.first }
                }
            }
        } finally {
            if (faces.isNotEmpty()) inputs.clear()
        }
    }

    fun interrupted() {
        session.interrupted()
        singleCloseFace = false
        lastCapture = null
        lastWork = null
        previousWorkMs = 0L
        lastUpdate = TrialUpdate("정면을 한 번 더 확인할게요")
        pacing = TrialPacer()
    }

    override fun close() {
        inputs.clear()
        padWorker?.shutdown()
        owned?.close()
    }
}
