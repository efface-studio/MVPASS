package studio.efface.facepass

import androidx.test.platform.app.InstrumentationRegistry
import com.google.mlkit.vision.face.FaceDetection
import com.google.mlkit.vision.face.FaceDetector
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File
import java.io.Writer

/** Passive coverage study for generated fixtures only. No app or server identity. */
class HeadSweepTest {
    private val decoder = HeadInput()
    private val crops = TrialInputs()
    private val mirrored = FloatArray(PIXELS)
    private var locator: TrialLocator? = null

    @Test fun sweep() {
        assumeTrue(InstrumentationRegistry.getArguments().getString("sweep") == "true")
        val inputs = headSets()
        File(inputs.first().parentFile, "sweep.tsv").bufferedWriter().use { out ->
            FaceDetection.getClient(kioskDetectorOptions()).use { detector ->
                TrialLandmarks(Replay.context).use { mesh ->
                    TrialModels(Replay.context).use { models ->
                        for (set in inputs) {
                            val visits = HeadFrame.schedule(set).filter { it.first().task == "enroll" }
                            require(visits.isNotEmpty() && visits.size <= 32)
                            for (sameRange in visits.groupBy { it.first().distance }.values) {
                                val sequences = sameRange.associate { frames ->
                                    frames.first() to frames.map { measure(it, detector, mesh, models, out) }
                                }
                                check(sequences.size == sameRange.size)
                                compare(sequences, out)
                                out.flush()
                            }
                        }
                    }
                }
            }
        }
    }

    private fun measure(
        frame: HeadFrame, detector: FaceDetector, mesh: TrialLandmarks, models: TrialModels, out: Writer
    ): StudyExposure? {
        val image = decoder.decode(frame)
        val source = image.source
        val w = image.w
        val h = image.h
        if (locator?.w != w || locator?.h != h) locator = TrialLocator(w, h, 960)
        try {
            val found = detector.locate(image.input(), source, locator)
            if (found.size != 1) throw Retry(if (found.isEmpty()) "none" else "crowd")
            val selected = found.single()
            val face = selected.face
            if (face.width < 64 || (face.eyeSpan ?: 26.0) < 26) throw Retry("closer")
            if (face.width > w * 0.88) throw Retry("farther")
            val detail = mesh.measure(source, w, h, face, selected.pitch)
            val quality = crops.aligned(source, w, h, detail.face, true)
            val signature = crops.signature()
            for (row in 0 until SIDE * 3) for (x in 0 until SIDE) {
                mirrored[row * SIDE + x] = crops.rgb[(row + 1) * SIDE - 1 - x]
            }
            val pair = StudySides(models.embed(crops.rgb), models.embed(mirrored))
            crops.presentation(source, w, h, face)
            val pad = models.assess(crops.bgr)
            check(pad in 0f..1f && quality in 0.0..1.0)
            out.evidence("V", frame.dir.name, frame.key, if (pad >= 0.60f) "visible" else "low_pad")
            return StudyExposure(frame.ms, face.center, face.width, detail.pose, quality, signature, pair, pad)
        } catch (issue: Retry) {
            if (issue.reason == "model") throw issue
            out.evidence("V", frame.dir.name, frame.key, issue.reason)
            return null
        } finally {
            crops.clear()
            mirrored.fill(0f)
        }
    }

    private fun compare(visits: Map<HeadFrame, List<StudyExposure?>>, out: Writer) {
        val summaries = visits.mapValues { (head, exposures) ->
            val summary = StudyCoverage(exposures.filterNotNull())
            out.evidence("E", head.dir.name, head.visit, summary.state, summary.changes,
                summary.coverage.joinToString(","), summary.counts.joinToString(","))
            summary
        }
        for ((head, primary) in visits) for ((other, donor) in visits) {
            val first = summaries.getValue(head)
            val second = summaries.getValue(other)
            val conflict = when {
                first.state != "candidate" || second.state != "candidate" -> "unavailable"
                first.conflicts(second) -> "overlap"
                else -> "separate"
            }
            out.evidence("C", head.dir.name, head.visit, other.visit, conflict)
            if (head.subject == other.subject) continue
            require(head.camera == other.camera && head.condition == other.condition && primary.size == donor.size)
            // Test every interior switch. A missing observation is not a detected change.
            var held = 0
            var missing = 0
            for (i in 1 until primary.lastIndex) {
                val previous = primary[i - 1]
                val replacement = donor[i]
                val next = primary[i + 1]
                if (previous == null || replacement == null || next == null || primary[i] == null) {
                    missing++
                    continue
                }
                check(replacement.time == primary[i]?.time)
                if (!replacement.follows(previous) || !next.follows(replacement)) held++
            }
            out.evidence("S", head.dir.name, head.visit, other.visit, primary.size - 2, held, missing)
        }
    }
}
