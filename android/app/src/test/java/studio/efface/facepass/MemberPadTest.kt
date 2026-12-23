package studio.efface.facepass

import org.junit.Assert.*
import org.junit.Test

class MemberPadTest {
    @Test fun applicationFieldsAreSeparateFromLogin() {
        val name = MemberPad("text")
        assertEquals(MemberPad.Layout.HANGUL,name.layout)
        "ㅎㅗㅇㄱㅣㄹㄷㅗㅇ".forEach { name.press(it.toString()) }
        assertEquals("홍길동",name.response)
        name.press("⌫")
        assertEquals("홍길도",name.response)
        assertFalse(name.advance())
        assertNull(MemberPad().response)
        val phone = MemberPad("phone")
        "010-1234-56789가".forEach { phone.press(it.toString()) }
        assertEquals("01012345678",phone.response)
        assertFalse(phone.rows.flatten().contains("ABC"))
        val ticket = MemberPad("secret")
        repeat(13) { ticket.press("1") }
        assertEquals("•".repeat(12),ticket.display)
        ticket.press("지우기")
        assertEquals("",ticket.response)
        val number = MemberPad("number")
        "-2.5.".forEach { number.press(it.toString()) }
        assertEquals("-2.5",number.response)
        val quantity = MemberPad("integer","12")
        quantity.press("3")
        assertEquals("3",quantity.response)
        assertEquals(MemberPad.Layout.LETTERS,MemberPad("email").layout)
    }

    private val pad = MemberPad()
    private fun enter(text: String) = text.forEach { pad.press(it.toString()) }

    @Test fun loginStagesAndExit() {
        enter("!ㄱ ")
        assertFalse(pad.advance())
        pad.press("⇧")
        enter("K")
        assertFalse(pad.shifted)
        pad.press("123")
        assertEquals(4,pad.rows.size)
        enter("001")
        assertTrue(pad.advance())
        assertEquals("",pad.display)
        assertFalse(pad.ready)
        pad.consume { _,_ -> fail("empty password") }
        enter("7!")
        assertEquals("••",pad.display)
        assertTrue(pad.back())
        assertEquals("K001",pad.display)
        pad.press("⌫")
        assertTrue(pad.advance())
        assertFalse(pad.ready)
        enter("ㅂㅣㅁㅣㄹ")
        pad.press("공백")
        enter("ㄱㅏㅂㅅㅇㅣㄱㅘㅏ")
        pad.press("⌫")
        var count = 0
        pad.consume { user,pw ->
            assertEquals("K00",user)
            assertEquals("비밀 값이과",pw)
            assertEquals("",pad.display)
            count++
        }
        pad.consume { _,_ -> fail("repeated submit") }
        assertEquals(1,count)
        assertFalse(pad.secret)
    }

    @Test fun limitsAndLayouts() {
        enter("b".repeat(66))
        assertEquals(64,pad.display.length)
        pad.advance()
        val symbols = mutableSetOf<String>()
        for (mode in listOf("ABC","⇧","123","#+=","한글")) {
            pad.press(mode)
            symbols.addAll(pad.rows.flatten())
        }
        for (c in '!'..'~') assertTrue(c.toString() in symbols)
        assertTrue("공백" in symbols)
        enter("b".repeat(260))
        assertEquals("•".repeat(256),pad.display)
        pad.reset()
        assertFalse(pad.ready)
        assertFalse(pad.secret)
        assertEquals(MemberPad.Layout.LETTERS,pad.layout)
        assertEquals("",pad.display)
    }
}
