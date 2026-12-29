package studio.efface.facepass

import androidx.test.platform.app.InstrumentationRegistry
import com.google.mlkit.vision.face.FaceDetection
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File

/** Opt in explicitly. No membership lookup, key, camera permission or attendance. */
class HeadReplayTest {
    @Test fun compare() {
        val inputs = headSets()
        val paired = InstrumentationRegistry.getArguments().getString("paired", "false")
            .toBooleanStrict()
        val pairing = if (paired) HeadPairing() else null
        val sampler = HeadSampler()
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
                                val values = batch.mapNotNull { sampler.sample(it, detector, mesh, models, out, pairing) }
                                if (task == "reference") {
                                    val source = e.camera + "-" + e.distance
                                    val order = orders.getOrPut(source) { HeadOrder() }
                                    require(order.candidates.put(e.subject, values) == null)
                                    val roster = rosters.getOrPut(source) { HeadRoster() }
                                    val status = roster.register(e.subject, values)
                                    out.evidence("R", e.dir.name, e.visit, source, roster.labels, status)
                                } else {
                                    rosters.forEach { (source, roster) -> roster.assess(values, source, e, out, pairing) }
                                    pairing?.release(values)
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
