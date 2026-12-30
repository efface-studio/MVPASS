package studio.efface.facepass

import org.junit.Assert.*
import org.junit.Test

class TrialSessionTest {
    private val base = TrialPose(0.0, 0.55, 0.0, 0.80, 0.0, 0.0, 0.0, 0.50,
        Point(0.5, 0.3), 0.26, 0.30, 0.025)
    private fun turn(sign: Int) = base.copy(offset = 0.18 * sign, nose = 0.5 + 0.19 * sign,
        ridge = Point(0.5 + 0.06 * sign, 0.3), yaw = -24.0 * sign)
    private val up = base.copy(vertical = 0.46, pitch = -11.0)
    private val down = base.copy(vertical = 0.64, pitch = 11.0)
    private fun vector(index: Int) = Vector.from(FloatArray(DIM).apply { this[index] = 1f })
    private val original = vector(0)
    private val stranger = vector(1)
    private val other = Face(Point(70.0, 95.0), 75.0, 0.0, emptyList())
    private val main = Face(Point(335.0, 180.0), 155.0, 0.0, emptyList())
    private val gallery = listOf(List(5) { stranger }, List(5) { original })
    private val household = listOf(other, main)

    @Test fun twoConsistentRotationsAndTheLipCentreAreRequiredForRaisedMouthCorners() {
        val center = TrialAttitude(5.0,1.0,0.69)
        val smiling = base.copy(vertical=0.75,pitch=4.0)
        assertNotNull(smiling.frontHint)
        assertNull(smiling.copy(attitude=center).restHint)
        for (conflict in listOf(center.copy(pitch=-7.0),center.copy(yaw=-11.0),
            center.copy(lipCenter=0.73),center.copy(lipCenter=0.5),center.copy(pitch=Double.NaN))) {
            assertNotNull(smiling.copy(attitude=conflict).restHint)
        }
        assertNotNull(smiling.copy(attitude=center,gap=0.14).restHint)
        assertNotNull(smiling.copy(attitude=center,offset=0.09).restHint)
        assertNotNull(smiling.copy(attitude=center,pitch=15.0).restHint)
    }

    @Test fun motionMustAgreeWithBothEstimatedYawDirections() {
        for (side in listOf(-1,1)) {
            val a = turn(side)
            val mesh = TrialAttitude(1.0,a.yaw,0.54)
            assertNotNull(TrialRelief.between(base,a.copy(attitude=mesh),side))
            assertNull(TrialRelief.between(base,a.copy(yaw=-a.yaw),side))
            assertNull(TrialRelief.between(base,a.copy(attitude=mesh.copy(yaw=-mesh.yaw)),side))
            assertNull(TrialRelief.between(base,a.copy(attitude=mesh.copy(pitch=18.0)),side))
        }
    }

    private inner class Feed(enrolling: Boolean, records: List<List<Vector>> = emptyList()) {
        val engine = TrialSession(enrolling, records)
        var t = 1000L
        var side = 0
        var signature = 0L
        var inferenceCount = 0
        var result = TrialUpdate("")
        var display = true
        var response = 1
        var evaluations = 0

        fun look(interval: Long = 100, identity: Vector = original, score: Float = 0.92f): TrialUpdate {
            repeat(60) {
                val update = next(after = interval, vector = identity, pad = score)
                assertFalse(TrialPresence.Cue.entries.any { it.request == update.message || it.back == update.message })
                if (update.match != null || update.failure != null) return update
            }
            error("Attendance did not finish")
        }
        fun next(pose: TrialPose = base, after: Long = 100, vector: Vector = original, pad: Float = 0.92f,
                 faces: List<Face> = household, repeated: Boolean = false): TrialUpdate {
            val light = result.light
            if (display) light?.displayed(t)
            t += after
            result = engine.frame(faces, 640, 480, t) { i ->
                assertEquals(main, faces[i])
                if (!repeated) signature++
                TrialObservation(pose, 0.90, signature, { inferenceCount++; vector }, t, {
                    TrialReflection(DoubleArray(9) { channel ->
                        0.33 + if (light?.channel == channel % 3) response * 0.02 else 0.0
                    })
                }) { evaluations++; pad }
            }
            return result
        }

        fun ready() {
            repeat(3) { next() }
            assertTrue(result.message, TrialPresence.Cue.entries.any { it.request == result.message })
        }

        fun valid(interval: Long = 100, missedTurn: Boolean = false, smallTurn: Boolean = false) {
            ready()
            repeat(2) {
                val expected = TrialPresence.Cue.entries.single { it.request == result.message }
                next()
                when (expected) {
                    TrialPresence.Cue.LEFT, TrialPresence.Cue.RIGHT -> {
                        side = expected.sign
                        if (missedTurn) {
                            val step = result.preparation
                            next(turn(side))
                            next(after = 250)
                            assertEquals(step, result.preparation)
                            assertEquals(expected.request, result.message)
                        }
                        for (i in 0..7) {
                            val pose = turn(side)
                            next(if (smallTurn) pose.copy(offset = 0.11 * side,
                                nose = 0.50 + 0.12 * side, ridge = Point(0.50 + 0.04 * side,0.3)) else pose,
                                after = interval)
                            if (result.message == expected.back) break
                        }
                    }
                    else -> {
                        val action = if (expected == TrialPresence.Cue.BLINK) base.copy(smallerEye = 0.03, largerEye = 0.05)
                            else base.copy(gap = 0.18)
                        repeat(2) { next(action) }
                    }
                }
                assertEquals(expected.back, result.message)
                next(after = 180)
                next()
            }
        }

        fun take(pose: TrialPose, n: Int = 3) = repeat(n) { next(pose, after = 180) }
    }

    @Test fun authenticationNeedsThreeDistinctResponsesButNoVisitorGesture() {
        for (interval in listOf(42L, 67L, 100L, 134L, 160L, 200L, 250L)) repeat(12) {
            val feed = Feed(false, gallery)
            val final = feed.look(interval)
            assertEquals(1, final.match)
            assertNull(final.light)
            assertEquals(6, feed.evaluations)
            assertTrue(feed.t - 1000 - interval in 100L..1750L)
            assertEquals(listOf("gray","green"),final.boxes.map { it.state })
            assertTrue(final.boxes[0].right - final.boxes[0].left < final.boxes[1].right - final.boxes[1].left)
            assertThrows(IllegalStateException::class.java) { feed.next() }
        }
    }

    @Test fun noApprovalWithoutDrawnLightLiveScoresAndSynchronizedResponse() {
        for (kind in listOf("not-drawn","static","opposite","spoof","slow")) {
            val feed = Feed(false, gallery)
            feed.display = kind != "not-drawn"
            feed.response = when (kind) { "static" -> 0; "opposite" -> -1; else -> 1 }
            val final = feed.look(if (kind == "slow") 320L else 100L,
                score = if (kind == "spoof") 0.11f else 0.97f)
            assertNull(final.match)
            assertNull(final.light)
            assertEquals("presentation", final.failure)
        }
    }

    @Test fun realAlignedPixelsNeedIndependentRegionalColourChanges() {
        val rgb = FloatArray(PIXELS) { 115f }
        val baseColor = checkNotNull(TrialReflection.measure(rgb))
        for (i in rgb.indices) rgb[i] *= 1.12f
        val brighter = checkNotNull(TrialReflection.measure(rgb))
        for (region in 0..2) for (c in 0..2)
            assertEquals(baseColor.value(region,c),brighter.value(region,c),1e-6)
        for (i in 0 until SIDE*SIDE) rgb[i] += 7f
        val warmer = checkNotNull(TrialReflection.measure(rgb))
        for (region in 0..2) assertTrue(warmer.value(region,0) > brighter.value(region,0))
        rgb.fill(0f)
        assertNull(TrialReflection.measure(rgb))
    }

    @Test fun changingPeopleCannotPoolChallengeResponses() {
        val feed = Feed(false, gallery)
        repeat(5) { feed.next() }
        repeat(3) { feed.next(vector = stranger) }
        val result = feed.look()
        assertNull(result.match)
        assertEquals("presentation",result.failure)
    }

    // Simulated capture times, not an estimate of hardware throughput or of human response time.
    @Test fun sparseFramesCanStillCompleteEveryStepWithoutSkippingTheChallenge() {
        for (interval in listOf(42L, 67L, 100L, 134L, 200L, 300L)) {
            repeat(20) {
                val feed = Feed(true)
                fun frame(pose: TrialPose = base) {
                    val result = feed.next(pose, interval)
                    assertNull("interval=$interval", result.failure)
                }
                for (n in 1..8) {
                    frame()
                    if (TrialPresence.Cue.entries.any { it.request == feed.result.message }) break
                }
                repeat(2) {
                    val cue = TrialPresence.Cue.entries.single { it.request == feed.result.message }
                    val action = when (cue) {
                        TrialPresence.Cue.LEFT, TrialPresence.Cue.RIGHT -> turn(cue.sign)
                        TrialPresence.Cue.BLINK -> base.copy(smallerEye = 0.03, largerEye = 0.04)
                        TrialPresence.Cue.MOUTH -> base.copy(gap = 0.18)
                    }
                    repeat((160 / interval).toInt()) { frame() }
                    for (n in 1..18) {
                        frame(action)
                        if (feed.result.message == cue.back) break
                    }
                    assertEquals(cue.back, feed.result.message)
                    assertNull(feed.result.match)
                    assertTrue(feed.result.samples.isEmpty())
                    repeat((120 / interval).toInt()) { frame(action) }
                    for (n in 1..4) {
                        frame()
                        if (feed.result.message != cue.back) break
                    }
                }
                for ((sector, pose) in listOf(base, turn(1), turn(-1), up, down).withIndex()) {
                    for (n in 1..14) {
                        frame(pose)
                        if (feed.result.progress[sector] == 100) break
                    }
                    assertEquals(100, feed.result.progress[sector])
                }
                assertEquals(5, feed.result.samples.size)
            }
        }
    }

    @Test fun physicalMotionDoesNotGrantAnUnknownPersonOrResolveTwoCandidates() {
        for ((records, reason) in listOf(listOf(gallery.first()) to "unknown", listOf(gallery.last(), gallery.last()) to "ambiguous")) {
            val feed = Feed(false, records)
            feed.look()
            assertNull(feed.result.match)
            assertEquals(reason, feed.result.failure)
            assertEquals(listOf("gray", "red"), feed.result.boxes.map { it.state })
        }
    }

    @Test fun diagonalAndCardinalViewsAreCollectedWithAnIdentityAnchor() {
        repeat(20) {
            val feed = Feed(true)
            feed.valid()
            feed.take(base, 2)
            feed.take(turn(1))
            assertEquals(listOf(100, 100, if (feed.side == -1) 100 else 0, 0, 0), feed.result.progress)
            assertFalse(feed.result.rechecking)
            feed.engine.interrupted()
            assertEquals(100, feed.next(faces = emptyList()).progress[1])
            assertTrue(feed.result.rechecking)
            assertTrue(feed.next(vector = stranger).samples.isEmpty())
            assertEquals(100, feed.result.progress[1])
            feed.valid()
            assertFalse(feed.result.rechecking)
            feed.take(up.copy(offset = 0.11))
            feed.take(down)
            // The random right-turn challenge may have already supplied the last view.
            if (feed.result.progress[2] < 100) feed.take(turn(-1))
            val result = feed.result
            assertEquals(listOf(100, 100, 100, 100, 100), result.progress)
            assertEquals(5, result.samples.size)
            assertTrue(TrialMatcher.consistent(result.samples))
            assertTrue(result.samples.all { it.similarity(original) > 0.99 })
        }
    }

    @Test fun liveTurnCountsOnlyAfterVerifiedFrontAndSurvivesSparseFrames() {
        for (interval in listOf(100L, 321L, 400L, 500L)) repeat(12) {
            val feed = Feed(true)
            feed.valid(interval, missedTurn = true)
            val sector = if (feed.side == 1) 1 else 2
            assertNull(feed.result.preparation)
            assertEquals(0, feed.result.progress[sector])
            assertEquals(33, feed.result.progress[0])
            assertEquals(67, feed.next().progress[0])
            assertEquals(100, feed.next().progress[sector])
            assertEquals(0, feed.result.progress[3 - sector])
            assertTrue(feed.result.samples.isEmpty())
            val gentle = turn(-feed.side).copy(offset = -0.11 * feed.side, yaw = 14.0 * feed.side,
                attitude = TrialAttitude(0.0, 14.0 * feed.side, 0.55))
            repeat(3) { feed.next(gentle) }
            assertEquals(100, feed.result.progress[3 - sector])
            feed.take(up)
            feed.take(down)
            assertEquals(5, feed.result.samples.size)
        }
    }

    @Test fun discontinuityDiscardsUncommittedTurnAndRequiresNewProof() {
        repeat(12) {
            val feed = Feed(true)
            feed.valid()
            val before = feed.result.progress
            assertEquals(listOf(33,0,0,0,0), before)
            for (observation in listOf(feed.next(after = 521), feed.next(vector = stranger))) {
                assertTrue(observation.rechecking)
                assertEquals(before, observation.progress)
                assertTrue(observation.samples.isEmpty())
            }
            // This new live turn has enough relief for the challenge but is too small
            // to count as a side capture. The previous full turn must not be credited.
            feed.valid(smallTurn = true)
            feed.next()
            assertEquals(listOf(100,0,0,0,0), feed.result.progress)
        }
    }

    @Test fun gentlePoseNeedsIndependentRotationAndMatchingNoseMotion() {
        val level = base.copy(attitude = TrialAttitude(0.0,0.0,0.55))
        for (sign in listOf(1,-1)) {
            val side = if (sign > 0) ViewAngle.LEFT else ViewAngle.RIGHT
            val gentle = turn(sign).copy(offset = 0.11 * sign, yaw = -14.0 * sign,
                attitude = TrialAttitude(0.0,-13.0 * sign,0.55))
            assertTrue(gentle.covers(side,level,false))
            assertFalse(gentle.copy(nose=level.nose).covers(side,level,false))
            assertFalse(gentle.copy(attitude=TrialAttitude(0.0,14.0 * sign,0.55)).covers(side,level,false))
            val angle = if (sign > 0) ViewAngle.DOWN else ViewAngle.UP
            val tilt = level.copy(offset=0.11, pitch=7.0 * sign, vertical=0.55 + 0.04 * sign,
                attitude=TrialAttitude(8.0 * sign,0.0,0.55))
            assertTrue(tilt.covers(angle,level,false))
            assertFalse(tilt.copy(vertical=level.vertical).covers(angle,level,false))
            assertFalse(tilt.copy(attitude=null).covers(angle,level,false))
        }
    }

    @Test fun timeoutAndCrowdInvalidateEvidenceButKeepAcceptedDirections() {
        for (gap in listOf(521L, 18001L)) {
            val feed = Feed(true)
            feed.valid()
            feed.take(base, 2)
            feed.take(up)
            val saved = feed.result.progress
            val resumed = feed.next(after = gap)
            assertEquals(saved, resumed.progress)
            assertTrue(resumed.samples.isEmpty())
            val tie = feed.next(faces = listOf(main, main.copy(center = Point(100.0, 100.0))))
            assertTrue(tie.boxes.all { it.state == "gray" })
            assertEquals(saved, tie.progress)
            repeat(4) { assertTrue(feed.next(turn(-1)).samples.isEmpty()) }
            assertEquals(saved, feed.result.progress)
        }
    }

    @Test fun ambiguousOrStrongerBystanderNeverTriggersAnEmbedding() {
        val feed = Feed(false, gallery)
        val cases = listOf(listOf(main, main.copy(center = other.center)), listOf(main, main),
            listOf(main, other.copy(height = 160.0)), listOf(main.copy(width = Double.NaN)),
            listOf(main.copy(width = 63.9)), listOf(main.copy(width = 570.0)))
        cases.forEach {
            assertNull(feed.next(faces = it).match)
            assertEquals(0, feed.inferenceCount)
        }
        feed.next(faces = household.reversed())
        assertEquals(1, feed.inferenceCount)
    }

    @Test fun duplicateNeedsThreeFreshAcceptedFronts() {
        val feed = Feed(true, gallery)
        feed.valid()
        assertNull(feed.result.failure)
        feed.next(after = 180)
        assertNull(feed.result.failure)
        val final = feed.next(after = 180)
        assertEquals("enrolled", final.failure)
        assertTrue(final.samples.isEmpty())
    }

    @Test fun presentationRejectsBeforeEverPublishingAVector() {
        val feed = Feed(true)
        feed.ready()
        val failed = runCatching {
            repeat(10) {
                feed.next(pad = 0.01f)
                if (feed.result.failure != null) return@runCatching feed.result
            }
            error("Expected low-presentation rejection")
        }.getOrThrow()
        assertEquals("presentation", failed.failure)
        assertTrue(failed.samples.isEmpty())
        val check = TrialPresentation()
        repeat(8) { check.observe(100L * it, TrialPresentation.Phase.FRONT) { 1f } }
        assertFalse(check.supported())
        assertEquals("model", assertThrows(Retry::class.java) {
            check.observe(900, TrialPresentation.Phase.TURN) { Float.NaN }
        }.reason)
    }

    @Test fun flatPrintOrWrongOrEarlyMotionCannotSupplyDepth() {
        for (side in listOf(1, -1)) {
            val rotated = turn(side)
            assertNotNull(TrialRelief.between(base, rotated, side))
            assertNull(TrialRelief.between(base, rotated.copy(ridge = base.ridge), side))
            assertNull(TrialRelief.between(base, rotated.copy(nose = base.nose), side))
            assertNull(TrialRelief.between(base, rotated, -side))
        }
        repeat(20) {
            val challenge = TrialPresence(base, 10)
            val cue = checkNotNull(challenge.cue)
            val early = when (cue) {
                TrialPresence.Cue.LEFT, TrialPresence.Cue.RIGHT -> turn(cue.sign)
                TrialPresence.Cue.BLINK -> base.copy(smallerEye = 0.02, largerEye = 0.03)
                TrialPresence.Cue.MOUTH -> base.copy(gap = 0.2)
            }
            assertEquals(TrialPresence.Step.RESTART, challenge.observe(early, 80))
        }
    }

    @Test fun replayedFramesCannotStartAChallengeOrSurviveAnExposureGap() {
        val feed = Feed(true)
        feed.next()
        repeat(4) { feed.next(repeated = true) }
        assertEquals(1, feed.inferenceCount)
        assertEquals(1, feed.result.frontSamples)
        assertTrue(feed.result.progress.all { it == 0 })
        val attendance = Feed(false, gallery)
        repeat(5) { attendance.next() }
        attendance.next(after = 200)
        assertNull(attendance.next(after = 521).match)
        assertNull(attendance.next(after = 0).match)
        assertNull(attendance.next(vector = stranger).match)
    }
}
