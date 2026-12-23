package studio.efface.facepass

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class AttendanceTest {
    private fun grantReply() = JSONObject().put("action","verified").put("grant","a".repeat(64))
        .put("seconds",300).put("issued_at",1000)

    @Test fun confirmedDeadlineCannotBeExtendedByInputOrMovingClockBack() {
        val reply = grantReply().put("expires_at",1299)
        val grant = requireNotNull(DeskGrant.read(reply,100,2100,1000500))
        assertEquals(297000L,grant.remaining(2100,1000500))
        assertEquals(1000L,grant.remaining(298100,900000))
        assertEquals(0L,grant.remaining(299100,900000))
        assertEquals(0L,grant.remaining(2100,1299000))
        assertEquals(0L,grant.remaining(2000,1000000))
        val legacy = requireNotNull(DeskGrant.read(grantReply(),0,100,1004000))
        assertEquals(296000L,legacy.remaining(100,1000000))
    }

    @Test fun rejectExpiredUnverifiedOrMalformedGrants() {
        fun read(data: JSONObject) = DeskGrant.read(data,0,10,1000000)
        for ((field,bad) in listOf("grant" to "x".repeat(64), "grant" to "a".repeat(63),
            "seconds" to 301,"seconds" to 0, "issued_at" to Long.MAX_VALUE, "action" to "attended",
            "expires_at" to 999, "expires_at" to 1301, "expires_at" to "1300")) {
            assertNull(read(grantReply().put(field,bad)))
        }
        assertNull(DeskGrant.read(grantReply(),0,300000,1000000))
        assertNull(DeskGrant.read(grantReply(),0,0,1300000))
        assertNull(DeskGrant.read(null,0,0,1000000))
    }

    @Test fun weakerHdPassesOnlyFollowFailedEnhancementAndDoNotApproveAToken() {
        val check = QrConfirmation()
        val code = "MVP1." + "-".repeat(43)
        assertNull(check.confirm(null, 1, 0))
        assertFalse(check.gentleRetry)
        assertNull(check.confirm(null, 1, 100, regularRetry = true))
        assertTrue(check.gentleRetry)
        assertNull(check.confirm(code, 1, 500, regularRetry = true))
        assertNull(check.confirm(null, 1, 600))
        assertTrue(check.gentleRetry)
        assertFalse(check.retryNext)
        assertNull(check.confirm(null, 1, 900, regularRetry = true))
        assertFalse(check.gentleRetry)
        assertNull(check.confirm(code, 1, 1000))
        assertEquals(code, check.confirm(code, 1, 1100))
        assertFalse(QrConfirmation().gentleRetry)
    }

    @Test fun cameraRequiresConsecutiveMatchingQrsInOneVisit() {
        val a = "MVP1." + "a".repeat(43)
        val b = "MVP1." + "b".repeat(43)
        val check = QrConfirmation()
        assertNull(check.confirm(a,1,0))
        assertNull(check.confirm(null,1,120))
        assertNull(check.confirm(a,1,240))
        assertNull(check.confirm(b,1,360))
        assertEquals(b,check.confirm(b,1,480))
        assertNull(check.confirm(b,1,600))
        assertNull(check.confirm(b,1,600))
        assertNull(check.confirm(b,1,720))
        assertNull(check.confirm(b,1,1221))
        assertNull(check.confirm("invalid",1,1341))
        assertNull(check.confirm(b,1,1461))
        assertNull(check.confirm(b,2,1581))
        assertEquals(b,check.confirm(b,2,2081))
    }

    @Test fun enhancedQrCanBeConfirmedWithoutTriggeringAChainOfRetries() {
        val a = "MVP1." + "a".repeat(43)
        val b = "MVP1." + "b".repeat(43)
        val check = QrConfirmation()
        assertNull(check.confirm(a,1,0,true))
        assertTrue(check.retryNext)
        assertNull(check.confirm(b,1,120))
        assertFalse(check.retryNext)
        assertNull(check.confirm(a,1,360,true))
        assertTrue(check.retryNext)
        assertEquals(a,check.confirm(a,1,480))
        assertFalse(check.retryNext)
    }

    @Test fun standbyIsNeitherAnErrorNorAReadyCamera() {
        for (state in CameraCheck.entries) {
            assertEquals("thermal", state.health(hot = true, lowMemory = true))
            assertEquals("memory", state.health(hot = false, lowMemory = true))
        }
        assertEquals("standby", CameraCheck.STANDBY.health(false, false))
        assertEquals("ok", CameraCheck.READY.health(false, false))
        assertEquals("standby", CameraCheck.READY.onStop().health(false, false))
        assertEquals("camera", CameraCheck.FAILED.onStop().health(false, false))
    }

    @Test fun contractShowsFaceWithoutGrantingCameraAccess() {
        for (mask in 0 until 8) {
            val contracted = mask and 4 != 0
            val data = org.json.JSONObject().put("face",false)
                .put("qr",mask and 1 != 0).put("login",mask and 2 != 0)
            val legacy = AttendanceOptions.read(data,contracted)
            assertEquals(mask != 0, legacy.available)
            assertEquals(contracted, legacy.showsFace)
            assertFalse(legacy.face)
            if (!contracted) continue
            val pending = AttendanceOptions.read(data.put("face_status","model"))
            assertTrue(pending.showsFace && !pending.face)
            assertTrue(pending.faceNotice.contains("설정"))
            val approved = AttendanceOptions.read(data.put("face_status","ready").put("face",true))
            assertTrue(approved.showsFace && approved.face)
        }
    }

    @Test fun clubEntryRequiresIdentification() {
        for (mask in 0 until 16) {
            val login = mask and 1 != 0
            val qr = mask and 2 != 0
            val room = mask and 4 != 0
            val allowed = mask and 8 != 0
            val options = AttendanceOptions.read(JSONObject().put("login",login).put("qr",qr)
                .put("clubs",allowed).put("kinds",org.json.JSONArray(if (room) listOf("room") else emptyList<String>())))
            assertEquals(allowed && (login || qr),DeskShortcut.CLUBS in options.shortcuts)
            assertEquals(room,options.guestDesk)
            assertFalse(EntryMethod.GUEST in options.methodsFor(DeskShortcut.CLUBS))
            if (room) assertTrue(EntryMethod.GUEST in options.methodsFor(DeskShortcut.ROOM))
        }
    }

    @Test fun menuCombinations() {
        for (mask in 0 until 64) {
            val selected = listOf("room","visitor","item").filterIndexed { i,_ -> mask and (1 shl i) != 0 }
            val login = mask and 8 != 0
            val qr = mask and 16 != 0
            val options = AttendanceOptions.read(JSONObject().put("login",login).put("qr",qr)
                .put("face",mask and 32 != 0).put("kinds", org.json.JSONArray(selected + selected + listOf("unknown","history"))))
            assertEquals(selected, options.shortcuts.map { it.key })
            assertEquals(selected.isNotEmpty(), EntryMethod.GUEST in options.entryMethods)
            assertEquals(login && selected.isNotEmpty(), EntryMethod.LOGIN in options.entryMethods)
            assertEquals(qr && selected.isNotEmpty(), EntryMethod.QR in options.entryMethods)
            assertEquals(mask and 32 != 0, options.face)
            assertEquals(login || qr || options.face || selected.isNotEmpty(), options.available)
        }
    }

    @Test fun welcomeKeepsSiteOutOfGreetingAndMenuTimesOut() {
        assertEquals("이페이스", AttendanceOptions("이페이스","테스트").welcomeName)
        assertEquals("센터", AttendanceOptions(site="센터").welcomeName)
        assertEquals("MovePass", AttendanceOptions().welcomeName)
        assertEquals(0L, CheckIn.HOME.seconds)
        assertEquals(60L, CheckIn.MENU.seconds)
    }

    @Test fun optionsAndInput() {
        val options = AttendanceOptions.read(JSONObject("""{"organization":"센터","site":"센터","login":true}"""))
        assertTrue(options.available)
        assertFalse(options.qr)
        assertEquals("센터",options.heading)
        assertFalse(AttendanceOptions.read(null).available)
        assertTrue(AttendanceOptions.validLogin("member.09_3-1"))
        assertFalse(AttendanceOptions.validLogin("member\n"))
        assertFalse(AttendanceOptions.validLogin("a".repeat(65)))
        val qr = "MVP1." + "-".repeat(43)
        assertTrue(AttendanceOptions.isCode(qr))
        assertFalse(AttendanceOptions.isCode(qr + "\n"))
        assertFalse(AttendanceOptions.isCode("https://mvpass.kr"))
    }

    @Test fun unpairedRefreshKeepsSetupButIdentityChangesCloseIt() {
        val waiting = Screen("unpaired","unpaired",true,false,Purpose.ATTENDANCE,emptyList(),null)
        assertFalse(waiting.closesOperator(false))
        assertFalse(waiting.copy(message="hardware_key",online=false).closesOperator(false))
        assertFalse(waiting.copy(message="pair_error").closesOperator(false))
        assertTrue(waiting.closesOperator(true))
        assertTrue(waiting.copy(message="wiped").closesOperator(false))
        val connected = waiting.copy(message="pending",state="pending",paired=true)
        assertTrue(connected.hasMenu)
        assertFalse(connected.enrolling)
        assertTrue(connected.copy(purpose=Purpose.ACCESS).hasMenu)
        assertTrue(connected.copy(purpose=Purpose.RESERVATION, state="ready").hasMenu)
        assertTrue(connected.copy(progress=listOf(0,0,0)).enrolling)
        assertFalse(connected.copy(message="enrolled",progress=listOf(100,100,100)).enrolling)
        assertFalse(connected.copy(state="blocked").hasMenu)
        assertTrue(connected.closesOperator(false))
        assertFalse(connected.closesOperator(true))
        assertTrue(connected.copy(state="blocked").closesOperator(true))
    }

    @Test fun resultsAndTimeout() {
        assertEquals(60,CheckIn.LOGIN.seconds)
        assertEquals(5,CheckIn.DONE.seconds)
        val result = JSONObject().put("action","attended").put("name","홍길동")
            .put("moment",5L).put("purpose","attendance")
        assertEquals(CheckInResult("출석 완료","홍길동님",5L), CheckInResult.read(result,false))
        assertNull(CheckInResult.read(result.put("action","invalid"),false).name)
        assertNull(CheckInResult.read(null,true).name)
        assertNull(CheckInResult.read(result.put("action","attended").put("purpose","access"),false).name)
    }
}
