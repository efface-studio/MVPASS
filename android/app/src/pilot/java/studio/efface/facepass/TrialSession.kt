package studio.efface.facepass

import java.security.SecureRandom
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.min

internal data class TrialObservation(
    val pose: TrialPose, val quality: Double, val signature: Long, val embed: () -> Vector,
    val cropScore: Float? = null, val assess: () -> Float
)

/** One user and one signed server grant. No proof or template can be reused between visits. */
internal class TrialSession(private val enrolling: Boolean, private val gallery: List<List<Vector>>) {
    private class Take {
        private val items = mutableListOf<TrialProbe>()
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
        fun add(frame: TrialProbe): Boolean {
            if (items.any { it.vector.similarity(frame.vector) < TrialMatcher.REFERENCE }) return false
            items.add(frame)
            return true
        }
    }

    private val takes = Array(5) { Take() }
    private var anchor: Vector? = null
    private var repeatedSector = false
    private var advancedAt = 0L
    private var previous: Long? = null
    private var evidenceTime = 0L
    private var frontStarted: Long? = null
    private var attendanceStarted: Long? = null
    private var lastGood: Long? = null
    private var lastIdentified: Long? = null
    private var subject: Face? = null
    private var reference: Vector? = null
    private var base: TrialPose? = null
    private var attendance: TrialAttendance? = null
    private var completedStage: String? = null
    val attendanceStage get() = completedStage ?: attendance?.stage ?: "acquire"
    private val neutralFrames = mutableListOf<TrialProbe>()
    private var nextSide: ViewAngle? = null
    private var firstSideChecked = false
    private var turn = TrialTurn()
    private var pad = TrialPresentation()
    private var validated: Long? = null
    private val seen = ArrayDeque<Long>(72)
    private var firstEligible: Long? = null
    private var conflict: Long? = null
    private val overlaps = mutableListOf<TrialProbe>()
    private var finished = false
    private var previousConflict: Pair<Int, Long>? = null

    init {
        require(gallery.size <= 32 && gallery.all { it.size == 3 || it.size == 5 })
    }

    // A fresh challenge is required after a break. Saved angles stay bound to the original face.
    fun interrupted() {
        previous = null
        lastGood = null
        lastIdentified = null
        subject = null
        reference = null
        base = null
        attendance = null
        neutralFrames.clear()
        nextSide = null
        firstSideChecked = false
        turn = TrialTurn()
        pad = TrialPresentation()
        validated = null
        if (enrolling) firstEligible = null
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
        val progress = takes.map { (it.count * 100 + 1) / 3 }.toMutableList()
        // Counts describe retained captures. A fresh proof has its own instruction.
        if (anchor == null) progress[0] = (neutralFrames.size * 100 + 1) / 3
        val provingAgain = nextSide?.let { takes[it.ordinal].count == 3 } == true
        return TrialUpdate(message, progress, rechecking = anchor != null && (validated == null || provingAgain),
            preparation = if (validated == null) "정면 확인 중" else null,
            frontSamples = if (validated != null) 3 else neutralFrames.size)
    }

    private fun restart(message: String = "정면을 한 번 더 확인할게요"): TrialUpdate {
        interrupted()
        return prompt(message)
    }

    fun frame(faces: List<Face>, width: Int, height: Int, now: Long,
              previousWorkMs: Long = 0, arrived: Long = now,
              observe: (Int) -> TrialObservation): TrialUpdate {
        check(!finished)
        require(width >= 2 && height >= 2 && now >= 0)
        val selected = foreground(faces)
        val update = try {
            if (frontStarted?.let { arrived - it !in 0L..10500L } == true) throw Retry("front_timeout")
            // No restart or work credit may extend this visit's real capture window.
            if (attendanceStarted?.let { arrived - it !in 0L..6500L } == true)
                throw Retry(attendance?.timeoutReason() ?: "check_timeout")
            advance(faces, selected, width, now, previousWorkMs, arrived, observe)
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

    private fun advance(faces: List<Face>, selected: Int?, width: Int, captured: Long,
                        previousWorkMs: Long, arrived: Long, observe: (Int) -> TrialObservation): TrialUpdate {
        val delta = previous?.let { captured - it }
        if (delta != null && delta <= 0) return restart()
        // The single worker cannot sample while running inference. Credit only measured
        // work on a verified frame. The real capture and visit deadlines remain independent.
        val credit = if (delta != null && delta <= 1500 && lastIdentified == evidenceTime &&
            (enrolling || attendance != null && lastGood == evidenceTime))
            (min(previousWorkMs, delta) - 150L).coerceIn(0L, 1100L) else 0L
        val now = if (delta == null) captured else evidenceTime + delta - credit
        evidenceTime = now
        val budget = if (enrolling) 4500L else 1750L
        if (firstEligible?.let { now - it !in 0L..budget } == true)
            throw Retry(if (enrolling) "front_timeout" else attendance?.timeoutReason() ?: "check_timeout")
        if (lastGood?.let { now - it > 520 } == true ||
            validated?.let { arrived - it !in 0L..18000L } == true) interrupted()
        previous = captured
        if (selected == null) return if (faces.isEmpty()) prompt("카메라를 바라봐 주세요")
            else restart("인증할 분만 한 걸음 앞으로 와 주세요")
        val face = faces[selected]
        subject?.let {
            val limit = min(it.width, face.width) * if (faces.size > 1) 0.24 else 0.30
            if (abs(it.width - face.width) >= limit || it.center.distance(face.center) >= limit) {
                // Discard one outlying box during a turn. Require the original track
                // and identity to return inside the existing continuity window.
                if (enrolling && faces.size == 1 && validated != null && lastIdentified == lastGood) {
                    lastIdentified = null
                    return prompt("얼굴을 확인하고 있습니다")
                }
                return restart()
            }
        }
        if (face.width < 64 || (face.eyeSpan ?: 26.0) < 26) throw Retry("closer")
        if (face.width > width * 0.88) throw Retry("farther")
        val sample = observe(selected)
        if (sample.quality !in 0.0..1.0) throw Retry("landmarks")
        if (seen.contains(sample.signature)) return prompt("카메라를 직접 바라봐 주세요")
        if (seen.size == 72) seen.removeFirst()
        seen.addLast(sample.signature)
        val vector = sample.embed()
        if (anchor?.let { it.similarity(vector) < TrialMatcher.REFERENCE } == true)
            return restart("처음 촬영한 분이 같은 방향으로 다시 시도해 주세요")
        if (reference?.let { it.similarity(vector) < TrialMatcher.REFERENCE } == true) return restart()
        // A blink or a transitional pose still cost a full identity inference.
        // They do not count as an accepted sample or extend the lastGood deadline.
        lastIdentified = now
        subject = face
        val pose = sample.pose
        if (validated == null) {
            if (base == null) {
                (if (enrolling) pose.restHint else pose.frontHint)?.let { return prompt(it) }
                firstEligible = firstEligible ?: now
                if (enrolling) {
                    if (frontStarted == null) frontStarted = arrived
                } else {
                    if (attendanceStarted == null) attendanceStarted = arrived
                    attendance = TrialAttendance()
                }
                reference = vector
                base = pose
            }
            if (enrolling) {
                pose.restHint?.let { return prompt(it) }
                if (!pose.stable(checkNotNull(base))) return prompt(ViewAngle.FRONT.cue)
                lastGood = now
                if (neutralFrames.lastOrNull()?.let { now - it.time < 100 } == true)
                    return prompt(ViewAngle.FRONT.cue)
                val score = sample.assess()
                pad.observe(now, TrialPresentation.Phase.FRONT) { score }
                if (score < 0.70f) return prompt("카메라를 직접 바라봐 주세요")
                neutralFrames.add(TrialProbe(now, pose, vector, sample.quality))
                if (neutralFrames.size < 3) return prompt(ViewAngle.FRONT.cue)
                if (!pad.frontSupported()) throw Retry("presentation")
                return acceptFront(neutralFrames.toList(), now, arrived)
            }

            if (abs(pose.yaw) > 26 || abs(pose.pitch) > 22) return prompt(ViewAngle.FRONT.cue)
            val evidence = checkNotNull(attendance)
            val probes = evidence.observe(now, sample, vector)
            lastGood = now
            if (probes == null) return prompt("얼굴을 확인하고 있습니다").copy(frontSamples = evidence.count)
            completedStage = evidence.stage
            attendance = null
            val result = TrialMatcher.identify(probes.map { it.vector }, gallery)
            return when (result.reason) {
                "match" -> prompt("얼굴을 확인하고 있습니다").copy(match = checkNotNull(result.index))
                "ambiguous" -> throw Retry("ambiguous")
                else -> throw Retry("unknown")
            }
        }

        val baseline = checkNotNull(base)
        val lateral = abs(pose.offset - baseline.offset) >= 0.105
        val phase = if (lateral) TrialPresentation.Phase.TURN else TrialPresentation.Phase.CAPTURE
        val score = sample.assess()
        val live = pad.observe(now, phase) { score }
        nextSide?.let { side ->
            val expected = if (side == ViewAngle.LEFT) 1 else -1
            turn.observe(baseline, pose, now, score >= 0.70f && (pose.offset - baseline.offset) * expected > 0)
            if (turn.verified) {
                nextSide = if (firstSideChecked) null else if (side == ViewAngle.LEFT) ViewAngle.RIGHT else ViewAngle.LEFT
                firstSideChecked = true
                turn = TrialTurn()
            }
        }
        if (!live) return prompt("카메라를 직접 바라봐 주세요")
        lastGood = now
        return collect(TrialProbe(now, pose, vector, sample.quality))
    }

    private fun acceptFront(probes: List<TrialProbe>, now: Long, arrived: Long): TrialUpdate {
        // Never promote a partial or unverified sequence into a template.
        val neutral = Take()
        var conflictFound = false
        for (frame in probes) {
            if (!neutral.ready(frame.time, frame.pose, false) || !neutral.add(frame)) return restart()
            if (!available(frame, 0)) conflictFound = true
        }
        if (conflictFound) throw Retry("similar")
        val best = checkNotNull(neutral.best)
        if (anchor == null) anchor = best
        if (takes[0].count == 0) takes[0] = neutral
        base = probes[1].pose
        neutralFrames.clear()
        nextSide = if (random.nextBoolean()) ViewAngle.LEFT else ViewAngle.RIGHT
        firstEligible = null
        frontStarted = null
        validated = arrived
        advancedAt = now
        return instruction(probes.last())
    }

    private fun available(frame: TrialProbe, sector: Int): Boolean {
        val last = previousConflict
        if (sector != 0 && last != null && last.first == sector && frame.time - last.second < 180) return false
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

    private fun instruction(frame: TrialProbe): TrialUpdate {
        val pending = missing()
        val side = nextSide
        if (side != null && (!firstSideChecked || pending.isEmpty() || pending.none { it == side } ||
            frame.time - advancedAt > 1300)) return prompt(side.cue)
        if (pending.isEmpty()) return prompt("얼굴을 확인하고 있습니다")
        val partial = pending.filter { takes[it.ordinal].count > 0 }
        return prompt(when {
            partial.any { frame.pose.covers(it, checkNotNull(base), true) } -> "고개를 천천히 돌려 주세요"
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

    private fun collect(frame: TrialProbe): TrialUpdate {
        val pose = frame.pose
        val base = checkNotNull(this.base)
        if (missing().isEmpty()) return finish(frame)
        val vertical = abs((pose.vertical - base.vertical) / 0.075) > abs((pose.offset - base.offset) / 0.175)
        val choices = missing().filter { pose.covers(it, base, takes[it.ordinal].count != 0) }
        val direction = choices.firstOrNull { (it == ViewAngle.UP || it == ViewAngle.DOWN) == vertical }
            ?: choices.firstOrNull() ?: return instruction(frame)
        val sector = direction.ordinal
        val take = takes[sector]
        if (!take.ready(frame.time, pose, true)) return instruction(frame)
        if (!available(frame, sector)) return prompt("정면을 한 번 더 확인할게요")
        val chosen = takes[0].best ?: checkNotNull(reference)
        if (chosen.similarity(frame.vector) < TrialMatcher.REFERENCE) return restart()
        if (!take.add(frame)) return retrySector(sector)
        advancedAt = frame.time
        return finish(frame)
    }

    private fun finish(frame: TrialProbe): TrialUpdate {
        if (takes.any { it.count < 3 } || nextSide != null) return instruction(frame)
        if (!pad.supported()) throw Retry("presentation")
        val views = takes.map { checkNotNull(it.best) }
        if (!TrialMatcher.consistent(views)) {
            val unsupported = TrialMatcher.unsupported(views)
            if (unsupported.size == 1) return retrySector(unsupported.single())
            throw Retry("inconsistent")
        }
        if (TrialMatcher.overlaps(views, gallery)) throw Retry("similar")
        return instruction(frame).copy(samples = views)
    }

    private companion object { val random = SecureRandom() }
}
