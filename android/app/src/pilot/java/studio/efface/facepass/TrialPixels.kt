package studio.efface.facepass

import java.nio.ByteBuffer
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

internal fun interface TrialPixels {
    fun argb(x: Int, y: Int): Int
}

/** Borrow planes only for this ImageProxy. No full-resolution color frame or mirrored copy. */
internal class TrialYuv(
    val w: Int, val h: Int, val rotation: Int,
    private val y: Plane, private val u: Plane, private val v: Plane
) : TrialPixels {
    class Plane(buffer: ByteBuffer, private val stride: Int, private val step: Int) {
        private val bytes = buffer.slice()
        init { require(stride > 0 && step > 0) }
        fun sample(x: Int, y: Int) = bytes.get(y * stride + x * step).toInt() and 255
        fun copyRow(y: Int, out: ByteArray) {
            if (step == 1) {
                bytes.position(y * stride)
                bytes.get(out)
            } else {
                for (i in out.indices) out[i] = sample(i, y).toByte()
            }
        }
    }
    init { require(rotation in 0..270 && rotation % 90 == 0) }
    fun lumaRow(row: Int, out: ByteArray) = y.copyRow(row, out)
    override fun argb(x: Int, y: Int): Int {
        val i: Int
        val j: Int
        when (rotation) {
            0 -> { i = x; j = y }
            90 -> { i = y; j = h - 1 - x }
            180 -> { i = w - 1 - x; j = h - 1 - y }
            else -> { i = w - 1 - y; j = x }
        }
        val light = max(0, this.y.sample(i, j) - 16) * 298
        val cb = u.sample(i / 2, j / 2) - 128
        val cr = v.sample(i / 2, j / 2) - 128
        val r = ((light + 409 * cr + 128) shr 8).coerceIn(0, 255)
        val g = ((light - 100 * cb - 208 * cr + 128) shr 8).coerceIn(0, 255)
        val b = ((light + 516 * cb + 128) shr 8).coerceIn(0, 255)
        return (255 shl 24) or (r shl 16) or (g shl 8) or b
    }
}

/** Full field of view, reduced luminance for localisation only. Colour, motion, PAD and
 * SFace still use the sensor pixels. No result is carried over between exposures. */
internal class TrialLocator(val w: Int, val h: Int, val limit: Int) {
    private val ratio = min(1.0, limit.toDouble() / max(w, h))
    val width = 2 * Math.round(w * ratio / 2).toInt()
    val height = 2 * Math.round(h * ratio / 2).toInt()
    val reduced = width < w || height < h
    private val luma = width * height
    private val nv21 = if (reduced) ByteArray(luma * 3 / 2).apply { fill(128.toByte(), luma) } else ByteArray(0)
    private val upper = ByteArray(w)
    private val lower = ByteArray(w)
    private val columns = IntArray(width) { min(w - 2, ((2 * it + 1) * w - width) / (2 * width)) }
    private val rows = IntArray(height) { min(h - 2, ((2 * it + 1) * h - height) / (2 * height)) }

    init {
        require(w > 0 && h > 0 && w % 2 == 0 && h % 2 == 0 && limit >= 2)
    }

    fun prepare(source: TrialYuv): ByteArray {
        require(source.w == w && source.h == h && reduced)
        var pos = 0
        for (row in rows) {
            source.lumaRow(row,upper)
            source.lumaRow(row+1,lower)
            for (col in columns) {
                val value = (upper[col].toInt() and 255) + (upper[col+1].toInt() and 255) +
                    (lower[col].toInt() and 255) + (lower[col+1].toInt() and 255)
                nv21[pos++] = ((value + 2) ushr 2).toByte()
            }
        }
        return nv21
    }

    fun restore(face: Face, rotation: Int): Face {
        val portrait = rotation % 180 != 0
        val sx = if (portrait) h.toDouble() / height else w.toDouble() / width
        val sy = if (portrait) w.toDouble() / width else h.toDouble() / height
        fun map(point: Point) = Point(point.x * sx, point.y * sy)
        return Face(map(face.center), face.width * sx, face.yaw, face.marks.map(::map), face.height * sy)
    }

    fun clear() {
        if (reduced) nv21.fill(0, 0, luma)
        upper.fill(0)
        lower.fill(0)
    }
}

/** Model inputs use original camera pixels. A resized mesh tile cannot improve sample eligibility. */
internal class TrialInputs {
    val rgb = FloatArray(PIXELS)
    val bgr = FloatArray(80 * 80 * 3)
    val crop = FloatArray(128 * 128 * 3)
    private val gray = DoubleArray(SIDE * SIDE)
    fun clear() {
        rgb.fill(0f)
        bgr.fill(0f)
        crop.fill(0f)
        gray.fill(0.0)
    }

    private fun sample(source: TrialPixels, x: Double, y: Double, width: Int, height: Int,
                       index: Int, target: FloatArray, plane: Int, pad: Boolean) {
        val i = floor(x).toInt()
        val j = floor(y).toInt()
        fun pixel(u: Int, v: Int) = if (u in 0 until width && v in 0 until height) source.argb(u, v) else 0
        val a = pixel(i, j)
        val b = pixel(i + 1, j)
        val c = pixel(i, j + 1)
        val d = pixel(i + 1, j + 1)
        val dx = x - i
        val dy = y - j
        for (channel in 0..2) {
            val shift = if (pad) channel * 8 else (2 - channel) * 8
            val upper = ((a ushr shift) and 255) * (1 - dx) + ((b ushr shift) and 255) * dx
            val lower = ((c ushr shift) and 255) * (1 - dx) + ((d ushr shift) and 255) * dx
            val value = upper * (1 - dy) + lower * dy
            target[channel * plane + index] = if (pad) floor(value + 0.5).toFloat() else value.toFloat()
        }
    }

    // Original anti-spoof-mn3 expects a tight RGB face crop, not the wider
    // BGR context used by MiniFASNet or the warped identity matcher image.
    fun faceCrop(source: TrialPixels, w: Int, h: Int, face: Face) {
        val left = face.center.x - face.width / 2
        val top = face.center.y - face.height / 2
        if (face.width !in 1.0..w.toDouble() || face.height !in 1.0..h.toDouble() ||
            left !in 0.0..(w - face.width) || top !in 0.0..(h - face.height)) throw Retry("center")
        val plane = 128 * 128
        for (y in 0 until 128) for (x in 0 until 128) {
            val u = (left + (x + 0.5) * face.width / 128 - 0.5).coerceIn(0.0,w - 1.0)
            val v = (top + (y + 0.5) * face.height / 128 - 0.5).coerceIn(0.0,h - 1.0)
            val i = y * 128 + x
            sample(source, u, v, w, h, i, crop, plane, false)
            crop[i] = (crop[i] - 151.2405f) / 63.0105f
            crop[i + plane] = (crop[i + plane] - 119.5950f) / 56.4570f
            crop[i + 2 * plane] = (crop[i + 2 * plane] - 107.8395f) / 55.0035f
        }
    }

    // 2.7x context, BGR in [0,255]. Keep the same crop at the sensor edge as iOS.
    fun presentation(source: TrialPixels, w: Int, h: Int, face: Face) {
        val width = w - 1.0
        val height = h - 1.0
        if (face.width !in 1.0..width || face.height !in 1.0..height ||
            face.center.x !in 0.0..width || face.center.y !in 0.0..height) throw Retry("center")
        val scale = minOf(2.7, width / face.width, height / face.height)
        fun span(center: Double, side: Double, limit: Double): Pair<Double, Double> {
            val extent = side * scale
            val start = max(0.0, min(limit - extent, center - extent / 2))
            return floor(start) to ((floor(start + extent) - floor(start) + 1) / 80)
        }
        val (x0, sx) = span(face.center.x, face.width, width)
        val (y0, sy) = span(face.center.y, face.height, height)
        for (y in 0 until 80) for (x in 0 until 80) {
            val u = (x0 + (x + 0.5) * sx - 0.5).coerceIn(0.0, Math.nextDown(width))
            val v = (y0 + (y + 0.5) * sy - 0.5).coerceIn(0.0, Math.nextDown(height))
            sample(source, u, v, w, h, y * 80 + x, bgr, 6400, true)
        }
    }

    fun aligned(source: TrialPixels, w: Int, h: Int, face: Face, enrolling: Boolean): Double {
        if (face.width < 64 || (face.eyeSpan ?: 0.0) < 26) throw Retry("closer")
        if (face.width > w * 0.88) throw Retry("farther")
        if (face.marks.any { it.x !in 0.0..(w - 1.0) || it.y !in 0.0..(h - 1.0) }) throw Retry("center")
        if (!enrolling && (face.center.x < face.width / 2 || face.center.x + face.width / 2 > w ||
            face.center.y < face.height / 2 || face.center.y + face.height / 2 > h)) throw Retry("center")
        val (a, b, tx, ty) = RgbFrame.fit(face, points, 0.15)
        val size = SIDE * SIDE
        var sum = 0.0
        var count = 0
        for (y in 0 until SIDE) for (x in 0 until SIDE) {
            val u = a * x - b * y + tx
            val v = b * x + a * y + ty
            val i = y * SIDE + x
            val visible = u >= 0 && u < w - 1 && v >= 0 && v < h - 1
            if (!visible && x in 17..94 && y in (if (enrolling) 26 else 17)..110) throw Retry("center")
            sample(source, u, v, w, h, i, rgb, size, false)
            if (visible) {
                val l = rgb[i] * 0.299 + rgb[size + i] * 0.587 + rgb[2 * size + i] * 0.114
                gray[i] = l
                sum += l
                count++
            } else gray[i] = -1.0
        }
        if (count * 5 < 4 * size) throw Retry("center")
        if (sum / count !in 32.0..235.0) throw Retry("light")
        var total = 0.0
        var squared = 0.0
        var observed = 0
        for (y in 1 until SIDE - 1) for (x in 1 until SIDE - 1) {
            val i = y * SIDE + x
            if (gray[i] < 0 || gray[i - 1] < 0 || gray[i + 1] < 0 ||
                gray[i - SIDE] < 0 || gray[i + SIDE] < 0) continue
            val lap = gray[i - 1] + gray[i + 1] + gray[i - SIDE] + gray[i + SIDE] - 4 * gray[i]
            total += lap
            squared += lap * lap
            observed++
        }
        if (observed == 0 || squared / observed - total * total / (observed * observed) < 10) throw Retry("blur")
        return quality()
    }

    // No pixels are retained for replay suppression. A signature is confined to one visit.
    fun signature(): Long {
        var key = 1L
        for (i in rgb.indices step 109) key = key * 31 + rgb[i].toBits()
        return key
    }

    private fun quality(): Double {
        var score = 0.0
        var glare = 0.0
        var xx = 0.0
        var yy = 0.0
        var xy = 0.0
        for ((cx, cy) in patches) {
            var sum = 0.0
            var squared = 0.0
            var energy = 0.0
            var clipped = 0
            var highlights = 0
            for (y in cy - 8..cy + 8) for (x in cx - 10..cx + 10) {
                val i = y * SIDE + x
                val l = gray[i]
                val left = gray[i - 1]
                val right = gray[i + 1]
                val up = gray[i - SIDE]
                val down = gray[i + SIDE]
                if (l < 6 || l > 249) clipped++
                if (cy == 52 && l >= 246 && min(max(left, right), max(up, down)) >= 240) highlights++
                sum += l
                squared += l * l
                val lap = left + right + up + down - 4 * l
                energy += lap * lap
                val dx = right - left
                val dy = down - up
                xx += dx * dx
                yy += dy * dy
                xy += dx * dy
            }
            val n = 357.0
            val mean = sum / n
            val variance = squared / n - mean * mean
            if (mean !in 18.0..241.0 || clipped >= n * 0.45) throw Retry("light")
            if (variance < 9 || energy / n < 1.5) throw Retry("landmarks")
            glare = max(glare, max(0, highlights - 4) / n)
            score += min(1.0, sqrt(variance) / 40) + 1 - abs(mean - 128) / 128 + 2 * min(1.0, sqrt(energy / n) / 28)
        }
        val trace = xx + yy
        val spread = hypot(xx - yy, 2 * xy)
        if (trace <= 0 || 6 * (trace - spread) < trace + spread) throw Retry("blur")
        return (score / 16 - min(0.18, glare)).coerceIn(0.0, 1.0)
    }

    private companion object {
        val points = listOf(Point(38.2946, 51.6963), Point(73.5318, 51.5014),
            Point(56.0252, 71.7366), Point(41.5493, 92.3655), Point(70.7299, 92.2041))
        val patches = listOf(38 to 52, 74 to 52, 56 to 72, 56 to 92)
    }
}
