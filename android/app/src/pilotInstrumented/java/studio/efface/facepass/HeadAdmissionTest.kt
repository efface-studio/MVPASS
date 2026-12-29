package studio.efface.facepass

import androidx.test.platform.app.InstrumentationRegistry
import com.google.mlkit.vision.face.FaceDetection
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File

/** Negative control with the regular camera, fresh random actions and unmodified PAD.
 * A prerecorded enrollment completing at all is an incident. Do not populate a roster
 * from static views or from the independent pose-coverage study. */
class HeadAdmissionTest {
    @Test fun admission() {
        assumeTrue(InstrumentationRegistry.getArguments().getString("admission") == "true")
        val inputs = headSets()
        val replay = HeadClip()
        File(inputs.first().parentFile, "admission.tsv").bufferedWriter().use { out ->
            FaceDetection.getClient(kioskDetectorOptions()).use { detector ->
                for (set in inputs) {
                    val visits = HeadFrame.schedule(set).filter { it.first().task == "enroll" }
                    require(visits.isNotEmpty() && visits.size <= 32)
                    val solos = mutableMapOf<String, HeadRoster>()
                    fun run(batch: List<HeadFrame>, tag: String, roster: HeadRoster) {
                        replay.replay(batch, tag, roster, detector, out)
                    }
                    for (visit in visits) {
                        val first = visit.first()
                        val roster = HeadRoster()
                        run(visit, "solo", roster)
                        require(solos.put(first.visit, roster) == null)
                    }
                    for (direction in listOf("ascending", "descending")) {
                        for (sameRange in visits.groupBy { it.first().distance }.values) {
                            val roster = HeadRoster()
                            val ordered = sameRange.sortedBy { it.first().subject }
                            for (visit in if (direction == "ascending") ordered else ordered.reversed()) {
                                run(visit, direction, roster)
                            }
                        }
                    }
                    for (original in visits) for (probe in visits) {
                        val a = original.first()
                        val b = probe.first()
                        if (a.subject != b.subject && a.distance != b.distance) continue
                        val kind = when {
                            a.visit == b.visit -> "repeat"
                            a.subject == b.subject -> "alternate"
                            else -> "other"
                        }
                        val source = "$kind-" + a.visit
                        val solo = solos.getValue(a.visit)
                        if (solo.ids.isEmpty()) {
                            out.evidence("U", set.name, b.visit, source, "no_reference")
                        } else {
                            // Each duplicate test starts with exactly the independently
                            // completed original, never a prior attempt at re-enrollment.
                            val copy = HeadRoster()
                            check(copy.register(a.subject, solo.records.single()) == "registered")
                            run(probe, source, copy)
                        }
                    }
                    out.flush()
                }
            }
        }
    }
}
