package studio.efface.facepass

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ServiceTest {
    private val attendance = Purpose.ATTENDANCE
    private val reservation = Purpose.RESERVATION
    private val reply = JSONObject().put("id","e").put("purpose","attendance")
        .put("action","allow").put("reason","attended")
        .put("welcome",JSONObject().put("name","가상 회원").put("affiliation","테스트"))
    private fun verify() = confirmation(attendance,"candidate","e",reply)

    @Test fun bindsToEventAndService() {
        assertEquals("환영합니다, 가상 회원님 (테스트)",verify().greeting)
        assertThrows(IllegalStateException::class.java) { confirmation(attendance,"unknown","e",reply) }
        assertThrows(IllegalStateException::class.java) { confirmation(attendance,"candidate","x",reply) }
        assertThrows(IllegalStateException::class.java) { confirmation(reservation,"candidate","e",reply) }
        reply.put("reason","matched")
        assertThrows(IllegalStateException::class.java) { verify() }
    }

    @Test fun separateStepPercentages() {
        assertEquals(listOf(10,0,0),enrollmentProgress(0,10))
        assertEquals(listOf(100,15,0),enrollmentProgress(1,15))
        assertEquals(listOf(100,100,90),enrollmentProgress(2,90))
        assertEquals(listOf(100,100,100),enrollmentProgress(3,0))
        assertThrows(IllegalArgumentException::class.java) { enrollmentProgress(2,100) }
    }

    @Test fun noWelcomeOnDenialOrBooking() {
        reply.put("action","deny").put("reason","already_attended")
        assertEquals(Confirmation("already_attended"),verify())
        reply.put("purpose","reservation").put("reason","redeemed").put("action","allow")
        assertEquals(Confirmation("redeemed"),confirmation(reservation,"candidate","e",reply))
        assertThrows(NoSuchElementException::class.java) { Purpose.from("") }
    }

    @Test fun noOfflineRedemptionOrEarlyWelcome() {
        assertEquals(Confirmation("queued"),confirmation(attendance,"candidate","e",null))
        assertEquals(Confirmation("online_required"),confirmation(reservation,"candidate","e",null))
        assertEquals(Confirmation("unknown"),confirmation(attendance,"unknown","e",null))
        assertEquals(Confirmation("allow"),confirmation(Purpose.ACCESS,"candidate","e",null))
    }
}
