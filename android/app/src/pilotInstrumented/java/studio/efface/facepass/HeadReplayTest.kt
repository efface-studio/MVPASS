package studio.efface.facepass

import android.os.SystemClock
import androidx.test.platform.app.InstrumentationRegistry
import com.google.mlkit.vision.face.FaceDetection
import com.google.mlkit.vision.face.FaceDetector
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File
import java.io.Writer
import kotlin.math.roundToInt

/** Opt in explicitly. No membership lookup, key, camera permission or attendance. */
class HeadReplayTest {
    private val decoder = HeadInput()
    private val images = TrialInputs()
    private var locator: TrialLocator? = null
    private var dimensions = 0 to 0

    private fun sample(
        e: HeadFrame, detector: FaceDetector, mesh: TrialLandmarks, models: TrialModels, output: Writer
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
            val found = detector.locate(data.input(), data.source, locator)
            val faces = found.map { it.face }
            count = faces.size
            val index = foreground(faces) ?: throw Retry(if (count == 0) "none" else "crowd")
            val face = faces[index]
            width = face.width.roundToInt()
            center = face.center.x.roundToInt()
            val detail = mesh.measure(data.source, w, h, face, found[index].pitch)
            images.aligned(data.source, w, h, detail.face, e.task == "reference")
            result = models.embed(images.rgb)
            ready = detail.pose.restHint == null
            images.presentation(data.source, w, h, face)
            score = decimal(models.assess(images.bgr).toDouble())
        } catch (skip: Retry) {
            if (skip.reason == "model") throw skip
            phase = skip.reason
        } finally {
            images.clear()
        }
        val ms = (SystemClock.elapsedRealtimeNanos() - start) / 1e6
        output.evidence("F", e.dir.name, e.key, count, width, center, phase,
            if (result == null) 0 else 1, if (ready) 1 else 0, score, decimal(ms))
        return result
    }

    @Test fun compare() {
        val inputs = headSets()
        val rosters = sortedMapOf<String, HeadRoster>()
        val orders = sortedMapOf<String, HeadOrder>()
        File(inputs.first().parentFile, "compare.tsv").bufferedWriter().use { out ->
            FaceDetection.getClient(kioskDetectorOptions()).use { detector ->
                TrialLandmarks(Replay.context).use { mesh ->
                    TrialModels(Replay.context).use { models ->
                        val batches = inputs.flatMap { HeadFrame.schedule(it) }
                        for (task in listOf("reference", "probe")) {
                            for (batch in batches) {
                                val e = batch.first()
                                if (e.task != task) continue
                                val values = batch.mapNotNull { sample(it, detector, mesh, models, out) }
                                if (task == "reference") {
                                    val source = e.camera + "-" + e.distance
                                    val order = orders.getOrPut(source) { HeadOrder() }
                                    require(order.candidates.put(e.subject, values) == null)
                                    val roster = rosters.getOrPut(source) { HeadRoster() }
                                    val status = roster.register(e.subject, values)
                                    out.evidence("R", e.dir.name, e.visit, source, roster.labels, status)
                                } else {
                                    rosters.forEach { (source, roster) -> roster.assess(values, source, e, out) }
                                }
                                if (e.visit.toInt() % 10 == 0) out.flush()
                            }
                            check(rosters.isNotEmpty())
                            if (task == "reference") {
                                orders.forEach { (source, order) -> rosters.putAll(order.alternatives(source, out)) }
                            }
                        }
                    }
                }
            }
        }
    }
}

internal fun headSets(): List<File> {
    val names = InstrumentationRegistry.getArguments().getString("heads")
    assumeTrue(!names.isNullOrEmpty())
    val dir = File(Replay.context.cacheDir, "synthetic-heads")
    return checkNotNull(names).split(',').map {
        require(it.matches(Regex("[a-z0-9-]{1,32}")))
        File(dir, it)
    }
}
