package studio.efface.facepass

import android.os.SystemClock
import com.google.mlkit.vision.face.FaceDetector
import java.io.Writer
import kotlin.math.roundToInt

/** Single-frame evidence for a synthetic gallery. No attendance or PAD decision. */
internal class HeadSampler {
    private val decoder = HeadInput()
    private val images = TrialInputs()
    private var locator: TrialLocator? = null
    private var dimensions = 0 to 0

    fun sample(
        e: HeadFrame, detector: FaceDetector, mesh: TrialLandmarks, models: TrialModels, output: Writer,
        pairing: HeadPairing? = null, sweep: Boolean = false
    ): Vector? {
        val data = decoder.decode(e)
        val w = data.w
        val h = data.h
        var count = 0
        var width = 0
        var center = -1
        var phase = "ok"
        var ready = false
        var score = "-"
        var result: Vector? = null
        val start = SystemClock.elapsedRealtimeNanos()
        try {
            if (dimensions != (w to h)) {
                locator = TrialLocator(w, h, 960)
                dimensions = w to h
            }
            val input = data.input()
            val found = pairing?.camera?.locate(detector, input, data.source, locator)
                ?: detector.locate(input, data.source, locator)
            val faces = found.map { it.face }
            count = faces.size
            val index = foreground(faces) ?: throw Retry(if (count == 0) "none" else "crowd")
            val face = faces[index]
            width = face.width.roundToInt()
            center = face.center.x.roundToInt()
            if (pairing != null) {
                val reading = pairing.camera.read(
                    data.source, w, h, found, detector, mesh, models, e.task == "reference", sweep
                )
                if (sweep && reading.presentation !in 0.60f..1.0f) {
                    reading.view.regions?.clear()
                    throw Retry("presentation")
                }
                pairing.remember(reading.view)
                result = reading.view.direct
                ready = reading.resting
                score = decimal(reading.presentation.toDouble())
            } else {
                val detail = mesh.measure(data.source, w, h, face, found[index].pitch)
                images.aligned(data.source, w, h, detail.face, e.task == "reference")
                result = models.embed(images.rgb)
                ready = detail.pose.restHint == null
                images.presentation(data.source, w, h, face)
                score = decimal(models.assess(images.bgr).toDouble())
            }
        } catch (skip: Retry) {
            if (skip.reason == "model") throw skip
            phase = skip.reason
        } finally {
            if (pairing == null) images.clear()
        }
        val ms = (SystemClock.elapsedRealtimeNanos() - start) / 1e6
        output.evidence("F", e.dir.name, e.key, count, width, center, phase,
            if (result == null) 0 else 1, if (ready) 1 else 0, score, decimal(ms))
        return result
    }
}
