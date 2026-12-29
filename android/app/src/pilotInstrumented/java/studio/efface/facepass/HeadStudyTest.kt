package studio.efface.facepass

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.StringWriter

class HeadStudyTest {
    private val direct = Vector.from(FloatArray(DIM).apply { this[0] = 1f })
    private val other = Vector.from(FloatArray(DIM).apply { this[1] = 1f })
    private val noConsensus = TrialMatcher.Result("ambiguous")

    private fun view(i: Int, vector: Vector = direct) = StudyView(
        Vector.from(FloatArray(DIM).apply { this[if (vector === direct) 0 else 1] = 1f }),
        vector, vector, vector, vector, vector,
        Point(40.0, 50.0), 86.0, false, i.toLong(),
        StudyRegions(doubleArrayOf(1.0), doubleArrayOf(1.0), vector, vector, vector, vector, vector)
    )

    private fun fixed(score: Double) = StudyScores(score, DoubleArray(3) { score })
    private fun vote(score: Double) = StudyVote(true, DoubleArray(3) { score }, fixed(score), fixed(score), 0.75)

    @Test fun samplerLeavesCameraPixelsAloneAndClearsItsBuffers() {
        val pixels = FloatArray(PIXELS) { 200f }
        val buffers = mutableListOf<FloatArray>()
        val regions = StudyRegionSampler().measure(pixels) { snapshot ->
            buffers.add(snapshot)
            when (buffers.size) {
                1 -> {
                    assertEquals(127.5f, snapshot[0], 0f)
                    assertEquals(200f, snapshot[62 * SIDE + 56], 0f)
                }
                2, 5 -> assertEquals(127.5f, snapshot[52 * SIDE + 56], 0f)
                3 -> assertEquals(163.75f, snapshot[52 * SIDE + 56], 0f)
                4 -> assertEquals(133.875f, snapshot[0], 0.001f)
            }
            direct
        }
        assertEquals(5, buffers.size)
        assertTrue(pixels.all { it == 200f })
        assertTrue(buffers.all { plane -> plane.all { it == 0f } })
        assertTrue(regions.brow.all { it == 0.0 })
        assertTrue(regions.nose.all { it == 0.0 })
    }

    @Test fun noIdentityMayOverrideAnExistingDifferentWholeGalleryMatch() {
        val votes = listOf(vote(0.45), vote(0.98))
        val former = TrialMatcher.Result("match", 0)
        assertEquals("ambiguous", StudyRanks.decide(votes, former).result.reason)
        assertEquals("ambiguous", StudyRanks.decide(votes + vote(0.80), noConsensus).result.reason)
        assertEquals("ambiguous", StudyRanks.decide(listOf(vote(0.90).copy(single = false)), noConsensus).result.reason)
    }

    @Test fun directAndBothIndependentScoresNeedThreeFrameAndVisitMargins() {
        val selected = vote(0.93)
        val weak = vote(0.60)
        fun contested(field: StudyScores) = field.copy(frames = doubleArrayOf(0.60, 0.90, 0.60))
        val rivals = listOf(
            weak.copy(direct = doubleArrayOf(0.60, 0.60, 0.90)),
            weak.copy(primary = contested(weak.primary)),
            weak.copy(score = contested(weak.score)),
            weak.copy(primary = fixed(0.90)),
            weak.copy(score = fixed(0.90), minimum = 0.95)
        )
        for (rival in rivals) {
            assertEquals("ambiguous", StudyRanks.decide(listOf(selected, rival), noConsensus).result.reason)
        }
        assertEquals(0, StudyRanks.decide(listOf(selected, weak), noConsensus).result.index)
        assertEquals(1, StudyRanks.decide(listOf(weak, selected), noConsensus).result.index)
    }

    @Test fun lowAndContradictorySupportRemainDistinct() {
        val weak = vote(0.61)
        assertEquals("unknown", StudyRanks.decide(listOf(weak), noConsensus).result.reason)
        val conflicting = weak.copy(score = StudyScores(0.61, doubleArrayOf(0.64, 0.84, 0.63)))
        assertEquals("ambiguous", StudyRanks.decide(listOf(conflicting), noConsensus).result.reason)
        val incomplete = StudyVisit(listOf(view(1))).compare(emptyList())
        assertEquals("incomplete", incomplete.primary.result.reason)
        assertEquals("incomplete", incomplete.original.result.reason)
    }

    @Test fun missingOrRepeatedFramesCannotQualifyAsAnExplicitRejection() {
        val first = StudySupport(StudySamples(List(5) { view(it + 10) }))
        val probes = List(3) { view(it, other) }
        val seen = StudyVisit(probes).compare(listOf(first))
        assertEquals("unknown", seen.primary.result.reason)
        val repeated = StudyVisit(List(3) { probes[0] }).compare(listOf(first))
        assertEquals("changed", repeated.primary.result.reason)
        assertEquals("unknown", repeated.original.result.reason)
        assertEquals("incomplete", StudyVisit(probes.take(2)).compare(listOf(first)).primary.result.reason)
    }

    @Test fun simultaneousEvidenceUsesTheSameFeaturesAndDoesNotLeakAcrossVisits() {
        val original = StringWriter()
        val candidate = StringWriter()
        val log = HeadEvidence(candidate, original)
        val enrolled = List(5) { view(it + 11) }
        val target = HeadFrame(File("test"), "00000_0000", "probe", "hd", "A", 650, "front", 0)
        val records = listOf(enrolled.map { it.direct })
        val initial = List(3) { view(it) }
        val changed = List(3) { view(it + 3, other) }
        HeadPairing(true).use { pairing ->
            log.evidence("marker")
            enrolled.forEach(pairing::remember)
            for (frames in listOf(initial, changed)) {
                val observations = frames.map { it.direct }
                frames.forEach(pairing::remember)
                pairing.write(observations, records, listOf("A"), "sim", target, log)
                pairing.release(observations)
            }
        }
        assertEquals(original.toString(), candidate.toString())
        assertTrue("marker\n" in original.toString())
        assertTrue("\tmatch\tA\t" in candidate.toString())
        assertTrue("\tunknown\t-\t" in candidate.toString())
    }
}
