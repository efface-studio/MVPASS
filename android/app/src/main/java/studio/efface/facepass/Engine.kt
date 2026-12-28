package studio.efface.facepass

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Base64
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.sqrt

const val DIM = 128
const val SIDE = 112
const val PIXELS = SIDE * SIDE * 3

class Vector private constructor(private val values: FloatArray) {
    fun similarity(other: Vector): Double {
        var dot = 0.0
        for (i in values.indices) dot += values[i].toDouble() * other.values[i]
        return dot.coerceIn(-1.0, 1.0)
    }

    fun encode(): String {
        val bytes = ByteBuffer.allocate(DIM * 4).order(ByteOrder.LITTLE_ENDIAN)
        bytes.asFloatBuffer().put(values)
        return Base64.getEncoder().encodeToString(bytes.array())
    }

    companion object {
        fun from(v: FloatArray): Vector {
            require(v.size == DIM)
            val norm = sqrt(v.sumOf { it.toDouble() * it })
            require(norm.isFinite() && norm > 0.0)
            return Vector(FloatArray(DIM) { (v[it] / norm).toFloat() })
        }

        fun decode(base64: String): Vector {
            val bytes = Base64.getDecoder().decode(base64)
            require(bytes.size == DIM * 4)
            return from(FloatArray(DIM).also {
                ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(it)
            })
        }
    }
}

data class Person(val id: String, val start: Long, val end: Long, val vectors: List<Vector>)
data class Match(val reason: String, val person: Person? = null, val best: Double? = null, val next: Double? = null)
data class Point(val x: Double, val y: Double)
// ML Kit uses the unmirrored image axis, the API uses the person's own left (-).
fun subjectYaw(imageYaw: Double) = -imageYaw
data class Face(val center: Point, val width: Double, val yaw: Double, val marks: List<Point>,
                val height: Double = width)

data class Profile(
    val version: String, val embeddingHash: String, val padHash: String,
    val similarity: Double, val margin: Double, val padMin: Double, val consistency: Double,
    val frames: Int, val minSpanMs: Long, val maxGapMs: Long, val maxDrift: Double,
    val minFace: Double, val maxFace: Double, val maxOffset: Double,
    val minLuma: Double, val maxLuma: Double, val minSharpness: Double, val maxResidual: Double,
    val frontYaw: Double, val sideYaw: Double, val maxPeople: Int, val points: List<Point>
) {
    init {
        require(similarity in -1.0..1.0 && margin > 0 && margin <= 2 && padMin > 0 && padMin <= 1)
        require(consistency in -1.0..1.0 && frames in 2..12 && minSpanMs > 0 && maxGapMs in 1..3000)
        require(minSpanMs <= (frames - 1) * maxGapMs && maxDrift > 0 && maxDrift <= 1)
        require(minFace > 0 && minFace < maxFace && maxFace <= 1 && maxOffset > 0 && maxOffset <= 0.5)
        require(minLuma >= 0 && minLuma < maxLuma && maxLuma <= 255 && minSharpness > 0 && maxResidual > 0)
        require(frontYaw >= 0 && frontYaw < sideYaw && sideYaw < 90 && maxPeople > 0)
        require(points.size == 5 && points.all { it.x in 0.0..111.0 && it.y in 0.0..111.0 })
    }
}

// A single person may have several poses. Only another person's score can be the runner-up.
class Gallery(val workplace: String, val profile: Profile, private val people: List<Person>) {
    init {
        require(workplace.isNotBlank() && people.size <= profile.maxPeople)
        require(people.map { it.id }.toSet().size == people.size)
        require(people.all { it.id.isNotBlank() && it.start < it.end && it.vectors.size == 3 })
    }

    fun identify(probe: Vector, now: Long): Match {
        var best = Double.NEGATIVE_INFINITY
        var second = best
        var winner: Person? = null
        for (person in people) {
            val score = person.vectors.maxOf { it.similarity(probe) }
            if (score > best) {
                second = best
                best = score
                winner = person
            } else if (score > second) second = score
        }
        return when {
            winner == null || best < profile.similarity -> Match("unknown")
            best - second < profile.margin -> Match("ambiguous")
            now < winner.start || now >= winner.end -> Match("forbidden")
            else -> Match("candidate", winner, best, second.takeIf { it.isFinite() })
        }
    }
}

class Retry(val reason: String) : Exception(reason)

class RgbFrame private constructor(
    val width: Int, val height: Int,
    private val acquire: (Double,Double,Double,Double) -> SensorPixels
) {
    init { require(width > 1 && height > 1) }
    constructor(width: Int, height: Int, pixels: IntArray) :
        this(width,height,{ _,_,_,_ -> SensorPixels.upright(pixels,width) }) {
        require(pixels.size.toLong() == width.toLong() * height)
    }

    companion object {
        internal fun fit(face: Face, points: List<Point>, maxResidual: Double): Transform {
            if (face.marks.size != 5 || points.size != 5) throw Retry("landmarks")
            fun center(points: List<Point>) = Point(points.sumOf { it.x } / 5, points.sumOf { it.y } / 5)
            val src = center(face.marks)
            val dst = center(points)
            var scale = 0.0
            var dot = 0.0
            var cross = 0.0
            for (i in points.indices) {
                val x = points[i].x - dst.x
                val y = points[i].y - dst.y
                val u = face.marks[i].x - src.x
                val v = face.marks[i].y - src.y
                scale += x*x + y*y
                dot += x*u + y*v
                cross += x*v - y*u
            }
            val a = dot / scale
            val b = cross / scale
            if (!a.isFinite() || !b.isFinite() || a <= 0) throw Retry("landmarks")
            val tx = src.x - a*dst.x + b*dst.y
            val ty = src.y - b*dst.x - a*dst.y
            for (i in points.indices) {
                val (x, y) = points[i]
                val (u, v) = face.marks[i]
                if (hypot(a*x - b*y + tx - u, b*x + a*y + ty - v) / face.width > maxResidual)
                    throw Retry("landmarks")
            }
            if (!tx.isFinite() || !ty.isFinite()) throw Retry("landmarks")
            return Transform(a,b,tx,ty)
        }

        fun sensor(w: Int, h: Int, rotation: Int, read: (Int,Int,Int,Int) -> IntArray): RgbFrame {
            require(w in 2..8192 && h in 2..8192 && rotation in 0..270 && rotation % 90 == 0)
            val width = if (rotation % 180 == 0) w else h
            val height = if (rotation % 180 == 0) h else w
            return RgbFrame(width,height) { a,b,tx,ty ->
                SensorPixels.window(width,height,rotation,a,b,tx,ty,read)
            }
        }
    }

    // Fit the inverse similarity transform once. The input is upright and never mirrored.
    internal data class Transform(val a: Double, val b: Double, val tx: Double, val ty: Double)

    // Geometry is checked before any pixel sampling, quality or PAD decision.
    internal fun transform(face: Face, p: Profile): Transform {
        val size = face.width / width
        if (!size.isFinite() || size < p.minFace) throw Retry("closer")
        if (size > p.maxFace) throw Retry("farther")
        if (!face.center.x.isFinite() || !face.center.y.isFinite() || abs(face.center.x / width - 0.5) > p.maxOffset ||
            abs(face.center.y / height - 0.5) > p.maxOffset) throw Retry("center")
        if (!face.yaw.isFinite() || face.marks.size != 5) throw Retry("landmarks")
        return fit(face, p.points, p.maxResidual)
    }

    fun align(face: Face, p: Profile): FloatArray {
        val (a,b,tx,ty) = transform(face,p)
        val region = acquire(a,b,tx,ty)
        val output = FloatArray(PIXELS)
        val gray = DoubleArray(SIDE * SIDE)
        for (y in 0 until SIDE) for (x in 0 until SIDE) {
            val u = a*x - b*y + tx
            val v = b*x + a*y + ty
            if (u < 0 || v < 0 || u >= width-1 || v >= height-1) throw Retry("center")
            val index = y * SIDE + x
            val r = region.sample(u, v, 16)
            val g = region.sample(u, v, 8)
            val blue = region.sample(u, v, 0)
            output[index*3] = (r / 127.5 - 1).toFloat()
            output[index*3+1] = (g / 127.5 - 1).toFloat()
            output[index*3+2] = (blue / 127.5 - 1).toFloat()
            gray[index] = 0.299*r + 0.587*g + 0.114*blue
        }
        if (gray.average() !in p.minLuma..p.maxLuma) throw Retry("light")
        var sum = 0.0
        var squared = 0.0
        for (y in 1 until SIDE-1) for (x in 1 until SIDE-1) {
            val i = y * SIDE + x
            val lap = gray[i-1] + gray[i+1] + gray[i-SIDE] + gray[i+SIDE] - 4*gray[i]
            sum += lap
            squared += lap*lap
        }
        val n = (SIDE-2.0)*(SIDE-2)
        if (squared / n - sum*sum / (n*n) < p.minSharpness) throw Retry("blur")
        return output
    }
}

interface Models : AutoCloseable {
    fun live(frames: List<FloatArray>): Double
    fun extract(rgb: FloatArray): Vector
}

data class Scan(val vector: Vector, val live: Double, val yaw: Double, val spanMs: Long)

class Capture(private val profile: Profile, private val models: Models) {
    private val frames = mutableListOf<FloatArray>()
    val progress get() = minOf(99,frames.size * 100 / profile.frames)
    private var initial: Face? = null
    private var start = 0L
    private var last = 0L

    fun clear() {
        frames.forEach { it.fill(0f) }
        frames.clear()
        initial = null
    }

    fun accept(faces: List<Face>, frame: RgbFrame, ms: Long): Scan? {
        try {
            val face = faces.singleOrNull() ?: throw Retry(if (faces.isEmpty()) "absent" else "multiple")
            initial?.let {
                val drift = hypot(face.center.x-it.center.x, face.center.y-it.center.y) / it.width
                if (ms <= last || ms-last > profile.maxGapMs || drift > profile.maxDrift ||
                    abs(face.width/it.width - 1) > profile.maxDrift) clear()
            }
            if (initial == null) { initial = face; start = ms }
            if (frames.isNotEmpty() && (ms-start)*(profile.frames-1) < profile.minSpanMs*frames.size)
                return null
            frames.add(frame.align(face, profile))
            last = ms
            if (frames.size < profile.frames) return null
            val live = models.live(frames)
            if (live !in profile.padMin..1.0) throw Retry("spoof")
            return Scan(models.extract(frames.last()), live, face.yaw, ms-start).also { clear() }
        } catch (error: Exception) {
            clear()
            throw error
        }
    }
}

class Enrollment(private val p: Profile) {
    private val shots = mutableListOf<Scan>()
    val count get() = shots.size
    fun accepts(yaw: Double) = yaw.isFinite() && when (count) {
        0 -> abs(yaw) <= p.frontYaw
        1 -> yaw <= -p.sideYaw
        2 -> yaw >= p.sideYaw
        else -> false
    }

    fun add(shot: Scan): List<Scan>? {
        if (shot.live !in p.padMin..1.0 || shot.spanMs < p.minSpanMs) throw Retry("spoof")
        if (!accepts(shot.yaw)) throw Retry("pose")
        if (shots.any { it.vector.similarity(shot.vector) < p.consistency }) throw Retry("inconsistent")
        shots.add(shot)
        return if (count == 3) shots.toList() else null
    }
}
