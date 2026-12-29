package studio.efface.facepass

import androidx.test.platform.app.InstrumentationRegistry
import com.google.mlkit.vision.face.FaceDetection
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File

/** Explicit synthetic exercise. This never creates an enrollment, consumes
 * a challenge, consults a service or accesses a physical camera. */
class HeadArcTest {
    private data class Scene(val dataset: String, val range: Int, val condition: String, val times: List<Long>)

    @Test fun arc() {
        val args = InstrumentationRegistry.getArguments()
        assumeTrue(args.getString("arc") == "true")
        require(args.getString("oblique") == "true" && args.getString("paired") == "true")
        val audit = args.getString("audit", "false").toBooleanStrict()
        val inputs = headSets()
        require(inputs.size in 2..12 && inputs.distinct().size == inputs.size)
        val batches = inputs.flatMap { dir ->
            val suite = dir.name.substringBefore('-')
            require(suite in setOf("stress", "oblique", "arc"))
            HeadFrame.schedule(dir).onEach { batch ->
                require(batch.first().camera == dir.name.substringAfter('-'))
                if (suite == "arc") require(batch.first().task == "reference")
            }
        }
        File(inputs.first().parentFile, "arc.tsv").bufferedWriter().use { out ->
            HeadPairing(true, true).use { pairing ->
                FaceDetection.getClient(kioskDetectorOptions()).use { detector ->
                    TrialLandmarks(Replay.context).use { mesh ->
                        TrialModels(Replay.context).use { models ->
                            val sampler = HeadSampler()
                            fun sample(frames: List<HeadFrame>): List<Vector> {
                                val sweep = frames.first().dir.name.startsWith("arc-")
                                return frames.mapNotNull {
                                    sampler.sample(it, detector, mesh, models, out, pairing, sweep)
                                }
                            }
                            val gallery = HeadArcGallery(pairing, out)
                            for (batch in batches.filter { it.first().task == "reference" }) {
                                gallery.append(batch, sample(batch))
                                out.flush()
                            }
                            val checks = HeadArcAudit(pairing, out, gallery.finish(), audit)
                            val scenes = batches.filter { it.first().task != "reference" }.groupBy {
                                val f = it.first()
                                require(f.task == "probe")
                                Scene(f.dir.name, f.distance, f.condition, it.map(HeadFrame::ms))
                            }
                            require(scenes.isNotEmpty())
                            for (scene in scenes.values) {
                                val visits = scene.map { HeadSequence(it, sample(it)) }
                                for (visit in visits) checks.query(visit)
                                checks.replacements(visits)
                                for (visit in visits) pairing.release(visit.features)
                                out.flush()
                            }
                            checks.finish()
                        }
                    }
                }
            }
        }
    }
}
