package studio.efface.facepass

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.StringWriter

class HeadScaleRosterTest {
    private fun visit(id: String) = HeadFrame(
        File("scale-hd"), "00001_0000", "reference", "hd", id, 650, "", 0
    )

    private fun distinct(axis: Int) = List(5) {
        Vector.from(FloatArray(DIM).apply { this[axis] = 1f })
    }

    @Test fun syntheticPoolPreservesOverlapsButCannotAcceptIncompleteEnrollment() {
        val scale = HeadScale()
        val out = StringWriter()
        val ids = "ABCDEFGHIJKLMNO"
        for ((i, ch) in ids.withIndex()) {
            // First and last collide. Second is individually ineligible.
            val features = distinct(i % (ids.length - 1)).take(if (i == 1) 4 else 5)
            val id = ch.toString()
            scale.register(id, features, "hd-650", visit(id), out)
        }
        val plans = scale.plans("hd-650", out)
        assertEquals(38, plans.size)
        assertFalse("single-B-hd-650" in plans)
        assertEquals("O", plans.getValue("single-O-hd-650").labels)
        assertEquals("A", plans.getValue("seq-2-hd-650").labels)
        assertEquals("AC", plans.getValue("seq-3-hd-650").labels)
        assertEquals("O", plans.getValue("rev-1-hd-650").labels)
        assertEquals("ACDEFGHIJKLMN", plans.getValue("seq-15-hd-650").labels)
        assertEquals("ONMLKJIHGFEDC", plans.getValue("rev-15-hd-650").labels)
        assertEquals("ACDEFGHIJKLMNO", plans.getValue("pool-15-hd-650").labels)
        assertEquals("ONMLKJIHGFEDCA", plans.getValue("back-15-hd-650").labels)
        val rows = out.toString().lineSequence()
        assertEquals(24, rows.count { it.startsWith("G\t") })
        assertEquals(91, rows.count { it.startsWith("P\t") })
        assertTrue("G\thd-650\tseq\tAB\tA" in rows)
        assertTrue("G\thd-650\tback\tONM\tONM" in rows)
        assertTrue(rows.any { it.startsWith("P\thd-650\tA\tO\t1\t") })
        assertFalse(rows.any { it.startsWith("O\t") })
    }

    @Test fun noEligibleReferencesRemainEmptyAcrossAllAttemptSizes() {
        val scale = HeadScale()
        val out = StringWriter()
        for (ch in "ABCDEFGHIJKLMNO") {
            val id = ch.toString()
            scale.register(id, emptyList(), "hd-650", visit(id), out)
        }
        val plans = scale.plans("hd-650", out)
        assertEquals(24, plans.size)
        assertTrue(plans.values.all { it.labels == "-" })
        HeadPairing(true).use { pairing ->
            for (group in plans.values) {
                val partial = group.compare(emptyList(), pairing)
                assertEquals("incomplete", partial.original.result.reason)
                assertEquals("incomplete", partial.primary.result.reason)
            }
        }
    }
}
