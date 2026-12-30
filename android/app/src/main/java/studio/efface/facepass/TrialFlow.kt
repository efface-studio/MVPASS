package studio.efface.facepass

import android.content.Context
import android.os.SystemClock
import androidx.camera.core.ImageProxy
import com.google.mlkit.vision.face.FaceDetector

// Analysis coordinates are upright. Undo sensor rotation before CameraX
// maps the raw image through its crop, display rotation and front mirror.
internal fun TrialBox.unrotate(degrees: Int): TrialBox? {
    if (left !in 0f..1f || top !in 0f..1f || right !in 0f..1f || bottom !in 0f..1f ||
        right <= left || bottom <= top) return null
    return when (degrees) {
        0 -> this
        90 -> TrialBox(top,1-right,bottom,1-left,state)
        180 -> TrialBox(1-right,1-bottom,1-left,1-top,state)
        270 -> TrialBox(1-bottom,left,1-top,right,state)
        else -> null
    }
}

internal class TrialFeedback(
    val message: String, val progress: List<Int>, val boxes: List<TrialBox>, val finished: Boolean,
    val rechecking: Boolean, val preparation: String?, val light: TrialLight?
)

internal class TrialRetake(val reason: String) : Exception(reason)

// Bound to the station's serial worker. Keep templates and match indices here,
// not in a view, a saved activity, the legacy model cache or its offline queue.
internal class TrialFlow(private val context: Context, private val service: TrialService,
                         private val detector: FaceDetector, private val weights: () -> TrialWeights) : AutoCloseable {
    val visit get() = service.visit
    private var camera: TrialCamera? = null
    private var final: TrialUpdate? = null
    private var prepared = false

    fun login(login: String, password: String) = service.login(login,password)
    fun withdraw() = service.withdraw()

    fun prepare(personal: Boolean = false, biometric: Boolean = false) {
        openCamera(service.prepare(personal,biometric))
    }

    fun retake() {
        check(camera == null && !prepared && final == null)
        openCamera(service.retake())
    }

    private fun openCamera(templates: List<List<Vector>>) {
        camera = try {
            TrialCamera(context, visit.mode == TrialMode.ENROLL, templates, detector, weights())
        } catch (_: Exception) { throw Retry("model") }
          catch (_: LinkageError) { throw Retry("model") }
        service.checkCapture()
        prepared = true
    }

    fun analyze(proxy: ImageProxy, started: Long, current: () -> Boolean): TrialFeedback? {
        if (!prepared || final != null || !current()) return null
        val active = checkNotNull(camera)
        service.checkCapture()
        val state = try {
            active.analyze(proxy,started)
        } catch (_: LinkageError) {
            // A native delegate may load lazily on its first frame. Fail closed like startup.
            throw Retry("model")
        }
        if (!current() || SystemClock.elapsedRealtime()-started !in 0L..1500L) {
            active.interrupted()
            if (state.match != null || state.failure != null || state.samples.isNotEmpty()) throw Retry("timeout")
            return null
        }
        service.checkCapture()
        val done = state.match != null || state.failure != null || state.samples.isNotEmpty()
        if (done) final = state
        return TrialFeedback(state.message,state.progress,state.boxes,done,state.rechecking,state.preparation,state.light)
    }

    // Called only after CameraX has received its image back. Stop consuming
    // frames while the foreground briefly shows the camera's final outline.
    fun complete(): CheckInResult {
        val result = checkNotNull(final)
        final = null
        prepared = false
        closeCamera()
        result.failure?.let { reason ->
            if (visit.mode == TrialMode.ENROLL && reason in setOf("presentation","front_timeout","capture_gap","inconsistent","similar")) {
                service.checkCapture()
                throw TrialRetake(reason)
            }
            throw Retry(reason)
        }
        return when (visit.mode) {
            TrialMode.ENROLL -> {
                check(result.match == null)
                service.enroll(result.samples)
            }
            TrialMode.ATTEND -> {
                check(result.samples.isEmpty())
                service.attend(checkNotNull(result.match))
            }
            TrialMode.WITHDRAW -> error("No camera for withdrawal")
        }
    }

    private fun closeCamera() {
        val active = camera
        camera = null
        runCatching { active?.close() }
    }

    override fun close() {
        prepared = false
        final = null
        closeCamera()
        service.close()
    }
}
