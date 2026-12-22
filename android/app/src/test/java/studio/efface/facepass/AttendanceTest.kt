package studio.efface.facepass

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class AttendanceTest {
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
