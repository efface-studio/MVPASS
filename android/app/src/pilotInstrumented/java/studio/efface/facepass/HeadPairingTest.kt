package studio.efface.facepass

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.sqrt

/** No Android camera, image fixtures, personal data, or network are needed. */
class HeadPairingTest {
    private fun unit(cosine: Double): Vector = Vector.from(FloatArray(DIM).apply {
        this[0] = cosine.toFloat()
        this[1] = sqrt(1 - cosine * cosine).toFloat()
    })

    private fun frame(i: Int, score: Double = 1.0, mirrored: Double = score) =
        StudyView(unit(score), unit(mirrored), unit(score), unit(mirrored),
            unit(score), unit(mirrored), Point(130.0, 105.0), 75.0, false, i.toLong())

    private val roster = listOf(List(5) { frame(it + 10) })
    private fun assess(probes: List<StudyView>, records: List<List<StudyView>>) =
        StudyComparison.assess(probes, records.map(::StudyTemplate))
    private val stable = List(3) { frame(it) }

    @Test fun lowBandKeepsChannelsDistinctAndLeavesEdgesUnmodified() {
        val input = FloatArray(PIXELS)
        val output = FloatArray(PIXELS)
        val center = SIDE * SIDE + SIDE * (SIDE / 2) + SIDE / 2
        input[center] = 128f
        input[0] = 13f
        val filter = StudyBand()
        filter.lowPass(input, output)
        assertEquals(128f, input[center], 0f)
        assertEquals(18f, output[center], 0f)
        assertEquals(12f, output[center + SIDE], 0f)
        assertEquals(8f, output[center - SIDE - 1], 0f)
        assertEquals(13f, output[0], 0f)
        assertEquals(141f, output.sum(), 0f)
        input.fill(0f)
        filter.lowPass(input, output)
        assertTrue(output.all { it == 0f })
    }

    @Test fun eyeAttenuationOnlyChangesItsOwnPlanarBuffer() {
        val pixels = FloatArray(PIXELS) { 255f }
        StudyBand().attenuateEyes(pixels)
        for (channel in 0..2) {
            val base = channel * SIDE * SIDE
            assertEquals(127.5f, pixels[base + 49 * SIDE], 0f)
            assertEquals(191.25f, pixels[base + 63 * SIDE], 0f)
            assertEquals(255f, pixels[base + 67 * SIDE], 0f)
        }
    }

    @Test fun compactPoseDistributionsCanOnlyRaiseTheRequiredCosine() {
        val tight = StudyTemplate(roster.single())
        assertEquals(1.0, tight.required, 1e-7)
        val visit = List(3) { frame(it, 0.87) }
        assertEquals("unknown", StudyComparison.assess(visit, listOf(tight)).result.reason)
    }

    @Test fun eachSpatialBandMustRemainStable() {
        for (bad in listOf(stable.last().copy(low = unit(0.2)),
            stable.last().copy(lowMirrored = unit(0.2)), stable.last().copy(masked = unit(0.2)),
            stable.last().copy(maskedMirrored = unit(0.2)))) {
            assertEquals("changed", assess(stable.take(2) + bad, roster).result.reason)
        }
    }

    @Test fun requiresThreeIndependentObservations() {
        val one = assess(stable.take(1), roster)
        assertEquals("incomplete", one.result.reason)
        assertEquals("empty", assess(stable, emptyList()).result.reason)
        assertEquals("changed", assess(List(3) { stable.first() }, roster).result.reason)
        val moved = stable.take(2) + stable.last().copy(center = Point(40.0, 110.0))
        assertEquals("changed", assess(moved, roster).result.reason)
        val changed = stable.take(2) + frame(2, 0.60).copy(compact = true)
        assertEquals("changed", assess(changed, roster).result.reason)
    }

    @Test fun registrationCannotUseCompactOrMissingEvidence() {
        val poses = roster.single()
        for (bad in listOf(poses.take(4), poses.take(4) + poses.last().copy(compact = true))) {
            assertTrue(runCatching { StudyTemplate(bad) }.exceptionOrNull() is IllegalArgumentException)
        }
    }

    @Test fun disagreementEvenInOneOrientationIsNotARejection() {
        val probes = stable.take(2) + frame(2, 1.0, 0.20)
        val decision = assess(probes, roster)
        assertEquals("changed", decision.result.reason)
        assertNull(decision.result.index)
    }

    @Test fun singleStrongFrameDoesNotCountAsRejection() {
        val probes = listOf(frame(0), frame(1, 0.65), frame(2, 0.63))
        val decision = assess(probes, roster)
        assertEquals("ambiguous", decision.result.reason)
        assertNull(decision.result.index)
    }

    @Test fun transformedEvidenceCannotOverrideDirectRefusal() {
        val indirect = stable.map { it.copy(direct = unit(0.25)) }
        val records = listOf(List(5) { i ->
            val pose = Vector.from(FloatArray(DIM).apply {
                this[0] = 0.88f
                this[i + 2] = sqrt(1f - this[0] * this[0])
            })
            frame(i + 10).copy(direct = pose, low = pose, mirrored = pose, lowMirrored = pose)
        })
        val decision = assess(indirect, records)
        assertTrue(decision.scores.single() > 0.75)
        assertEquals("ambiguous", decision.result.reason)
        assertNull(decision.result.index)
    }

    @Test fun symmetricEvidenceCanVetoButCannotReplaceTheDirectMatcher() {
        val views = List(3) { frame(it, 0.45, 0.95) }
        val direct = TrialMatcher.identify(views.map { it.direct }, roster.map { r -> r.map { it.direct } })
        assertEquals(0, direct.index)
        val denied = assess(views, roster)
        assertEquals("unknown", denied.result.reason)
        assertNull(denied.result.index)
        assertEquals(0.7, denied.scores.single(), 1e-6)

        val conflict = assess(stable, roster + listOf(List(5) { frame(it + 20, 0.9) }))
        assertEquals("ambiguous", conflict.result.reason)
        assertNull(conflict.result.index)
        val confirmed = assess(stable, roster)
        assertEquals("match", confirmed.result.reason)
        assertEquals(0, confirmed.result.index)
    }
}
