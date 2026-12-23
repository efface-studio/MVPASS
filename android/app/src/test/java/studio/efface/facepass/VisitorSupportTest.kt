package studio.efface.facepass

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File

class VisitorSupportTest {
    private val folder = File("../../common/kiosk")
    private val table = JSONObject(File(folder,"copy.json").readText())

    @Test fun visitorLanguagesAndLabels() {
        val copy = VisitorCopy(table)
        val samples = listOf("장소 대관","Book a space","场地预约","施設予約")
        for (option in VisitorLanguage.entries) {
            copy.language = option
            assertEquals(samples[option.ordinal],copy.text("장소 대관"))
            assertTrue(File(folder,"flags/${option.country}.png").isFile)
            assertEquals("A동 열람실",copy.text("A동 열람실"))
        }
        copy.language = VisitorLanguage.ENGLISH
        assertEquals("Name (Optional)",copy.text("이름 (선택)"))
        assertEquals("Space  ›  People & time  ›  Request details",
            copy.text("장소 선택    ›    인원·시간    ›    신청 정보"))
    }

    @Test fun sharedTranslationsCoverTheMenu() {
        for (key in table.keys()) {
            val values = table.getJSONArray(key)
            assertEquals(3,values.length())
            for (index in 0..2) assertTrue(values.getString(index).isNotBlank())
        }
        for (key in DeskShortcut.entries.map { it.title } + listOf(
            "크게 보기","직원 호출","이용 안내","QR 출석","회원 로그인","얼굴인식","이전","처음으로",
            "아이디를 입력해 주세요","비밀번호를 입력해 주세요","로그인하고 출석","회원 QR","비회원 신청"
        )) assertTrue(key,table.has(key))
    }
}
