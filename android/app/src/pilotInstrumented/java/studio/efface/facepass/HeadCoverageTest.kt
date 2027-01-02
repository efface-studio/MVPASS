package studio.efface.facepass

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HeadCoverageTest {
    private val direct = Vector.from(FloatArray(DIM).apply { this[0] = 1f })
    private val other = Vector.from(FloatArray(DIM).apply { this[1] = 1f })
    private val similar = Vector.from(FloatArray(DIM).apply { this[0] = 0.6f; this[1] = 0.8f })

    private fun exposures(feature: Vector = direct): List<StudyExposure> {
        val front = TrialPose(0.0, 0.5, 0.0, 0.75, 0.0, 0.0, 0.0,
            0.5, Point(0.5, 0.3), 0.2, 0.21, 0.04)
        val angles = listOf(front, front.copy(offset = 0.22, yaw = -27.0),
            front.copy(offset = -0.22, yaw = 27.0), front.copy(vertical = 0.4, pitch = -14.0),
            front.copy(vertical = 0.6, pitch = 14.0))
        return List(15) { i ->
            StudyExposure(i * 170L, Point(100.0, 100.0), 128.0, angles[i / 3], 0.9,
                i.toLong(), StudySides(feature, feature), 0.9f)
        }
    }

    @Test fun agreementIsOnlyAPoseCandidateAndOverlapStillBlocksTemplates() {
        val first = StudyCoverage(exposures())
        assertEquals("candidate", first.state)
        assertEquals(List(5) { 3 }, first.counts)
        assertTrue(first.conflicts(first))
        assertTrue(first.conflicts(StudyCoverage(exposures(similar))))
        assertFalse(first.conflicts(StudyCoverage(exposures(other))))
    }

    @Test fun aSingleSwitchedFrameCannotBecomeAnEnrollmentCandidate() {
        val original = exposures()
        val donor = exposures(similar)
        for (i in original.indices) {
            val mixed = original.toMutableList().apply { set(i, donor[i]) }
            val audit = StudyCoverage(mixed)
            assertTrue(audit.changes > 0)
            assertEquals("changed", audit.state)
        }
    }

    @Test fun duplicatedOrUnqualifiedObservationsCannotFillFiveDirections() {
        val frames = exposures()
        val missing = frames.dropLast(1)
        val repeat = frames.last().copy(signature = missing.last().signature)
        assertEquals("directions", StudyCoverage(missing + repeat).state)
        val dim = frames.last().copy(presentation = 0.59f)
        assertEquals("directions", StudyCoverage(missing + dim).state)
        assertEquals("no_front", StudyCoverage(frames.drop(3)).state)
        val fast = frames.mapIndexed { i, sample -> sample.copy(time = i * 10L) }
        assertEquals("directions", StudyCoverage(fast).state)
    }
}
