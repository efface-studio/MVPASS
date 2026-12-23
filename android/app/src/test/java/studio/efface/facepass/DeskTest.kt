package studio.efface.facepass

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class DeskTest {
    @Test fun offeredShortcutsOnly() {
        val features = AttendanceOptions(kinds=listOf("visitor","room","room","other"))
        assertEquals(listOf(DeskShortcut.ROOM,DeskShortcut.EVENT),features.shortcuts)
        val room = DeskAction("장소 대관","","rooms",false)
        val history = DeskAction("접수번호로 조회","","find",false)
        val menu = DeskPage("현장 접수","",emptyList(),listOf(room,history),false,"")
        assertEquals("rooms",DeskShortcut.ROOM.command(menu,true))
        assertEquals("find",DeskShortcut.HISTORY.command(menu,false))
        assertNull(DeskShortcut.HISTORY.command(menu,true))
        assertNull(DeskShortcut.EVENT.command(menu,false))
        assertNull(DeskShortcut.ROOM.command(menu.copy(actions=listOf(room,room)),false))
        assertNull(DeskShortcut.ROOM.command(menu.copy(actions=listOf(room.copy(submit=true))),true))
    }

    @Test fun parsingAndReset() {
        val data=JSONObject("""{"action":"desk","purpose":"attendance","page":{"title":"신청","detail":"","finished":false,
            "fields":[{"key":"consent","label":"동의","type":"check","required":true,"options":[],"hint":"","initial":""}],"actions":[]}}""")
        val page=checkNotNull(DeskPage.read(data))
        assertEquals("동의",page.missing(page.defaults()))
        assertNull(page.missing(mapOf("consent" to "확인")))
        data.getJSONObject("page").put("ticket","123456789012")
        assertNull(DeskPage.read(data))
        data.getJSONObject("page").put("finished",true).put("fields",JSONArray())
        assertNotNull(DeskPage.read(data))
        assertTrue(AttendanceOptions(kinds=listOf("item")).available)
        assertEquals(60L,CheckIn.DESK.seconds)
        assertEquals(25L,CheckIn.TICKET.seconds)
    }
}
