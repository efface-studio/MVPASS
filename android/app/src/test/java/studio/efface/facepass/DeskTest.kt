package studio.efface.facepass

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class DeskTest {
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
