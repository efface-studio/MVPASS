package studio.efface.facepass

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class KioskAccountTest {
    @Test fun namedKioskIsSeparateFromMember() {
        val pad = MemberPad(kiosk=true)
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

    @Test fun koreanAddressStopsAtKioskSeparator() {
        val pad = MemberPad(kiosk=true)
        assertTrue("한글" in pad.rows.last())
        pad.press("한글")
        "ㅈㅜㅇㄱㅜㅊㅓㅇㅅㅗㄴㅕㄴㅅㅔㄴㅌㅓ".forEach { pad.press(it.toString()) }
        assertEquals("중구청소년센터", pad.display)
        pad.press("⌫")
        pad.press("ㅓ")
        pad.press(".")
        assertFalse("한글" in pad.rows.last())
        pad.press("한글")
        assertTrue("q" in pad.rows[1])
        "lobby_1".forEach { pad.press(it.toString()) }
        assertEquals("중구청소년센터.lobby_1", pad.display)
        assertTrue(pad.advance())
        assertTrue(pad.back())
        assertTrue(pad.ready)
        assertFalse(KioskAccount.validLogin("중구청소년센터.로비"))
        assertFalse(KioskAccount.validLogin("-기관.ab"))
        assertFalse("한글" in MemberPad().rows.last())
    }

    @Test fun loginMatchesApiAndHasBoundedLength() {
        val value = "a".repeat(63) + "." + "b".repeat(32)
        val pad = MemberPad(kiosk=true)
        value.forEach { pad.press(it.toString()) }
        assertTrue(pad.ready)
        assertTrue(KioskAccount.validLogin("East-2.Lobby_1"))
        listOf("unit", "org.", "org.1", "org._a", "co.a.b", ".front", "a".repeat(64)+".ok",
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
