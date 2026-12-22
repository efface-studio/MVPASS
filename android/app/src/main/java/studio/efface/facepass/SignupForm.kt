package studio.efface.facepass

import org.json.JSONObject
import java.time.LocalDate

class SignupForm private constructor(val revision: Int, val instructions: String, val fields: List<DeskField>) {
    companion object {
        private val types = setOf("text","long","number","phone","email","date","select","check")
        private val key = Regex("f_[a-z0-9_]{1,32}")
        private val number = Regex("-?[0-9]{1,12}(\\.[0-9]{1,4})?")
        private val phone = Regex("0(?:[- ]*[0-9]){8,10}")
        private val email = Regex("[^@\\s]+@[^@\\s.]+(?:\\.[^@\\s.]+)+")

        fun read(raw: JSONObject?): SignupForm {
            if (raw == null) return SignupForm(0,"",emptyList())
            val revision = raw.getLong("revision")
            val rows = raw.getJSONArray("fields")
            require(revision in 0..Int.MAX_VALUE.toLong() && rows.length() <= 12)
            val fields = (0 until rows.length()).mapNotNull { index ->
                val item = rows.getJSONObject(index)
                if (!item.getBoolean("visible")) return@mapNotNull null
                val options = item.getJSONArray("options")
                val type = item.getString("kind")
                require(item.getString("key").matches(key) && type in types)
                require(if (type=="select") options.length() in 2..16 else options.length()==0)
                val labels = List(options.length()) { options.getString(it) }
                require(labels.distinct().size == labels.size)
                DeskField(item.getString("key"),item.getString("label"),type,item.getString("hint"),
                    item.getBoolean("required"),"",labels)
            }
            require(fields.map { it.key }.distinct().size == fields.size)
            return SignupForm(revision.toInt(),raw.optString("instructions"),fields)
        }
    }

    fun problem(answers: Map<String,String>): String? {
        for (f in fields) {
            val value = answers[f.key]?.trim().orEmpty()
            if (value.isEmpty()) {
                if (f.required) return f.label+" 항목을 입력하세요."
                continue
            }
            val max = if (f.type=="long") 500 else 80
            val valid = Character.codePointCount(value,0,value.length)<=max &&
                value.none { it.isISOControl() && !(it=='\n' && f.type=="long") } &&
                when (f.type) {
                    "check" -> value=="확인"
                    "select" -> value in f.options
                    "date" -> runCatching { LocalDate.parse(value).toString()==value && value.length==10 }.getOrDefault(false)
                    "phone" -> value.matches(phone)
                    "email" -> value.matches(email)
                    "number" -> value.matches(number)
                    else -> true
                }
            if (!valid) return f.label+" 항목을 확인하세요."
        }
        return null
    }

    fun submission(answers: Map<String,String>): JSONObject {
        require(problem(answers)==null)
        val selected=JSONObject()
        fields.forEach { f ->
            answers[f.key]?.trim()?.takeIf { it.isNotEmpty() }?.let { selected.put(f.key,it) }
        }
        return JSONObject().put("revision",revision).put("answers",selected)
    }
}
