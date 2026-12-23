package studio.efface.facepass

import java.util.Locale

/** CameraX advertises camera-wide ranges. Intersect them with the actual
 * FHD YUV and preview constraints before requesting a rate. */
internal object FaceStream {
    const val WIDTH = 1920
    const val HEIGHT = 1080
    const val FPS = 60

    fun choose(ranges: List<IntRange>, minimumFrameNs: Long): IntRange? {
        if (minimumFrameNs <= 0) return null
        // Include 59.94 and 29.97 modes. An unknown limit is not proof of 60 Hz.
        return ranges.filter {
            it.first > 0 && !it.isEmpty() && it.last in 24..FPS &&
                minimumFrameNs <= 1_002_000_000L / it.last
        }.maxWithOrNull(compareBy({ it.last }, { it.first }))
    }
}

/** A session-local meter. Capture callbacks and analysis run on different
 * threads. Only timings and frame dimensions survive a callback. */
internal class FaceStreamMeter {
    private class Rate {
        private var start = -1L
        private var last = -1L
        private var count = 0
        var fps: Double? = null
            private set

        fun mark(ns: Long) {
            if (ns < 0 || last == ns) return
            if (start < 0 || ns < last || ns - last > 1_000_000_000L) {
                start = ns
                count = 0
                fps = null
            } else {
                count++
                val elapsed = ns - start
                if (elapsed >= 500_000_000L && count >= 2) {
                    fps = count.toDouble() * 1_000_000_000 / elapsed
                    if (elapsed >= 2_000_000_000L) {
                        start = ns
                        count = 0
                    }
                }
            }
            last = ns
        }

        fun display(): String = fps?.let { String.format(Locale.ROOT,"%.1f fps",it) } ?: "측정 대기"
    }

    private val camera = Rate()
    private val detector = Rate()
    private var width = 0
    private var height = 0

    @Synchronized fun captured(timestampNs: Long) = camera.mark(timestampNs)
    @Synchronized fun analyzed(w: Int, h: Int, completedNs: Long) {
        width = w
        height = h
        detector.mark(completedNs)
    }

    @Synchronized fun summary(): String? {
        if (width == 0) return null
        return "최근 얼굴 분석 입력 $width × $height\n카메라 ${camera.display()} · 얼굴 검출 ${detector.display()}"
    }
}
