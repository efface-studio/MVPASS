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
        when (vector) {
            direct, other -> Vector.from(FloatArray(DIM).apply { this[if (vector === direct) 0 else 1] = 1f })
            else -> vector
        },
        vector, vector, vector, vector, vector,
        Point(40.0, 50.0), 86.0, false, i.toLong(),
        StudyRegions(doubleArrayOf(1.0), doubleArrayOf(1.0), vector, vector, vector, vector, vector,
            StudySides(vector, vector), StudySides(vector, vector))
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
                6, 7, 8, 9 -> {
                    assertEquals(127.5f, snapshot[52 * SIDE + 56], 0.0f)
                    assertEquals(200f, snapshot[80 * SIDE + 56], 0.0f)
                }
            }
            direct
        }
        assertEquals(9, buffers.size)
        assertTrue(pixels.all { it == 200f })
        assertTrue(buffers.all { plane -> plane.all { it == 0f } })
        assertTrue(regions.brow.all { it == 0.0 })
        assertTrue(regions.nose.all { it == 0.0 })
    }

    @Test fun regionBuffersAreWipedAfterFailedInference() {
        var failed: FloatArray? = null
        val outcome = runCatching {
            StudyRegionSampler().measure(FloatArray(PIXELS) { 60f }) {
                failed = it
                throw IllegalStateException("model")
            }
        }
        assertTrue(outcome.exceptionOrNull() is IllegalStateException)
        assertTrue(checkNotNull(failed).all { it == 0f })
    }

    @Test fun lightingCorrectionCannotReplaceWeakDirectOrOvalEvidence() {
        assertEquals(0.80, boundedSupport(0.80, 0.62, 0.66, 0.80, 0.95, 0.32), 1e-7)
        val penalized = boundedSupport(0.80, 0.62, 0.66, 0.69, 0.95, 0.32)
        assertEquals((1.6 + 0.69 + 0.95 + 0.32) / 5, penalized, 1e-7)
        assertTrue(boundedSupport(0.80, 0.62, 0.66, 0.80, 0.74, 0.32) < 0.75)
        assertTrue(boundedSupport(0.80, 0.78, 0.66, 0.80, 0.95, 0.32) < 0.75)
        assertTrue(boundedSupport(0.80, 0.62, 0.78, 0.80, 0.95, 0.32) < 0.75)
    }

    @Test fun noIdentityMayOverrideAnExistingDifferentWholeGalleryMatch() {
        val votes = listOf(vote(0.45), vote(0.98))
        val former = TrialMatcher.Result("match", 0)
        assertEquals("changed", StudyRanks.decide(votes, TrialMatcher.Result("changed")).result.reason)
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

    @Test fun missingSpatialGradientCannotBeInterpretedAsOcclusion() {
        val roster = listOf(StudySupport(StudySamples(List(5) { view(it + 11) })))
        val probes = List(3) { i ->
            val flat = StudyRegions(doubleArrayOf(0.0), doubleArrayOf(1.0),
                direct, direct, direct, direct, direct, StudySides(direct, direct), StudySides(direct, direct))
            if (i == 1) view(i).copy(regions = flat) else view(i)
        }
        val outcomes = StudyVisit(probes).compare(roster)
        assertEquals("changed", outcomes.primary.result.reason)
        assertEquals("match", outcomes.original.result.reason)
    }

    @Test fun contradictoryRegionCannotSupplyAMatchOrARejection() {
        val roster = listOf(StudySupport(StudySamples(List(5) { view(it + 11) })))
        val inconsistent = StudyRegions(doubleArrayOf(1.0), doubleArrayOf(1.0),
            direct, direct, direct, other, direct, StudySides(direct, direct), StudySides(direct, direct))
        val probes = listOf(view(1), view(2), view(3).copy(regions = inconsistent))
        val compared = StudyVisit(probes).compare(roster)
        assertEquals("changed", compared.primary.result.reason)
        assertEquals("match", compared.original.result.reason)
    }

    @Test fun oneSimilarButChangedFrameCannotBeOutvotedByTheOtherTwo() {
        val roster = listOf(StudySupport(StudySamples(List(5) { view(it + 11) })))
        val similar = Vector.from(FloatArray(DIM).apply { this[0] = 0.90f; this[1] = 0.40f })
        assertTrue(similar.similarity(direct) in 0.80..0.95)
        for (i in 0..2) {
            val probes = List(3) { if (it == i) view(it, similar) else view(it) }
            val compared = StudyVisit(probes).compare(roster)
            assertEquals("match", compared.original.result.reason)
            assertEquals("changed", compared.primary.result.reason)
        }
    }

    @Test fun coveredUpperFaceRequiresSeveralDifferentSupports() {
        val neutral = Vector.from(FloatArray(DIM).apply { this[0] = 0.8f; this[1] = 0.6f })
        fun observation(i: Int, lower: Vector): StudyView {
            val regions = StudyRegions(doubleArrayOf(0.5, kotlin.math.sqrt(0.75)), doubleArrayOf(1.0),
                neutral, neutral, direct, neutral, neutral,
                StudySides(direct, direct), StudySides(lower, lower))
            return view(i, neutral).copy(masked = direct, maskedMirrored = direct, regions = regions)
        }
        val faces = List(5) { i ->
            val regions = checkNotNull(view(i).regions)
            view(i).copy(regions = StudyRegions(doubleArrayOf(1.0, 0.0), regions.nose,
                direct, direct, direct, direct, direct, regions.strip, regions.lower))
        }
        val support = StudySupport(StudySamples(faces))
        val clear = support.compare(StudySamples(List(3) { observation(it, direct) }))
        val broken = support.compare(StudySamples(List(3) { observation(it, other) }))
        assertEquals(1.0, clear.score.pooled, 1e-6)
        assertTrue(broken.score.pooled < broken.minimum)
    }

    @Test fun matchingMaskedRegionsAloneCannotOverrideWeakFullFaceEvidence() {
        val dim = Vector.from(FloatArray(DIM).apply { this[0] = 0.6f; this[1] = 0.8f })
        val visible = Vector.from(FloatArray(DIM).apply { this[0] = 0.8f; this[1] = 0.6f })
        val pair = StudySides(direct, direct)
        fun regions(brow: DoubleArray, soft: Vector, corrected: Vector, broad: Vector) = StudyRegions(
            brow, doubleArrayOf(1.0), direct, broad, soft, corrected, broad, pair, pair)
        val enrolled = StudySamples(List(5) {
            view(it).copy(regions = regions(doubleArrayOf(1.0, 0.0), direct, direct, direct))
        })
        val support = StudySupport(enrolled)
        fun vote(raw: Vector, corrected: Vector, soft: Vector, broad: Vector): StudyVote {
            val poses = List(3) {
                view(it, raw).copy(masked = direct, maskedMirrored = direct,
                    regions = regions(doubleArrayOf(0.3, kotlin.math.sqrt(0.91)), soft, corrected, broad))
            }
            return support.compare(StudySamples(poses))
        }
        val confirmed = vote(dim, dim, direct, direct)
        assertEquals(1.0, confirmed.score.frames.min(), 1e-6)
        val dimOriginal = vote(dim, visible, visible, visible)
        val dimCorrected = vote(visible, dim, visible, visible)
        val maskedOnly = vote(dim, dim, direct, visible)
        for (weak in listOf(dimOriginal, dimCorrected, maskedOnly)) {
            assertTrue(weak.single)
            assertTrue(weak.score.pooled < weak.minimum)
        }
    }

    @Test fun onlyTheCorrespondingTimeInTheSameSceneCanBeSubstituted() {
        fun sequence(name: String, vector: Vector, distance: Int = 950): HeadSequence {
            val frames = List(3) { i ->
                HeadFrame(File("test"), "00000_000" + i, "probe", "hd", name, distance, "near", i * 100L)
            }
            return HeadSequence(frames, List(3) { vector })
        }
        val a = sequence("A", direct)
        val b = sequence("B", other)
        for (i in 0..2) {
            val mixed = a.replaceWith(b, i)
            assertEquals(other, mixed[i])
            assertEquals(2, mixed.count { it === direct })
        }
        val short = HeadSequence(b.frames, b.features.take(2))
        assertTrue(a.replaceWith(short, 0).isEmpty())
        assertTrue(runCatching { a.replaceWith(a, 1) }.isFailure)
        assertTrue(runCatching { a.replaceWith(sequence("B", other, 1250), 2) }.isFailure)
        val skewed = HeadSequence(b.frames.map { it.copy(ms = it.ms + 1) }, b.features)
        assertTrue(runCatching { a.replaceWith(skewed, 0) }.isFailure)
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
