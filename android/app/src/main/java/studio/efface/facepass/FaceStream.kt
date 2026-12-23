package studio.efface.facepass

import java.util.Locale
import kotlin.math.hypot
import kotlin.math.roundToInt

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
 * threads. No images, coordinates, identity or scores are retained. */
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

    // Optional debug measurements in original detector pixels. Keep a bounded
    // window only for the current single-face run, without spatial coordinates.
    private class Scale {
        private val width = IntArray(31)
        private val eyes = IntArray(width.size)
        private val details = arrayOfNulls<DetailOutcome>(width.size)
        private var last = -1L
        private var n = 0
        private var cursor = 0

        fun clear() {
            if (n == 0) return
            width.fill(0)
            eyes.fill(0)
            details.fill(null)
            n = 0
            cursor = 0
            last = -1L
        }

        fun mark(face: Face?, ns: Long, limit: Int, outcome: DetailOutcome) {
            if (face == null || ns < 0 || face.width !in 1.0..limit.toDouble()) {
                clear()
                return
            }
            if (last >= 0 && (ns <= last || ns - last > 550_000_000L)) clear()
            val marks = face.marks
            val span = if (marks.size != 5) 0.0 else
                hypot(marks[1].x - marks[0].x, marks[1].y - marks[0].y)
            details[cursor] = outcome
            width[cursor] = face.width.roundToInt()
            eyes[cursor] = if (span in 1.0..face.width) span.roundToInt() else 0
            cursor = (cursor + 1) % width.size
            n = minOf(n + 1, width.size)
            last = ns
        }

        fun snapshot(now: Long): String? {
            if (n < 3 || now < last || now - last > 30_000_000_000L) {
                clear()
                return null
            }
            fun median(values: IntArray): String {
                val sorted = values.copyOf(n).filter { it > 0 }.sorted()
                if (sorted.size < 3) return "미측정"
                val middle = sorted.size / 2
                val center = (sorted[middle] + sorted[(sorted.size-1)/2] + 1) / 2
                return "${center}px"
            }
            val text = "최근 ${n}장 중앙값 · 얼굴 폭 ${median(width)} · 양눈 간격 ${median(eyes)}"
            val recovered = details.count { it == DetailOutcome.RECOVERED }
            val unresolved = details.count { it == DetailOutcome.UNRESOLVED }
            clear()
            return if (recovered + unresolved == 0) text
                else "$text\n원본 재검출 · 정렬 복구 ${recovered}장 · 보류 ${unresolved}장"
        }
    }

    private val camera = Rate()
    private val detector = Rate()
    private var scale: Scale? = null
    private var width = 0
    private var height = 0

    @Synchronized fun captured(timestampNs: Long) = camera.mark(timestampNs)
    @Synchronized fun analyzed(w: Int, h: Int, completedNs: Long, sample: Face? = null,
                               outcome: DetailOutcome = DetailOutcome.PRIMARY) {
        if (width != w || height != h) scale?.clear()
        if (sample != null && scale == null) scale = Scale()
        scale?.mark(sample,completedNs,maxOf(w,h),outcome)
        width = w
        height = h
        detector.mark(completedNs)
    }

    @Synchronized fun forgetScale() {
        scale?.clear()
        scale = null
    }

    @Synchronized fun summary(allowScale: Boolean = false, now: Long = -1L): String? {
        if (width == 0) return null
        val rates = "최근 얼굴 분석 입력 $width × $height\n카메라 ${camera.display()} · 얼굴 검출 ${detector.display()}"
        if (!allowScale) {
            scale?.clear()
            return rates
        }
        return scale?.snapshot(now)?.let { "$rates\n$it" } ?: rates
    }
}
