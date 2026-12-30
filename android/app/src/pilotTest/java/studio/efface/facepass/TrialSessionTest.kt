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
        var signature = 0L
        var inferenceCount = 0
        var result = TrialUpdate("")
        var display = true
        var response = 1
        var evaluations = 0
        val firstSign get() = when (result.message) {
            ViewAngle.LEFT.cue -> 1
            ViewAngle.RIGHT.cue -> -1
            else -> error("Missing first turn cue")
        }

        fun look(interval: Long = 100, identity: Vector = original, score: Float = 0.92f): TrialUpdate {
            repeat(60) {
                val update = next(after = interval, vector = identity, pad = score)
                assertFalse(update.message.contains("눈") || update.message.contains("입을"))
                if (update.match != null || update.failure != null) return update
            }
            error("Attendance did not finish")
        }
        fun next(pose: TrialPose = base, after: Long = 100, vector: Vector = original, pad: Float = 0.92f,
                 faces: List<Face> = household, repeated: Boolean = false, work: Long = 0): TrialUpdate {
            val light = result.light
            if (display) light?.displayed(t + work)
            t += after
            result = engine.frame(faces, 640, 480, t, work) { i ->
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

        fun front(interval: Long = 100, score: Float = 0.92f) {
            repeat(60) {
                val step = next(after = interval, pad = score)
                assertFalse(step.message.contains("눈") || step.message.contains("입을"))
                if (step.failure != null || step.preparation == null) return
            }
            error("Light check did not finish")
        }

        fun valid(interval: Long = 100) {
            front(interval)
            assertNull(result.failure)
            assertNull(result.light)
            assertNull(result.preparation)
            assertEquals(100, result.progress.first())
        }

        fun take(pose: TrialPose, n: Int = 3) = repeat(n) { next(pose, after = 180) }
    }

    @Test fun slowProcessedFramesCanFinishWithoutLosingTheRealTimeCutoff() {
        val feed = Feed(true)
        feed.display = false
        feed.response = 0
        assertEquals(33,feed.next().progress.first())
        assertEquals(67,feed.next(after=1260,work=1230).progress.first())
        assertEquals(100,feed.next(after=782,work=752).progress.first())
        val sign = feed.firstSign
        val times = listOf(707L,656L,706L,675L,679L,706L,684L,688L,674L,667L,665L,638L).iterator()
        for (pose in listOf(turn(sign), up, turn(-sign), down)) repeat(3) {
            val work = times.next()
            val result = feed.next(pose,after=work+30,work=work)
            assertNull(result.light)
            assertNull(result.failure)
        }
        assertEquals(5,feed.result.samples.size)
    }

    @Test fun idleTimeAndChangingPeopleCannotBeCreditedAsWork() {
        val feed = Feed(true)
        feed.next()
        assertEquals(33,feed.next(after=1100,work=450).progress.first())
        assertEquals(0,feed.next(after=720,work=700,vector=stranger).progress.first())
        repeat(9) {
            feed.engine.interrupted()
            assertTrue(feed.next(after=900,work=880).samples.isEmpty())
        }
        val expired = feed.next(after=900,work=880)
        assertEquals("front_timeout",expired.failure)
        assertTrue(expired.samples.isEmpty())
    }

    @Test fun slowBlinkAndOneOutlyingBoxDoNotDiscardTheVerifiedSweep() {
        val feed = Feed(true)
        feed.next()
        assertEquals(33, feed.next(base.copy(smallerEye=0.03), after=740, work=720).progress.first())
        assertEquals(67, feed.next(after=730, work=715).progress.first())
        feed.next(after=740, work=730)
        val side = feed.firstSign
        feed.take(turn(side))
        val saved = feed.result.progress
        val outlier = main.copy(center = Point(444.0,180.0))
        assertEquals(saved, feed.next(faces=listOf(outlier)).progress)
        val back = feed.next(after=280,work=276)
        assertEquals(saved,back.progress)
        assertNull(back.preparation)
        val swapped = feed.next(vector=stranger)
        assertTrue(swapped.rechecking)
        assertTrue(swapped.samples.isEmpty())
    }

    @Test fun wrongOrderDoesNotSatisfyTheFreshSideChallenge() {
        val feed = Feed(true)
        feed.valid()
        val side = feed.firstSign
        feed.take(turn(-side))
        val completed = if (side == 1) 2 else 1
        assertEquals(100,feed.result.progress[completed])
        feed.take(up)
        feed.take(turn(side))
        assertEquals(100,feed.result.progress[completed])
        assertTrue(feed.result.rechecking)
        feed.take(down)
        assertTrue(feed.result.samples.isEmpty())
        feed.take(turn(-side))
        assertEquals(5,feed.result.samples.size)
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
            val expected = when (kind) {
                "static","opposite" -> "reflection"
                "spoof" -> "presentation"
                else -> "check_timeout"
            }
            assertEquals(kind, expected, final.failure)
        }
    }

    @Test fun measuredInferenceCanSpanSixIndependentReadingsWithoutChangingTheGate() {
        // SM-T510-sized work times. Drawing happens only after the preceding analysis.
        for (response in listOf(1,0,-1)) {
            val feed = Feed(false, gallery)
            feed.response = response
            feed.next()
            val costs = listOf(777L,731L,661L,690L,720L,658L)
            for ((index,work) in costs.withIndex()) {
                val wait = if (index % 2 == 0) 200L else 20L
                val result = feed.next(after=work+wait,work=work)
                assertEquals(index+1,feed.evaluations)
                if (index < 5) {
                    assertNull(result.failure)
                    assertNull(result.match)
                }
            }
            if (response == 1) assertEquals(1,feed.result.match)
            else {
                assertNull(feed.result.match)
                assertEquals("reflection",feed.result.failure)
            }
        }
    }

    @Test fun processingCannotExtendWallClockOrHideAStalledCamera() {
        val feed = Feed(false,gallery)
        feed.next()
        repeat(5) { i ->
            val wait = if (i % 2 == 0) 170L else 10L
            assertNull(feed.next(after=1110+wait,work=1110).match)
        }
        val expired = feed.next(after=1120,work=1110)
        assertEquals("check_timeout",expired.failure)
        assertNull(expired.match)
        assertEquals(5,feed.evaluations)

        val idle = Feed(false,gallery)
        idle.next()
        idle.next(after=850,work=650)
        assertEquals(1,idle.evaluations)
        val light = idle.result.light
        assertNotSame(light,idle.next(after=900,work=200).light)
        assertEquals(1,idle.evaluations)
        assertNull(idle.result.match)
    }

    @Test fun enrollmentCaptureGapsAreNotPresentationFailures() {
        val pad = TrialPresentation()
        pad.observe(100L,TrialPresentation.Phase.FRONT) { 0.95f }
        assertEquals("capture_gap", assertThrows(Retry::class.java) {
            pad.observe(721L,TrialPresentation.Phase.TURN) { 0.95f }
        }.reason)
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
        assertEquals("check_timeout",result.failure)
    }

    // Simulated capture times, not an estimate of hardware throughput or of human response time.
    @Test fun oneSweepInEitherDirectionCompletesWithoutGestureOrExtraFront() {
        for (interval in listOf(42L, 67L, 100L, 134L, 200L, 250L, 300L, 400L, 500L)) {
            repeat(12) {
                val feed = Feed(true)
                feed.valid(interval)
                val sign = feed.firstSign
                assertEquals(3, feed.evaluations)
                assertEquals(listOf(100,0,0,0,0), feed.result.progress)
                for (pose in listOf(turn(sign), up, turn(-sign), down)) {
                    val sector = ViewAngle.entries.drop(1).single { pose.covers(it,base,false) }.ordinal
                    for (n in 1..14) {
                        val step = feed.next(pose,interval)
                        assertNull("interval=$interval",step.failure)
                        assertNull(step.light)
                        if (step.progress[sector] == 100) break
                    }
                    assertEquals(100, feed.result.progress[sector])
                }
                assertEquals(5, feed.result.samples.size)
                if (interval <= 250) assertTrue(feed.t - 1000 <= 5000)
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
            val sign = feed.firstSign
            feed.take(base, 2)
            feed.take(turn(sign))
            assertEquals(100, feed.result.progress[if (sign == 1) 1 else 2])
            assertFalse(feed.result.rechecking)
            feed.engine.interrupted()
            assertEquals(100, feed.next(faces = emptyList()).progress[if (sign == 1) 1 else 2])
            assertTrue(feed.result.rechecking)
            assertTrue(feed.next(vector = stranger).samples.isEmpty())
            assertEquals(100, feed.result.progress[if (sign == 1) 1 else 2])
            feed.valid()
            val second = feed.firstSign
            assertEquals(sign == second, feed.result.rechecking)
            feed.take(turn(second))
            feed.take(up.copy(offset = 0.11))
            feed.take(down)
            feed.take(turn(-second))
            val result = feed.result
            assertEquals(listOf(100, 100, 100, 100, 100), result.progress)
            assertEquals(5, result.samples.size)
            assertTrue(TrialMatcher.consistent(result.samples))
            assertTrue(result.samples.all { it.similarity(original) > 0.99 })
        }
    }

    @Test fun continuousEllipseNeedsNoPausesOrReturnToCenter() {
        // Synthetic landmark trajectories, not camera/biometric accuracy measurements.
        for (interval in listOf(67L,100L,134L,160L,200L)) repeat(6) {
            val feed = Feed(true)
            feed.valid(interval)
            val side = feed.firstSign
            for (i in 0..(3000L / interval).toInt()) {
                val radians = 2 * Math.PI * i * interval / 3000.0
                val x = side * kotlin.math.cos(radians)
                val y = kotlin.math.sin(radians)
                val pose = base.copy(offset=0.19*x, nose=0.50+0.19*x, ridge=Point(0.50+0.06*x,0.30),
                    yaw=-24*x, pitch=-11*y, vertical=0.55-0.09*y,
                    attitude=TrialAttitude(-11*y,-24*x,0.55-0.09*y))
                val result = feed.next(pose,interval)
                assertNull(result.failure)
                if (result.samples.isNotEmpty()) break
            }
            assertEquals("interval=$interval side=$side progress=${feed.result.progress}",5,feed.result.samples.size)
            assertTrue(feed.t - 1000 <= 5000)
        }
    }

    @Test fun enrollmentNeverUsesScreenLightAndRejectsWeakPresentation() {
        for (score in listOf(0.12f, 0.71f)) {
            val feed = Feed(true)
            feed.display = false
            feed.front(score = score)
            assertEquals("presentation", feed.result.failure)
            assertTrue(feed.result.samples.isEmpty())
            assertNull(feed.result.light)
        }
    }

    @Test fun interruptedFrontCannotMixIdentitiesAndBlinksDoNotRequestExpressions() {
        val feed = Feed(true)
        repeat(2) { feed.next() }
        val progress = feed.result.progress.first()
        val before = feed.evaluations
        assertTrue(progress in 1..99)
        for (pose in listOf(base.copy(smallerEye=0.03),base.copy(gap=0.19))) {
            val result = feed.next(pose)
            assertEquals(ViewAngle.FRONT.cue,result.message)
            assertEquals(progress,result.progress.first())
        }
        val changed = feed.next(vector=stranger)
        assertNull(changed.light)
        assertEquals(0,changed.progress.first())
        assertEquals(33,feed.next().progress.first())
        feed.valid()
        assertEquals(before + 3,feed.evaluations)
    }

    @Test fun completingEveryAngleWithoutParallaxDoesNotPublishTemplates() {
        val feed = Feed(true)
        feed.valid()
        val sign = feed.firstSign
        feed.take(turn(sign).copy(ridge=base.ridge))
        feed.take(up)
        feed.take(turn(-sign).copy(ridge=base.ridge))
        feed.take(down)
        assertTrue(feed.result.samples.isEmpty())
        assertTrue(feed.result.progress.all { it == 100 })
        assertTrue(feed.result.rechecking)
        assertTrue(feed.result.boxes.none { it.state == "green" })
        feed.take(turn(sign))
        assertTrue(feed.result.samples.isEmpty())
        feed.take(turn(-sign))
        assertEquals(5,feed.result.samples.size)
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
            assertTrue(resumed.rechecking)
            assertEquals(saved, resumed.progress)
            assertEquals(1, resumed.frontSamples)
            assertTrue(resumed.samples.isEmpty())
            val tie = feed.next(faces = listOf(main, main.copy(center = Point(100.0, 100.0))))
            assertTrue(tie.boxes.all { it.state == "gray" })
            assertEquals(saved, tie.progress)
            assertEquals(0, tie.frontSamples)
            repeat(4) { assertTrue(feed.next(turn(-1)).samples.isEmpty()) }
            assertEquals(tie.progress, feed.result.progress)
            assertTrue(feed.result.rechecking)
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
        feed.front()
        val final = feed.result
        assertEquals(3, feed.evaluations)
        assertEquals("enrolled", final.failure)
        assertTrue(final.samples.isEmpty())
    }

    @Test fun presentationRejectsBeforeEverPublishingAVector() {
        val feed = Feed(true)
        feed.valid()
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
        val evidence = TrialTurn()
        for (i in 1..12) evidence.observe(base, turn(if (i % 2 == 0) 1 else -1), i*100L, true)
        assertFalse(evidence.verified)
        for (i in 1..3) evidence.observe(base,turn(1),2000L+i*44,true)
        assertFalse(evidence.verified)
        evidence.observe(base,turn(1),2300L,false)
        evidence.observe(base,turn(1),2400L,true)
        assertFalse(evidence.verified)
    }

    @Test fun replayedFramesCannotStartAChallengeOrSurviveAnExposureGap() {
        val feed = Feed(true)
        feed.next()
        repeat(4) { feed.next(repeated = true) }
        assertEquals(1, feed.inferenceCount)
        assertEquals(1, feed.result.frontSamples)
        assertEquals(listOf(33,0,0,0,0), feed.result.progress)
        val attendance = Feed(false, gallery)
        repeat(5) { attendance.next() }
        attendance.next(after = 200)
        assertNull(attendance.next(after = 521).match)
        assertNull(attendance.next(after = 0).match)
        assertNull(attendance.next(vector = stranger).match)
    }
}
