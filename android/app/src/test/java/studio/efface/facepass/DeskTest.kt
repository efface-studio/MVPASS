package studio.efface.facepass

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class DeskTest {
    @Test fun calendarUsesServerIntervalsAndRejectsInvalidMasks() {
        val page = JSONObject("""{"action":"desk","purpose":"attendance","page":{"stage":"slots",
            "title":"Room","detail":"","fields":[],"actions":[],"finished":false,
            "calendar":{"year":2026,"month":12,"weekday":2,"today":1,"interval":30,
            "previous":"","next":"next","confirm":"confirm","refresh":"refresh"}}}""")
        val month = page.getJSONObject("page").getJSONObject("calendar")
        month.put("slots",JSONArray(List(31) { "01" })).put("offsets",JSONArray(List(31) { 690 }))
        val calendarPage = checkNotNull(DeskPage.read(page))
        assertEquals(LoadingLayout.FORM,LoadingLayout.destination(true,null,calendarPage,"confirm"))
        assertEquals(LoadingLayout.CALENDAR,LoadingLayout.destination(true,null,calendarPage,"refresh"))
        assertEquals(LoadingLayout.RESULT,LoadingLayout.destination(false,null,null,""))
        val times = checkNotNull(calendarPage.calendar).times(1)
        assertFalse(times.first().enabled)
        assertEquals("12:00",times.last().title)
        assertEquals(1,times.last().period)
        month.put("slots",JSONArray(List(31) { "xx" }))
        assertNull(DeskPage.read(page))
    }

    @Test fun backRetainsOnlyScheduleOptions() {
        val page = DeskPage("세미나실","",emptyList(),emptyList(),false,"","schedule","room","seminar-room")
        val trail = DeskTrail()
        trail.push(page,mapOf("quantity" to "3","ticket" to "private","name" to "회원"))
        assertEquals(page to mapOf("quantity" to "3"),trail.back())
        assertFalse(trail.available)
        trail.push(page,emptyMap())
        trail.clear()
        assertNull(trail.back())
    }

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
