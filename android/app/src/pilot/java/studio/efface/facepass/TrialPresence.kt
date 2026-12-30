package studio.efface.facepass

import kotlin.math.abs

/** Per-visit evidence. Never re-use a PAD output to accept a capture. */
internal class TrialPresentation {
    enum class Phase { FRONT, TURN, CAPTURE }
    private val recent = ArrayDeque<Float>(9)
    private var last: Long? = null
    private var initial = 0
    private var turned = 0
    private var positive = 0
    private var count = 0

    fun observe(now: Long, phase: Phase, infer: () -> Float): Boolean {
        last?.let {
            if (now - it !in 1..620) throw Retry("presentation")
            if (phase == Phase.FRONT && now - it < 75) return false
        }
        val score = infer()
        if (score !in 0f..1f) throw Retry("model")
        last = now
        count++
        if (score >= 0.70f) {
            positive++
            if (phase == Phase.FRONT) initial++
            if (phase == Phase.TURN) turned++
        }
        if (recent.size == 9) recent.removeFirst()
        recent.addLast(score)
        if (recent.size >= 5 && recent.takeLast(5).all { it < 0.45f }) throw Retry("presentation")
        return score >= 0.60f
    }

    fun frontSupported() = initial >= 3 && positive * 3 >= count * 2 &&
        recent.sorted()[(recent.size - 1) / 2] >= 0.78f

    fun supported() = count >= 6 && initial >= 1 && turned >= 2 && positive * 3 >= count * 2 &&
        recent.takeLast(3).count { it >= 0.70f } >= 2 && recent.sorted()[(recent.size - 1) / 2] >= 0.78f
}

/** Evaluate parallax during the user's natural sweep. A partial sweep in
 * one direction cannot be combined with the opposite side or a later pass. */
internal class TrialTurn {
    private var first: TrialRelief? = null
    private var sign = 0
    private var start = 0L
    private var last = 0L
    private var samples = 0
    var verified = false
        private set

    fun observe(base: TrialPose, face: TrialPose, now: Long, live: Boolean) {
        if (verified) return
        val dx = face.offset - base.offset
        val side = if (dx > 0) 1 else -1
        val depth = if (live && abs(dx) >= 0.105 && face.offset * side >= 0.07)
            TrialRelief.between(base, face, side) else null
        if (depth == null) {
            if (!live || abs(dx) < 0.075 || now - last > 220) first = null
            return
        }
        val initial = first
        if (initial == null || sign != side || now - last !in 1..520 || !depth.agrees(initial)) {
            sign = side
            first = depth
            start = now
            last = now
            samples = 1
        } else if (now - last >= 42) {
            last = now
            samples++
            verified = samples >= 3 && now - start >= 192
        }
    }
}
