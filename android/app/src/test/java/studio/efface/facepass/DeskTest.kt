package studio.efface.facepass

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class DeskTest {
    @Test fun organizationShortcutsAreSeparateFromSignedCommandLabels() {
        val data = JSONObject("""{"center_signup":true,"titles":{"signup":"새 회원","room":"공간 이용"}}""")
        val onlyJoin = AttendanceOptions.read(data)
        assertEquals(listOf(DeskShortcut.JOIN), onlyJoin.shortcuts)
        assertTrue(onlyJoin.available)
        assertFalse(onlyJoin.guestDesk)
        assertEquals("새 회원", onlyJoin.display(DeskShortcut.JOIN))
        data.put("kinds", JSONArray(listOf("room"))).put("login",true).put("facility_visit",true)
        val loginOnly = AttendanceOptions.read(data)
        assertEquals(listOf(EntryMethod.LOGIN), loginOnly.methodsFor(DeskShortcut.ROOM))
        assertEquals("공간 이용",loginOnly.display(DeskShortcut.ROOM))
        assertTrue(EntryMethod.GUEST in AttendanceOptions.read(data.put("center_lookup",true)).methodsFor(DeskShortcut.ROOM))
        val join = DeskAction("회원가입","","action",false)
        val page = DeskPage("현장 접수","",emptyList(),listOf(join),false,"")
        assertEquals("action",DeskShortcut.JOIN.command(page,false))
        assertNull(DeskShortcut.JOIN.command(page,true))
        assertNull(DeskShortcut.JOIN.command(page.copy(actions=listOf(join.copy(unavailable=true))),false))
    }

    @Test fun personalFieldsUseDistinctPadsAndSecretsAreNotRestored() {
        fun field(key:String, type:String) = DeskField(key,key,type,"",true,"",emptyList())
        val password = field("center_repeat","secret")
        val pad = MemberPad(password.keyboard)
        assertEquals(MemberPad.Layout.LETTERS, pad.layout)
        listOf("k","A","!","9").forEach { pad.press(it) }
        assertEquals("••••",pad.display)
        val account = MemberPad(field("center_login","text").keyboard)
        listOf("a","@","ㅏ","-","9").forEach { account.press(it) }
        assertEquals("a-9",account.response)
        val number = MemberPad(field("center_number","number").keyboard)
        listOf("0","0","1","2","3","4","5","6","7",".").forEach { number.press(it) }
        assertEquals("00123456",number.response)
        val page = DeskPage("회원가입","",listOf(password,field("center_name","text")),emptyList(),false,"")
        assertEquals(setOf("center_name"),page.retained(mapOf("unknown" to "x","center_name" to "A",
            "center_repeat" to pad.response.orEmpty())).keys)
    }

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
