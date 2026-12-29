package studio.efface.facepass

import androidx.test.platform.app.InstrumentationRegistry
import com.google.mlkit.vision.face.FaceDetection
import org.junit.Test
import java.io.File

/** Separate opt-in experiment; gallery variations never change feature extraction. */
class HeadScaleTest {
    @Test fun scale() {
        val inputs = headSets()
        require(InstrumentationRegistry.getArguments().getString("paired") == "true")
        val batches = inputs.flatMap { HeadFrame.schedule(it, scale = true) }
        require(batches.all { it.first().task in setOf("reference", "probe") })
        val pairing = HeadPairing()
        val sampler = HeadSampler()
        val sources = sortedMapOf<String, HeadScale>()
        val groups = sortedMapOf<String, HeadScale.Group>()
        File(inputs.first().parentFile, "scale.tsv").bufferedWriter().use { out ->
            FaceDetection.getClient(kioskDetectorOptions()).use { detector ->
                TrialLandmarks(Replay.context).use { mesh ->
                    TrialModels(Replay.context).use { models ->
                        fun sample(batch: List<HeadFrame>) = batch.mapNotNull {
                            sampler.sample(it, detector, mesh, models, out, pairing)
                        }
                        for (batch in batches) {
                            val e = batch.first()
                            if (e.task != "reference") continue
                            val source = e.camera + "-" + e.distance
                            val scale = sources.getOrPut(source) { HeadScale() }
                            scale.register(e.subject, sample(batch), source, e, out)
                        }
                        check(sources.isNotEmpty())
                        sources.forEach { (source, scale) -> groups.putAll(scale.plans(source, out)) }
                        for (batch in batches) {
                            val e = batch.first()
                            if (e.task != "probe") continue
                            val values = sample(batch)
                            groups.forEach { (name, plan) -> plan.assess(values, name, e, out, pairing) }
                            pairing.release(values)
                            if (e.visit.toInt() % 10 == 0) out.flush()
                        }
                    }
                }
            }
        }
    }
}
