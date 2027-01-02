package studio.efface.facepass

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Deterministic vectors exercise all swaps without camera access or saved templates. */
class HeadArcSafetyTest {
    private fun sample(slot: Int, offset: Double, component: Int = 0): StudyView {
        val v = Vector.from(FloatArray(DIM).apply { this[component] = 1f })
        return StudyView(v, v, v, v, v, v, Point(100.0, 100.0), 95.0, false, slot.toLong(),
            StudyRegions(doubleArrayOf(1.0), doubleArrayOf(1.0), v, v, v, v, v,
                StudySides(v, v), StudySides(v, v)), offset)
    }

    private val base = listOf(0.0, -0.2, 0.2, 0.0, 0.0).mapIndexed { i, offset -> sample(i, offset) }
    private val left = List(5) { sample(it + 5, -0.22 - 0.06 * it) }
    private val right = List(5) { sample(it + 10, 0.22 + 0.06 * it) }

    @Test fun aCompleteOrdinaryEnrollmentAndBothTurnsAreRequired() {
        val selected = StudyArc.bank(base, right, left)
        assertEquals("confirmed", selected.reason)
        assertEquals(listOf(base[0], left[2], right[2], left[4], right[4]), selected.views)
        assertNull(StudyArc.bank(base.take(4), right, left).views)
        assertNull(StudyArc.bank(base, right.takeLast(4), left).views)
        assertNull(StudyArc.bank(base, left, left).views)
        assertNull(StudyArc.bank(base, right, left.map { it.copy(compact = true) }).views)
        assertNull(StudyArc.bank(base, right, left.map { it.copy(turn = Double.NaN) }).views)
        val frozen = left.toMutableList().apply { set(2, left[1]) }
        assertNull(StudyArc.bank(base, frozen, right).views)
    }

    @Test fun everySingleAndCompoundTrackSubstitutionIsRejected() {
        for ((i, sequence) in listOf(left, right).withIndex()) {
            for (mask in 1..31) {
                val replacement = sequence.mapIndexed { bit, original ->
                    if (mask and (1 shl bit) == 0) original else sample(20 + bit, original.turn, 1)
                }
                assertNull(StudyArc.bank(base, replacement, if (i == 0) right else left).views)
            }
        }
    }

    @Test fun angularEvidenceCannotCombineDifferentReferenceImagesOrRemoveDetail() {
        val probes = left.takeLast(3)
        val wrong = sample(70, -0.4, 1)
        assertTrue(StudyArcSupport.agrees(probes, left))
        assertFalse(StudyArcSupport.agrees(probes, right))
        assertFalse(StudyArcSupport.agrees(probes, left.drop(1)))
        assertFalse(StudyArcSupport.agrees(probes.dropLast(1), left))
        assertFalse(StudyArcSupport.agrees(probes.dropLast(1) + right.last(), left))
        assertFalse(StudyArcSupport.agrees(probes.map { it.copy(turn = Double.NaN) }, left))
        assertFalse(StudyArcSupport.agrees(probes.map { it.copy(regions = null) }, left))
        // The low-pass and masked channels all support the candidate, but its
        // unfiltered appearance does not.
        assertFalse(StudyArcSupport.agrees(probes, left.map { it.copy(direct = wrong.direct) }))
        assertFalse(StudyArcSupport.agrees(probes, left.map { it.copy(mirrored = wrong.mirrored) }))
        assertFalse(StudyArcSupport.agrees(probes, left.map { it.copy(regions = wrong.regions) }))
        // Every exposure has an apparent reference, just not the same one.
        val mixed = probes.dropLast(1) + wrong
        assertFalse(StudyArcSupport.agrees(mixed, left.dropLast(1) + wrong))
    }

    @Test fun threeSignedMeasurementsMustAgreeBeforeRouting() {
        assertTrue(StudyArc.turned(left.takeLast(3)))
        assertTrue(StudyArc.turned(right.takeLast(3)))
        assertFalse(StudyArc.turned(right.takeLast(2)))
        assertFalse(StudyArc.turned(left.takeLast(2) + right.last()))
        assertFalse(StudyArc.turned(left.takeLast(2) + left.first()))
        assertNull(StudyArc.veto(left.takeLast(3), base))
    }
}
