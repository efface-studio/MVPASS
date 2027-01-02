package studio.efface.facepass

import androidx.test.platform.app.InstrumentationRegistry
import com.google.mlkit.vision.face.FaceDetection
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File

/** Geometry safety and opt-in measurement on generated inputs only. */
class HeadProjectionTest {
    private fun turned(sign: Int): StudyProjection.Mesh {
        val offset = sign * 42.0
        val points = listOf(
            Point(129.0, 112.0), Point(171.0, 112.0), Point(150 + 0.5 * offset, 146.0),
            Point(132.6 + 0.08 * offset, 181.0), Point(167.4 + 0.08 * offset, 181.0)
        )
        val yaw = -sign * 45.0
        return StudyProjection.Mesh(
            Face(Point(150.0, 145.0), 135.0, yaw, points, 156.0),
            0.0, Point(150 + 0.24 * offset, 130.0), 0.21, 0.24, 0.02, yaw, 0.0
        )
    }

    @Test fun rotatedTemplateIsSymmetricAndLeavesRawMarksAndYawAlone() {
        val widths = listOf(-1, 1).map { direction ->
            val sample = turned(direction)
            val original = sample.face.marks.toList()
            val grid = StudyProjection.fit(sample)
            assertEquals(original, sample.face.marks)
            assertEquals(sample.face, grid.copy(marks = sample.face.marks))
            assertTrue(grid.marks[0].x < grid.marks[1].x)
            assertTrue(grid.marks[2].x in 144.0..156.0)
            checkNotNull(grid.eyeSpan)
        }
        assertEquals(widths.first(), widths.last(), 0.5)
    }

    @Test fun contradictoryPosesAndInvisibleLandmarksCannotUseTheGrid() {
        fun rejects(sample: StudyProjection.Mesh) {
            val problem = runCatching { StudyProjection.fit(sample) }.exceptionOrNull()
            assertTrue(problem is Retry && problem.reason != "model")
        }
        for (direction in listOf(-1, 1)) {
            val sample = turned(direction)
            val face = sample.face
            rejects(sample.copy(face = face.copy(yaw = -face.yaw)))
            rejects(sample.copy(measuredYaw = -sample.measuredYaw))
            rejects(sample.copy(eye1 = 0.9))
            rejects(sample.copy(measuredPitch = Double.NaN))
            rejects(sample.copy(pitch = 38.0))
            rejects(sample.copy(bridge = Point(1000.0, 145.0)))
            rejects(sample.copy(gap = 1.0))
            rejects(sample.copy(face = face.copy(marks = face.marks.take(4))))
            rejects(sample.copy(face = face.copy(marks = face.marks.map { Point(it.x * 0.5, it.y) })))
            val flat = face.marks.toMutableList().also { it[2] = Point(150.0, 146.0) }
            rejects(sample.copy(face = face.copy(marks = flat)))
        }
    }

    @Test fun evidence() {
        assumeTrue(InstrumentationRegistry.getArguments().getString("alignmentProbe") == "true")
        val sets = headSets()
        val decoder = HeadInput()
        val output = File(sets.first().parentFile, "alignment-probe.tsv")
        val enabled = InstrumentationRegistry.getArguments().getString("oblique", "false").toBooleanStrict()
        val profile = if (enabled) StudyOblique(Replay.context) else null
        profile.use {
            val camera = StudyCamera(true, profile)
            output.bufferedWriter().use { out ->
                FaceDetection.getClient(kioskDetectorOptions()).use { detector ->
                    TrialLandmarks(Replay.context).use { mesh ->
                        var locator: TrialLocator? = null
                        for (dir in sets) {
                            val sweep = dir.name.startsWith("arc-")
                            for (frame in HeadFrame.schedule(dir).flatten()) {
                                if (!sweep && frame.task != "probe") continue
                                val data = decoder.decode(frame)
                                val w = data.w
                                val h = data.h
                                if (locator?.w != w || locator.h != h) locator = TrialLocator(w, h, 960)
                                val found = camera.locate(detector, data.input(), data.source, locator)
                                try {
                                    val value = camera.inspect(data.source, w, h, found, detector, mesh, sweep)
                                    out.evidence("D", dir.name, frame.key, "ok", if (value.compact) "crop" else "full")
                                } catch (issue: Retry) {
                                    if (issue.reason == "model") throw issue
                                    val site = issue.stackTrace.firstOrNull()
                                    // Source locations are diagnostics, never decision inputs.
                                    out.evidence("D", dir.name, frame.key, issue.reason,
                                        site?.let { "${it.fileName}.${it.lineNumber}" } ?: "-")
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
