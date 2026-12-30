package studio.efface.facepass

import java.security.SecureRandom
import kotlin.math.abs

/** Three independent skin regions, channel means normalized for overall exposure.
 * Only these statistics live for the duration of the screen challenge. */
internal class TrialReflection(private val channels: DoubleArray) {
    fun value(region: Int, channel: Int) = channels[region * 3 + channel]

    companion object {
        fun measure(rgb: FloatArray): TrialReflection? {
            val result = DoubleArray(9)
            for (region in 0..2) {
                // Aligned SFace input, above the eyes and below each eye.
                val x = when (region) { 0 -> 56; 1 -> 34; else -> 78 }
                val y = if (region == 0) 32 else 68
                val offset = region * 3
                var n = 0
                for (v in y-6..y+6) for (u in x-6..x+6) {
                    val i = v * SIDE + u
                    val r = rgb[i].toDouble()
                    val g = rgb[i + SIDE*SIDE].toDouble()
                    val b = rgb[i + 2*SIDE*SIDE].toDouble()
                    if (minOf(r,g,b) < 8 || maxOf(r,g,b) > 248) continue
                    val total = r+g+b
                    result[offset] += r/total
                    result[offset+1] += g/total
                    result[offset+2] += b/total
                    n++
                }
                if (n < 100) return null
                for (channel in offset..offset+2) result[channel] /= n.toDouble()
            }
            return TrialReflection(result)
        }
    }
}

internal data class TrialProbe(
    val time: Long, val pose: TrialPose, val vector: Vector, val quality: Double
)

/** One fresh screen response per session. No templates leave this gate until
 * all three rendered colours and both independent readings have passed. */
internal class TrialLightCheck {
    private val order = intArrayOf(0,1,2).also {
        for (i in 2 downTo 1) {
            val j = random.nextInt(i + 1)
            val temp = it[i]
            it[i] = it[j]
            it[j] = temp
        }
    }
    private val readings = Array(3) { mutableListOf<TrialReflection>() }
    private val probes = mutableListOf<TrialProbe>()
    private val scores = mutableListOf<Float>()
    private var last = -1L
    private var stage = 0
    private var noReflection = false
    fun timeoutReason() = when {
        noReflection -> "reflection"
        scores.size > readings.sumOf { it.size } -> "presentation"
        else -> "check_timeout"
    }
    var light = TrialLight(order[0])
        private set

    fun observe(now: Long, sample: TrialObservation, vector: Vector): List<TrialProbe>? {
        if (!light.ready(sample.arrived) || (last >= 0 && now - last < 55)) return null
        val reflection = sample.reflection?.invoke()
        noReflection = reflection == null
        if (reflection == null) return null
        val score = sample.assess()
        if (score !in 0f..1f) throw Retry("model")
        scores.add(score)
        if (scores.size >= 3 && scores.takeLast(3).all { it < 0.45f }) throw Retry("presentation")
        if (score < 0.70f) return null

        val current = readings[order[stage]]
        last = now
        current.add(reflection)
        if (current.size < 2) return null
        probes.add(TrialProbe(now, sample.pose, vector, sample.quality))
        if (++stage < 3) {
            light = TrialLight(order[stage])
            return null
        }
        if (scores.count { it >= 0.70f } * 3 < scores.size * 2 ||
            scores.sorted()[(scores.size - 1) / 2] < 0.78f) throw Retry("presentation")
        if (!responded()) throw Retry("reflection")
        return probes.toList()
    }

    private fun responded(): Boolean {
        // Check both temporal samples separately so one anomalous frame cannot
        // manufacture the expected colour response. Reject a global exposure ramp.
        return (0..1).all { sample ->
            (0..2).count regionCheck@{ region ->
                var gain = 0.0
                var positive = 0
                for (c in 0..2) {
                    val value = readings[c][sample].value(region,c)
                    val a = readings[(c+1)%3][sample].value(region,c)
                    val b = readings[(c+2)%3][sample].value(region,c)
                    val delta = value - (a+b)*0.5
                    if (!delta.isFinite() || abs(delta) > 0.15 || delta < -0.001) return@regionCheck false
                    if (delta >= 0.002) positive++
                    gain += delta
                }
                positive >= 2 && gain >= 0.009
            } >= 2
        }
    }

    private companion object { val random = SecureRandom() }
}
