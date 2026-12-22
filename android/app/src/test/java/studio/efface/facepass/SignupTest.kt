package studio.efface.facepass

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class SignupTest {
    @Test fun inputTypesAndRevision() {
        val fields = JSONArray()
        for (type in listOf("text","long","select","check","date","phone","email","number")) {
            fields.put(JSONObject().put("kind",type).put("key","f_"+type).put("label","질문")
                .put("visible",type!="text").put("required",type=="select").put("hint","")
                .put("options",if(type=="select") JSONArray(listOf("초등","중등")) else JSONArray()))
        }
        val raw = JSONObject().put("revision",4).put("fields",fields).put("instructions","안내")
        val form = SignupForm.read(raw)
        assertEquals(7,form.fields.size)
        assertEquals("안내",form.instructions)
        assertNotNull(form.problem(emptyMap()))
        val answers=mapOf("f_text" to "숨김","f_select" to "초등","f_long" to "1\n2",
            "f_date" to "2028-02-29","f_check" to "확인","f_phone" to "010-0000-0000",
            "f_email" to "example@example.org","f_number" to "-2.45")
        val result=form.submission(answers)
        assertEquals(4,result.getInt("revision"))
        assertFalse(result.getJSONObject("answers").has("f_text"))
        for ((key,bad) in mapOf("check" to "true","select" to "고등","date" to "2026-02-29",
            "phone" to "123-456","email" to "abc","long" to "k".repeat(501),"number" to "-2.12345")) {
            assertNotNull(form.problem(answers+("f_"+key to bad)))
        }
        fields.put(fields.getJSONObject(1))
        assertTrue(runCatching { SignupForm.read(raw) }.isFailure)
        assertEquals(0,SignupForm.read(null).submission(emptyMap()).getInt("revision"))
    }
}
