package studio.efface.facepass

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class KioskAccountTest {
    @Test fun namedKioskIsSeparateFromMember() {
        val pad = MemberPad(kiosk=true)
        assertFalse("한글" in pad.rows.flatten())
        "youth".forEach { pad.press(it.toString()) }
        assertFalse(pad.advance())
        ".lobby_2".forEach { pad.press(it.toString()) }
        assertTrue(pad.advance())
        repeat(7) { pad.press("x") }
        assertFalse(pad.ready)
        assertNull(pad.response)
        assertTrue(pad.back())
        assertEquals("youth.lobby_2", pad.display)
        assertTrue(pad.advance())
        repeat(8) { pad.press("z") }
        assertEquals("•".repeat(8), pad.display)
        pad.consume { login, secret ->
            assertEquals("youth.lobby_2", login)
            assertEquals(8, secret.length)
            assertEquals("", pad.display)
        }
        assertFalse(pad.secret)
        assertFalse(pad.ready)
        val member = MemberPad()
        member.press("a")
        assertTrue(member.advance())
        member.press("b")
        assertTrue(member.ready)
    }

    @Test fun loginMatchesApiAndHasBoundedLength() {
        val value = "a".repeat(63) + "." + "b".repeat(32)
        val pad = MemberPad(kiosk=true)
        value.forEach { pad.press(it.toString()) }
        assertTrue(pad.ready)
        assertTrue(KioskAccount.validLogin("East-2.Lobby_1"))
        assertTrue(KioskAccount.validLogin("sjyc.tab1"))
        listOf("중구청소년센터.tab1", "xn--abc.tab1", "-org.tab1", "unit", "org.", "org.1", "org._a", "co.a.b", ".front", "a".repeat(64)+".ok",
            "org."+"b".repeat(33), "https://example.org").forEach { assertFalse(KioskAccount.validLogin(it)) }
    }

    @Test fun credentialsAreNeverUsedWithAnotherOriginOrRetained() {
        val body = JSONObject().put("url",KioskAccount.origin).put("code","a".repeat(43))
            .put("server_key","sample").put("org_id","tenant").put("device_id","terminal")
        val result = connectionFields(KioskAccount.invitation(body.toString()))
        assertEquals(setOf("url","server_key","org_id","device_id"),result.keys().asSequence().toSet())
        for ((field,value) in listOf("url" to "https://other.invalid","url" to "http://devices.mvpass.kr",
            "tls_ca" to "sample","code" to "bad","password" to "unused")) {
            val modified = JSONObject(body.toString()).put(field,value)
            assertTrue(runCatching { KioskAccount.invitation(modified.toString()) }.isFailure)
        }
    }
}
