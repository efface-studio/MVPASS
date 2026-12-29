package studio.efface.facepass

import com.google.mlkit.vision.face.FaceDetection
import org.junit.Test
import java.io.File

/** Unmodified camera state machine. No simulated answer to a live challenge. */
class HeadMotionTest {
    @Test fun motion() {
        val clip = HeadClip()
        val inputs = headSets()
        val batches = inputs.flatMap { HeadFrame.schedule(it) }
        val camera = batches.map { it.first().camera }.distinct().single()
        val enroll = batches.filter { it.first().task == "enroll" }
        val scans = batches.filter { it.first().task == "scan" }
        require(enroll.isNotEmpty() && scans.isNotEmpty())
        File(inputs.first().parentFile, "motion.tsv").bufferedWriter().use { out ->
            FaceDetection.getClient(kioskDetectorOptions()).use { detector ->
                val galleries = mutableMapOf<String, HeadRoster>()
                for (visit in enroll.sortedByDescending { it.first().subject }) {
                    val source = "capture-" + visit.first().distance
                    clip.replay(visit, source, galleries.getOrPut(source) { HeadRoster() }, detector, out)
                }
                // A separately constructed comparison gallery permits an independent negative
                // scan control even when the prerecorded enrollment never finishes liveness.
                val refs = batches.filter { it.first().task == "reference" && it.first().distance == 650 }
                require(refs.isNotEmpty())
                val baseline = HeadRoster()
                val sampler = HeadSampler()
                TrialLandmarks(Replay.context).use { mesh ->
                    TrialModels(Replay.context).use { models ->
                        for (batch in refs.sortedByDescending { it.first().subject }) {
                            val subject = batch.first().subject
                            val views = batch.mapNotNull { sampler.sample(it, detector, mesh, models, out) }
                            val status = baseline.register(subject, views)
                            out.evidence("B", camera, subject, status, baseline.labels)
                        }
                    }
                }
                check(baseline.ids.isNotEmpty())
                galleries["reference-650"] = baseline
                galleries.filterValues { it.ids.isNotEmpty() }.forEach { (source, roster) ->
                    for (visit in scans) clip.replay(visit, source, roster, detector, out)
                }
            }
        }
    }
}
