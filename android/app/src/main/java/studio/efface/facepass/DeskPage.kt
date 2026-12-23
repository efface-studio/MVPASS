package studio.efface.facepass

import org.json.JSONArray
import org.json.JSONObject

enum class DeskShortcut(val key: String, val title: String) {
    ROOM("room","장소 대관"), EVENT("visitor","행사 신청"), ITEM("item","물품 대여"),
    CLUBS("clubs","동아리"), HISTORY("history","신청 내역");

    fun command(page: DeskPage, member: Boolean): String? {
        if (page.finished || page.fields.isNotEmpty() || this == CLUBS && !member) return null
        val label = when {
            this != HISTORY -> title
            member -> "내 신청 내역"
            else -> "접수번호로 조회"
        }
        return page.actions.singleOrNull { !it.submit && it.label == label }?.command
    }
}

data class DeskAction(val label: String, val detail: String, val command: String, val submit: Boolean,
                      val photo: String = "", val availability: String = "")
data class DeskField(val key: String, val label: String, val type: String, val hint: String,
                     val required: Boolean, val initial: String, val options: List<String>,
                     val minimum: Int = 0, val maximum: Int = 0, val increment: Int = 0)

data class DeskPage(val title: String, val detail: String, val fields: List<DeskField>,
                    val actions: List<DeskAction>, val finished: Boolean, val ticket: String,
                    val stage: String = "", val kind: String = "", val photo: String = "") {
    fun defaults() = fields.associate { it.key to it.initial }

    fun missing(values: Map<String,String>): String? = fields.firstOrNull { field ->
        val value = values[field.key]?.trim().orEmpty()
        if (value.isEmpty()) field.required else when (field.type) {
            "check" -> value != "확인"
            "select" -> value !in field.options
            else -> false
        }
    }?.label

    companion object {
        private val supported = setOf("text","phone","number","date","time","email","secret","long","select","check")
        private fun <T> JSONArray.readItems(max:Int,read:(JSONObject)->T):List<T> {
            require(length()<=max)
            return List(length()) { read(getJSONObject(it)) }
        }
        fun read(data: JSONObject?): DeskPage? = runCatching {
            require(data != null && data.optString("action") == "desk" && data.optString("purpose") == "attendance")
            val item = data.getJSONObject("page")
            val fields = item.getJSONArray("fields").readItems(40) { row ->
                val options = row.getJSONArray("options")
                require(options.length()<=30 && row.getString("type") in supported)
                DeskField(row.getString("key"),row.getString("label"),row.getString("type"),
                    row.getString("hint"),row.getBoolean("required"),row.getString("initial"),
                    List(options.length()) { options.getString(it) },
                    row.optInt("minimum"),row.optInt("maximum"),row.optInt("increment"))
            }
            val actions = item.getJSONArray("actions").readItems(24) { row ->
                require(row.getString("command").length in 1..4000)
                DeskAction(row.getString("label"),row.getString("detail"),row.getString("command"),
                    row.getBoolean("submit"),row.optString("photo"),row.optString("availability"))
            }
            val finished = item.getBoolean("finished")
            val code = item.optString("ticket")
            require(fields.map { it.key }.distinct().size == fields.size)
            require(!finished || (fields.isEmpty() && actions.isEmpty()))
            require(code.isEmpty() || (finished && code.matches(Regex("[0-9]{12}"))))
            DeskPage(item.getString("title"),item.getString("detail"),fields,actions,finished,code,
                item.optString("stage"),item.optString("kind"),item.optString("photo"))
        }.getOrNull()
    }
}

internal class DeskTrail {
    private val pages = ArrayDeque<Pair<DeskPage,Map<String,String>>>()
    val available get() = pages.isNotEmpty()

    fun push(page: DeskPage, values: Map<String,String>) {
        if (page.finished || page.stage !in setOf("catalog","schedule","slots")) {
            clear()
            return
        }
        val safe = if (page.stage == "schedule") values.filterKeys {
            it in setOf("quantity","minutes","linked","day","time")
        } else emptyMap()
        if (pages.size == 12) pages.removeFirst()
        pages.addLast(page to safe)
    }

    fun back() = pages.removeLastOrNull()
    fun clear() = pages.clear()
}
