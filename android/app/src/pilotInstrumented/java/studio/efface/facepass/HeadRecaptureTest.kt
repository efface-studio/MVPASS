package studio.efface.facepass

import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class HeadRecaptureTest {
    private val face = Face(Point(160.0, 160.0), 100.0, -40.0, listOf(
        Point(140.0, 144.0), Point(180.0, 144.0), Point(176.0, 166.0),
        Point(145.0, 190.0), Point(175.0, 190.0)
    ))
    private fun reading(dx: Double = 0.0): StudyOblique.Sample {
        val view = face.copy(marks = face.marks.map { Point(it.x + dx, it.y) })
        return StudyOblique.Sample(view, view, false)
    }

    private fun rejects(reason: String, block: () -> Unit) {
        val issue = runCatching(block).exceptionOrNull()
        assertTrue(issue is Retry && issue.reason == reason)
    }

    @Test fun validMeasurementsAndEnrollmentAreNeverRetried() {
        for (compact in listOf(true, false)) {
            val measured = reading()
            val sides = mutableListOf<Int>()
            assertSame(measured, StudyRecapture.acquire(face, 480, compact, true) { size, filtered ->
                assertEquals(compact, filtered)
                sides.add(size)
                measured
            })
            assertEquals(listOf(if (compact) 250 else 200), sides)
        }
        var calls = 0
        rejects("geometry:length") {
            StudyRecapture.acquire(face, 480, false, false) { _, _ ->
                calls++
                throw Retry("geometry:length")
            }
        }
        assertEquals(1, calls)
    }

    @Test fun agreementKeepsAnObservedGrid() {
        val center = reading(1.0)
        val alternatives = listOf(reading(), center, reading(2.0), reading(1.0)).iterator()
        val sizes = mutableSetOf<Int>()
        val kept = StudyRecapture.acquire(face, 480, false, true) { size, filtered ->
            assertTrue(sizes.add(size))
            if (!filtered) throw Retry("geometry:mesh")
            alternatives.next()
        }
        assertSame(center, kept)
    }

    @Test fun clampedCropsAndIsolatedSuccessAreInsufficient() {
        var calls = 0
        rejects("geometry:shape") {
            StudyRecapture.acquire(face, 150, false, true) { _, _ ->
                calls++
                throw Retry("geometry:shape")
            }
        }
        assertEquals(1, calls)
        rejects("geometry:mesh") {
            StudyRecapture.acquire(face, 480, false, true) { size, _ ->
                if (size == 150) reading() else throw Retry("geometry:mesh")
            }
        }
    }

    @Test fun changesAndConflictsStopTheEntireObservation() {
        for (why in listOf("crowd", "changed", "model", "coordinate:eye", "geometry:direction",
            "geometry:attitude", "geometry:plane", "landmarks", "presentation", "closer")) {
            var calls = 0
            rejects(why) {
                StudyRecapture.acquire(face, 480, false, true) { _, _ ->
                    calls++
                    throw Retry(why)
                }
            }
            assertEquals(1, calls)
            rejects(why) {
                StudyRecapture.acquire(face, 480, false, true) { size, filtered ->
                    if (!filtered) throw Retry("geometry:mesh")
                    if (size == 275) throw Retry(why)
                    reading()
                }
            }
        }
        for (conflict in listOf(reading(8.0), reading().copy(aligned = reading(9.0).aligned),
            reading().copy(measured = face.copy(marks = face.marks.map { Point(320 - it.x, it.y) }.let {
                listOf(it[1], it[0], it[2], it[4], it[3])
            })))) {
            rejects("changed") {
                StudyRecapture.acquire(face, 480, false, true) { size, filtered ->
                    if (!filtered) throw Retry("geometry:mesh")
                    if (size == 275) conflict else reading()
                }
            }
        }
    }
}
