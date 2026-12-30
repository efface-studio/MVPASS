package studio.efface.facepass

import java.security.SecureRandom
import kotlin.math.abs
import kotlin.math.max

/** Per-visit evidence. Never re-use a PAD output to accept a capture. */
internal class TrialPresentation {
    enum class Phase { FRONT, ACTION, TURN, CAPTURE }
    private val recent = ArrayDeque<Float>(9)
    private var last: Long? = null
    private var initial = 0
    private var turned = 0
    private var positive = 0
    private var count = 0

    fun observe(now: Long, phase: Phase, infer: () -> Float): Boolean {
        last?.let {
            if (now - it !in 1..620) throw Retry("presentation")
            if ((phase == Phase.FRONT || phase == Phase.ACTION) && now - it < 75) return false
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

    fun supported() = count >= 6 && initial >= 1 && turned >= 2 && positive * 3 >= count * 2 &&
        recent.takeLast(3).count { it >= 0.70f } >= 2 && recent.sorted()[(recent.size - 1) / 2] >= 0.78f
}

internal class TrialPresence(private val base: TrialPose, private val began: Long, private val enrolling: Boolean = false) {
    enum class Cue(val sign: Int, val request: String, val back: String) {
        LEFT(1, "고개를 왼쪽으로 돌리고 기다려 주세요", "다시 정면을 바라봐 주세요"),
        RIGHT(-1, "고개를 오른쪽으로 돌리고 기다려 주세요", "다시 정면을 바라봐 주세요"),
        BLINK(0, "두 눈을 1초간 감았다 떠 주세요", "눈을 떠 주세요"),
        MOUTH(0, "입을 살짝 벌려 주세요", "입을 다물어 주세요")
    }
    enum class Step { WAIT, RESTART, PASSED }

    private val order = run {
        val side = if (random.nextBoolean()) Cue.LEFT else Cue.RIGHT
        val gesture = if (base.smallerEye >= 0.18 && random.nextBoolean()) Cue.BLINK else Cue.MOUTH
        if (random.nextBoolean()) listOf(side, gesture) else listOf(gesture, side)
    }
    private val hold = 240L + random.nextInt(341)
    private var requested = began
    private var last = began
    private var responses = 0
    private var action: Long? = null
    private var rest: Long? = null
    private var returning = false
    private var firstTurn: TrialRelief? = null
    private var lastTurn: Long? = null
    private var turnSamples = 0
    private var returnPrompt: Long? = null
    private var relief: TrialRelief? = null
    val completedActions get() = responses
    val startOfTurn get() = measuredTurn && turnSamples == 1
    val complete get() = responses == order.size && relief != null
    val measuredTurn get() = lastTurn == last
    val cue get() = order.getOrNull(responses)
    val instruction: String get() {
        val next = cue ?: return "얼굴을 확인하고 있습니다"
        if (returning) return next.back
        return if (firstTurn != null) "그대로 잠시 멈춰 주세요" else next.request
    }

    fun observe(face: TrialPose, now: Long): Step {
        val next = cue ?: return Step.RESTART
        if (now - last !in 1..520 || now - requested > 6000 || now - began > 11000) return Step.RESTART
        val previousFrame = last
        last = now
        val dx = face.offset - base.offset
        val tip = face.nose - base.nose
        val center = abs(dx) < 0.075 && abs(tip) < 0.065 && abs(face.roll - base.roll) < 0.24
        val neutral = center && face.frontHint == null && abs(face.vertical - base.vertical) <= 0.075 &&
            face.smallerEye >= base.smallerEye * 0.74 && face.gap <= base.gap + 0.042
        val open = face.gap >= max(0.12, base.gap + 0.095)
        if (next != Cue.MOUTH && open) return Step.RESTART
        if (next.sign == 0 && abs(dx) >= 0.13 && abs(tip) >= 0.06) return Step.RESTART
        if (dx * next.sign < -0.13 && tip * next.sign < -0.06) return Step.RESTART
        if (returning) {
            if (next.sign != 0) {
                val delay = now - (returnPrompt ?: return Step.RESTART)
                if (delay > 1900 || (center && delay < 110)) return Step.RESTART
            }
            if (!neutral) {
                rest = null
                return Step.WAIT
            }
            val start = rest
            if (start == null) rest = now
            if (start == null || now - start < 65) return Step.WAIT
            responses++
            requested = now
            rest = null
            action = null
            firstTurn = null
            returning = false
            returnPrompt = null
            return if (complete) Step.PASSED else Step.WAIT
        }
        if (next.sign != 0) {
            val depth = if (dx * next.sign >= 0.105 && face.offset * next.sign >= 0.07)
                TrialRelief.between(base, face, next.sign) else null
            val lastSeen = lastTurn
            if (depth == null) {
                if (lastSeen != null && (center || now - lastSeen > 220)) {
                    if (!enrolling) return Step.RESTART
                    // A short, incomplete turn is not a proof. Require a fresh streak within
                    // the original challenge deadline, without repeating the preceding gesture.
                    firstTurn = null
                    lastTurn = null
                    action = null
                    turnSamples = 0
                }
                return Step.WAIT
            }
            if (now - requested < 155) return Step.RESTART
            val start = action
            val initial = firstTurn
            if (start == null || initial == null || lastSeen == null) {
                firstTurn = depth
                lastTurn = now
                action = now
                turnSamples = 1
                return Step.WAIT
            }
            if (now - lastSeen > 320) {
                if (!enrolling) return Step.RESTART
                // Consecutive, consistent measurements at a low camera rate still have
                // to satisfy the 520 ms continuity guard, hold time and three-frame minimum.
                if (lastSeen != previousFrame || !depth.agrees(initial)) {
                    firstTurn = depth
                    lastTurn = now
                    action = now
                    turnSamples = 1
                    return Step.WAIT
                }
            }
            if (!depth.agrees(initial) || now - lastSeen < 42) return Step.WAIT
            lastTurn = now
            turnSamples++
            if (turnSamples >= 3 && now - start >= hold) {
                relief = depth
                returnPrompt = now
                returning = true
            }
            return Step.WAIT
        }
        val active = center && if (next == Cue.BLINK)
            face.largerEye < base.smallerEye * 0.62 && face.gap <= base.gap + 0.045
        else face.smallerEye > base.smallerEye * 0.62 && open
        if (!active) {
            action = null
            return Step.WAIT
        }
        if (now - requested < 155) return Step.RESTART
        val start = action
        if (start == null) action = now
        else if (now - start >= (if (next == Cue.BLINK) 35 else 62)) returning = true
        return Step.WAIT
    }

    private companion object { val random = SecureRandom() }
}
