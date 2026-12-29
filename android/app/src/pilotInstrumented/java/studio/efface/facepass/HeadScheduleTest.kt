package studio.efface.facepass

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class HeadScheduleTest {
    @Test fun newSyntheticSubjectsStillRequireCompleteSingleSubjectBatches() {
        val folder = File(Replay.context.cacheDir, "schedule-" + System.nanoTime())
        check(folder.mkdir())
        val index = File(folder, "frames.tsv")
        try {
            fun parse(ids: String, task: String = "reference"): List<HeadFrame> {
                index.writeText(ids.mapIndexed { i, id ->
                    "00000_" + i.toString().padStart(4, '0') + "\t$task\thd\t$id\t650\tfront\t" +
                        (33 * i) + "\tmesh"
                }.joinToString("\n"))
                return HeadFrame.schedule(folder).single()
            }
            for (id in "STUV") {
                assertEquals(5, parse(id.toString().repeat(5)).size)
                assertEquals(3, parse(id.toString().repeat(3), "probe").size)
            }
            for (invalid in listOf("SSSS", "SSSST", "WWWWW", "EEEEE")) {
                assertTrue(runCatching { parse(invalid) }.exceptionOrNull() is IllegalArgumentException)
            }
            assertTrue(runCatching { parse("UUV", "probe") }.exceptionOrNull() is IllegalArgumentException)
        } finally {
            index.delete()
            folder.delete()
        }
    }
}
