package studio.efface.facepass

import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.min

internal data class TrialObservation(
    val pose: TrialPose, val quality: Double, val signature: Long, val embed: () -> Vector, val assess: () -> Float
)

/** One user and one signed server grant. No proof or template can be reused between visits. */
internal class TrialSession(private val enrolling: Boolean, private val gallery: List<List<Vector>>) {
    private data class Capture(val time: Long, val pose: TrialPose, val vector: Vector, val quality: Double)
    private class Take {
        private val items = mutableListOf<Capture>()
        val count get() = items.size
        val best get() = items.maxByOrNull { it.quality }?.vector
        fun ready(time: Long, pose: TrialPose?, moving: Boolean): Boolean {
            val last = items.lastOrNull() ?: return true
            val delta = time - last.time
            // Three distinct, independently checked images must still span at least 200 ms.
            if (delta >= 100 && (count < 2 || time - items.first().time >= 200)) return true
            if (!moving || pose == null) return false
            val motion = hypot(pose.offset - last.pose.offset, pose.vertical - last.pose.vertical)
            val span = time - items.first().time
            return (count == 2 && delta >= 66 && span >= 196 && motion >= 0.028) ||
                (delta >= 96 && motion >= 0.018 && (count < 2 || span >= 192))
        }
        fun compatible(front: Vector, anchor: Vector) = items.all {
            front.similarity(it.vector) >= TrialMatcher.REFERENCE &&
                anchor.similarity(it.vector) >= TrialMatcher.REFERENCE
        }
        fun add(frame: Capture): Boolean {
            if (items.any { it.vector.similarity(frame.vector) < TrialMatcher.REFERENCE }) return false
            items.add(frame)
            return true
        }
    }

    private val takes = Array(5) { Take() }
    // A measured challenge turn is only a candidate until the whole challenge,
    // presentation checks and three independent front captures have succeeded.
    private var pendingTurn: Pair<ViewAngle, Take>? = null
    private var anchor: Vector? = null
    private var repeatedSector = false
    private var advancedAt = 0L
    private var previous: Long? = null
    private var lastGood: Long? = null
    private var subject: Face? = null
    private var reference: Vector? = null
    private val front = mutableListOf<TrialPose>()
    private var first = 0L
    private var challenge: TrialPresence? = null
    private var pad = TrialPresentation()
    private var validated: Long? = null
    private val seen = ArrayDeque<Long>(72)
    private val probes = mutableListOf<Vector>()
    private var lastProbe: Long? = null
    private var conflict: Long? = null
    private val overlaps = mutableListOf<Capture>()
    private var finished = false
    private var previousConflict: Pair<Int, Long>? = null

    init {
        require(gallery.size <= 32 && gallery.all { it.size == 3 || it.size == 5 })
    }

    // A new motion challenge is required. Keep only already verified, identity-bound directions.
    fun interrupted() {
        previous = null
        lastGood = null
        subject = null
        reference = null
        front.clear()
        first = 0
        challenge = null
        pendingTurn = null
        pad = TrialPresentation()
        validated = null
        probes.clear()
        lastProbe = null
        seen.clear()
        clearConflict()
    }

    private fun clearConflict() {
        overlaps.clear()
        conflict = null
        previousConflict = null
    }

    private fun prompt(message: String): TrialUpdate {
        if (!enrolling) return TrialUpdate(message)
        val progress = takes.map { (it.count * 100 + 1) / 3 }
        val preparation = when {
            validated != null -> null
            challenge == null -> "정면 확인 중"
            challenge?.completedActions == 0 -> "본인 확인 1/2"
            else -> "본인 확인 2/2"
        }
        return TrialUpdate(message, progress, rechecking = anchor != null && validated == null,
            preparation = preparation, frontSamples = front.size)
    }

    private fun restart(message: String = "정면을 한 번 더 확인할게요"): TrialUpdate {
        interrupted()
        return prompt(message)
    }

    fun frame(faces: List<Face>, width: Int, height: Int, now: Long,
              observe: (Int) -> TrialObservation): TrialUpdate {
        check(!finished)
        require(width >= 2 && height >= 2 && now >= 0)
        val selected = foreground(faces)
        val update = try {
            process(faces, selected, width, now, observe)
        } catch (e: Retry) {
            when (e.reason) {
                "closer" -> prompt("조금 더 가까이 와 주세요")
                "farther" -> prompt("조금 뒤로 물러나 주세요")
                "center" -> prompt("얼굴이 잘리지 않게 해 주세요")
                "landmarks" -> prompt("눈과 입이 보이도록 해 주세요")
                "light" -> prompt("얼굴에 빛이 고르게 닿도록 해 주세요")
                "blur" -> prompt("잠시 움직이지 말아 주세요")
                "changed" -> restart()
                else -> prompt("얼굴을 확인하고 있습니다").copy(failure = e.reason)
            }
        }
        val done = update.match != null || update.samples.isNotEmpty()
        finished = done || update.failure != null
        val boxes = faces.mapIndexedNotNull { i, f ->
            fun x(side: Int) = ((f.center.x + side * f.width / 2.0) / width).toFloat().coerceIn(0f, 1f)
            fun y(side: Int) = ((f.center.y + side * f.height / 2.0) / height).toFloat().coerceIn(0f, 1f)
            if (!(x(-1) < x(1) && y(-1) < y(1))) return@mapIndexedNotNull null
            val state = when {
                i != selected -> "gray"
                done -> "green"
                update.failure != null -> "red"
                else -> "gray"
            }
            TrialBox(x(-1), y(-1), x(1), y(1), state)
        }
        return update.copy(boxes = boxes)
    }

    private fun process(faces: List<Face>, selected: Int?, width: Int, now: Long,
                        observe: (Int) -> TrialObservation): TrialUpdate {
        if (previous?.let { now <= it } == true) return restart()
        if (lastGood?.let { now - it > 520 } == true ||
            validated?.let { now - it > (if (enrolling) 18000 else 1900) } == true) interrupted()
        previous = now
        if (selected == null) return if (faces.isEmpty()) prompt("카메라를 바라봐 주세요")
            else restart("인증할 분만 한 걸음 앞으로 와 주세요")
        val face = faces[selected]
        subject?.let {
            val limit = min(it.width, face.width) * if (faces.size > 1) 0.24 else 0.30
            if (abs(it.width - face.width) >= limit || it.center.distance(face.center) >= limit) return restart()
        }
        if (face.width < 64 || (face.eyeSpan ?: 26.0) < 26) throw Retry("closer")
        if (face.width > width * 0.88) throw Retry("farther")
        val sample = observe(selected)
        if (sample.quality !in 0.0..1.0) throw Retry("landmarks")
        if (seen.contains(sample.signature)) return prompt(challenge?.instruction ?: "카메라를 직접 바라봐 주세요")
        if (seen.size == 72) seen.removeFirst()
        seen.addLast(sample.signature)
        val vector = sample.embed()
        if (anchor?.let { it.similarity(vector) < TrialMatcher.REFERENCE } == true)
            return restart("처음 촬영한 분이 같은 방향으로 다시 시도해 주세요")
        if (reference?.let { it.similarity(vector) < TrialMatcher.REFERENCE } == true) return restart()
        subject = face
        val pose = sample.pose
        val current = challenge
        if (current == null) {
            pose.restHint?.let {
                if (!enrolling || now - first > 520) return restart(it)
                return prompt(it)
            }
            if (front.isNotEmpty() && !pose.stable(front.first())) {
                front.clear()
                pad = TrialPresentation()
                reference = null
            }
            pad.observe(now, TrialPresentation.Phase.FRONT, sample.assess)
            lastGood = now
            if (front.isEmpty()) {
                first = now
                reference = vector
            }
            if (front.size < 3) front.add(pose)
            if (front.size < 3 || now - first < 110) return prompt(ViewAngle.FRONT.cue)
            val request = TrialPresence(front[1], now, enrolling)
            challenge = request
            return prompt(request.instruction)
        }
        if (!current.complete) {
            when (current.observe(pose, now)) {
                TrialPresence.Step.RESTART -> return restart()
                TrialPresence.Step.WAIT -> {
                    val phase = if (current.measuredTurn) TrialPresentation.Phase.TURN else TrialPresentation.Phase.ACTION
                    val live = pad.observe(now, phase, sample.assess)
                    if (enrolling && current.measuredTurn && takes[0].count < 3) {
                        if (current.startOfTurn) pendingTurn = null
                        if (live) stageTurn(current, Capture(now, pose, vector, sample.quality))
                    }
                    lastGood = now
                    return prompt(current.instruction)
                }
                TrialPresence.Step.PASSED -> Unit
            }
        }
        if (!current.complete || reference == null) return restart()
        val live = pad.observe(now, TrialPresentation.Phase.CAPTURE, sample.assess)
        if (!pad.supported() || (validated == null && !live)) throw Retry("presentation")
        if (!live) return prompt("카메라를 직접 바라봐 주세요")
        if (validated == null) {
            validated = now
            advancedAt = now
        }
        lastGood = now
        val frame = Capture(now, pose, vector, sample.quality)
        return if (enrolling) collect(frame) else match(frame)
    }

    private fun stageTurn(current: TrialPresence, frame: Capture) {
        val angle = when (current.cue) {
            TrialPresence.Cue.LEFT -> ViewAngle.LEFT
            TrialPresence.Cue.RIGHT -> ViewAngle.RIGHT
            else -> return
        }
        val take = pendingTurn?.second ?: Take()
        if (take.count == 3 || !frame.pose.covers(angle, front[1], take.count > 0) ||
            !take.ready(frame.time, frame.pose, true) ||
            TrialMatcher.overlaps(listOf(frame.vector), gallery)) return
        if (take.add(frame)) pendingTurn = angle to take
    }

    private fun acceptTurn() {
        val (angle, take) = pendingTurn ?: return
        pendingTurn = null
        if (takes[angle.ordinal].count == 0 &&
            take.compatible(checkNotNull(takes[0].best), checkNotNull(anchor))) {
            takes[angle.ordinal] = take
        }
    }

    private fun match(capture: Capture): TrialUpdate {
        val message = "얼굴을 확인하고 있습니다"
        if (abs(capture.pose.offset - front[1].offset) > 0.16) return prompt("다시 정면을 바라봐 주세요")
        lastProbe?.let {
            if (capture.time - it < 180) return prompt(message)
            if (capture.time - it > 550) probes.clear()
        }
        lastProbe = capture.time
        probes.add(capture.vector)
        if (probes.size < 3) return prompt(message)
        val result = TrialMatcher.identify(probes, gallery)
        return when (result.reason) {
            "match" -> prompt(message).copy(match = checkNotNull(result.index))
            "ambiguous" -> throw Retry("ambiguous")
            else -> throw Retry("unknown")
        }
    }

    private fun available(frame: Capture, sector: Int): Boolean {
        val last = previousConflict
        if (last != null && last.first == sector && frame.time - last.second < 180) return false
        if (!TrialMatcher.overlaps(listOf(frame.vector), gallery)) {
            clearConflict()
            return true
        }
        if (conflict == null) conflict = frame.time
        previousConflict = sector to frame.time
        if (sector != 0 || overlaps.lastOrNull()?.let { frame.time - it.time > 550 } == true) overlaps.clear()
        if (sector == 0) {
            overlaps.add(frame)
            if (overlaps.size == 3) {
                if (TrialMatcher.alreadyEnrolled(overlaps.map { it.vector }, gallery)) throw Retry("enrolled")
                overlaps.removeAt(0)
            }
        }
        if (frame.time - checkNotNull(conflict) >= 2000) throw Retry("similar")
        return false
    }

    private fun missing() = ViewAngle.entries.drop(1).filter { takes[it.ordinal].count < 3 }

    private fun instruction(frame: Capture): TrialUpdate {
        if (takes[0].count < 3) return prompt(ViewAngle.FRONT.cue)
        val pending = missing()
        if (pending.isEmpty()) return prompt("얼굴을 확인하고 있습니다")
        val partial = pending.filter { takes[it.ordinal].count > 0 }
        return prompt(when {
            partial.any { frame.pose.covers(it, front[1], true) } -> "고개를 천천히 돌려 주세요"
            pending.size <= 2 || frame.time - advancedAt > 1300 -> (partial.firstOrNull() ?: pending.first()).cue
            else -> "코끝으로 원을 그려 주세요"
        })
    }

    private fun retrySector(sector: Int): TrialUpdate {
        if (repeatedSector || sector == 0) throw Retry("inconsistent")
        repeatedSector = true
        takes[sector] = Take()
        return prompt(ViewAngle.entries[sector].cue)
    }

    private fun collect(frame: Capture): TrialUpdate {
        val pose = frame.pose
        val base = front[1]
        val sector = if (takes[0].count < 3) {
            pose.frontHint?.let { return prompt(it) }
            0
        } else {
            val vertical = abs((pose.vertical - base.vertical) / 0.075) > abs((pose.offset - base.offset) / 0.175)
            val choices = missing().filter { pose.covers(it, base, takes[it.ordinal].count != 0) }
            val direction = choices.firstOrNull { (it == ViewAngle.UP || it == ViewAngle.DOWN) == vertical }
                ?: choices.firstOrNull() ?: return instruction(frame)
            direction.ordinal
        }
        val take = takes[sector]
        if (!take.ready(frame.time, pose, sector != 0)) return instruction(frame)
        if (!available(frame, sector)) return prompt("정면을 한 번 더 확인할게요")
        val chosen = takes[0].best ?: checkNotNull(reference)
        if (chosen.similarity(frame.vector) < TrialMatcher.REFERENCE) return restart()
        if (!take.add(frame)) return if (sector != 0) retrySector(sector) else restart()
        if (anchor == null) anchor = frame.vector
        if (sector == 0 && take.count == 3) acceptTurn()
        advancedAt = frame.time
        if (takes.any { it.count < 3 }) return instruction(frame)
        val views = takes.map { checkNotNull(it.best) }
        if (!TrialMatcher.consistent(views)) {
            val unsupported = TrialMatcher.unsupported(views)
            if (unsupported.size == 1) return retrySector(unsupported.single())
            throw Retry("inconsistent")
        }
        if (TrialMatcher.overlaps(views, gallery)) throw Retry("similar")
        return instruction(frame).copy(samples = views)
    }
}
