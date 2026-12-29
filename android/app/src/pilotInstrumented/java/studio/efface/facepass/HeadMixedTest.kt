package studio.efface.facepass

import androidx.test.platform.app.InstrumentationRegistry
import com.google.mlkit.vision.face.FaceDetection
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.Writer

/** A development-only negative control. Raw labels generate the permutation and
 * audit rows, never a selector or a threshold in StudyVisit. */
internal class HeadSequence(val frames: List<HeadFrame>, val features: List<Vector>) {
    val start = frames.first()
    init {
        require(frames.size == 3 && frames.all { it.task == "probe" })
        require(features.size <= frames.size)
    }

    fun replaceWith(other: HeadSequence, position: Int): List<Vector> {
        require(position in frames.indices && start.subject != other.start.subject)
        require(frames.indices.all { i ->
            val f = frames[i]
            val donor = other.frames[i]
            f == donor.copy(key = f.key, subject = f.subject)
        })
        // A missing observation cannot be reconstructed from a shorter list.
        if (features.size != 3 || other.features.size != 3) return emptyList()
        return features.mapIndexed { i, observed -> if (i == position) other.features[i] else observed }
    }
}

/** Explicit opt-in. Each camera is checked against its own complete single,
 * forward, reverse and maximum rosters. A match of ANY identity is an error. */
class HeadMixedTest {
    @Test fun mixed() {
        val args = InstrumentationRegistry.getArguments()
        assumeTrue(args.getString("mixed") == "true")
        val inputs = headSets()
        require(inputs.distinct().size == inputs.size)
        headEvidence(inputs.first().parentFile, "mixed") { output, pairing ->
            require(output is HeadEvidence && pairing != null)
            FaceDetection.getClient(kioskDetectorOptions()).use { detector ->
                TrialLandmarks(Replay.context).use { mesh ->
                    TrialModels(Replay.context).use { models ->
                        val sampler = HeadSampler()
                        for (set in inputs) {
                            val batches = HeadFrame.schedule(set, scale = set.name.startsWith("scale-"))
                            runSet(batches, output, pairing) { batch ->
                                batch.mapNotNull { sampler.sample(it, detector, mesh, models, output, pairing) }
                            }
                            output.flush()
                        }
                    }
                }
            }
        }
    }

    private fun runSet(
        batches: List<List<HeadFrame>>, output: HeadEvidence, pairing: HeadPairing,
        sample: (List<HeadFrame>) -> List<Vector>
    ) {
        require(batches.map { it.first().camera }.distinct().size == 1)
        val rosters = linkedMapOf<String, HeadRoster>()
        val orders = linkedMapOf<String, HeadOrder>()
        val scales = linkedMapOf<String, HeadScale>()
        val groups = linkedMapOf<String, HeadScale.Group>()
        for (batch in batches.filter { it.first().task == "reference" }) {
            val first = batch.first()
            val views = sample(batch)
            val source = first.camera + "-" + first.distance
            if (first.dir.name.startsWith("scale-")) {
                val plan = scales.getOrPut(source) { HeadScale() }
                plan.register(first.subject, views, source, first, output)
                continue
            }
            val roster = rosters.getOrPut(source) { HeadRoster() }
            val order = orders.getOrPut(source) { HeadOrder() }
            require(order.candidates.put(first.subject, views) == null)
            val status = roster.register(first.subject, views)
            output.evidence("R", first.dir.name, first.visit, source, roster.labels, status)
        }
        require(orders.isEmpty() != scales.isEmpty())
        for ((source, order) in orders) rosters.putAll(order.alternatives(source, output))
        rosters.forEach { (source, roster) ->
            groups[source] = HeadScale.Group(roster.ids.toList(), roster.records.toList())
        }
        scales.forEach { (source, scale) -> groups.putAll(scale.plans(source, output)) }

        val probes = batches.filter { it.first().task == "probe" }
        val scenes = probes.groupBy { Triple(it.first().distance, it.first().condition, it.map(HeadFrame::ms)) }
        require(scenes.isNotEmpty())
        for (scene in scenes.values) {
            require(scene.map { it.first().subject }.distinct().size > 1)
            val visits = scene.map { HeadSequence(it, sample(it)) }
            for (primary in visits) for (donor in visits) {
                if (primary.start.subject == donor.start.subject) continue
                for (i in primary.frames.indices) {
                    val mixed = primary.replaceWith(donor, i)
                    for ((source, roster) in groups) {
                        val result = roster.compare(mixed, pairing)
                        fun emit(out: Writer, decision: StudyDecision) {
                            val winner = decision.result.index?.let { roster.ids[it] } ?: "-"
                            out.evidence("X", primary.start.dir.name, primary.start.visit, donor.start.visit,
                                i, source, roster.labels, decision.result.reason, winner)
                        }
                        emit(output.original, result.original)
                        emit(output.candidate, result.primary)
                    }
                }
            }
            for (visit in visits) pairing.release(visit.features)
            output.flush()
        }
        pairing.clear()
    }
}
