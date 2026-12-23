package studio.efface.facepass

import org.json.JSONArray
import org.json.JSONObject

enum class DeskShortcut(val key: String, val title: String) {
    ROOM("room","장소 대관"), EVENT("visitor","행사 신청"), ITEM("item","물품 대여"),
    CLUBS("clubs","동아리"), JOIN("signup","회원가입"), HISTORY("history","신청 내역");

    fun command(page: DeskPage, member: Boolean): String? {
        if (page.finished || page.fields.isNotEmpty() || this == CLUBS && !member || this == JOIN && member) return null
        val label = when {
            this != HISTORY -> title
            member -> "내 신청 내역"
            else -> "접수번호로 조회"
        }
        return page.actions.singleOrNull { !it.submit && !it.unavailable && it.label == label }?.command
    }
}

data class DeskAction(val label: String, val detail: String, val command: String, val submit: Boolean,
                      val photo: String = "", val availability: String = "",
                      val graphic: String = "", val summary:String = "", val location:String = "",
                      val unavailable:Boolean = false)
data class DeskField(val key: String, val label: String, val type: String, val hint: String,
                     val required: Boolean, val initial: String, val options: List<String>,
                     val minimum: Int = 0, val maximum: Int = 0, val increment: Int = 0) {
    val keyboard get() = when (key) {
        "center_password", "center_repeat" -> "password"
        "center_login" -> "login"
        "center_birth", "center_number" -> "eight_digits"
        else -> if (type == "number" && !key.startsWith("f_")) "integer" else type
    }
}

data class DeskPage(val title: String, val detail: String, val fields: List<DeskField>,
                    val actions: List<DeskAction>, val finished: Boolean, val ticket: String,
                    val stage: String = "", val kind: String = "", val photo: String = "",
                    val calendar: ReservationCalendar? = null) {
    fun defaults() = fields.associate { it.key to if (it.type == "secret") "" else it.initial }
    fun retained(values: Map<String,String>) = values.filterKeys { key ->
        fields.any { it.key == key && it.type != "secret" }
    }
    val confirmation get() = stage == "center-confirm" && fields.isEmpty() && actions.size == 2
        && actions.none { it.unavailable || it.submit }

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
                    row.getBoolean("submit"),row.optString("photo"),row.optString("availability"),
                    row.optString("graphic"),row.optString("summary"),row.optString("location"),row.optBoolean("unavailable"))
            }
            val finished = item.getBoolean("finished")
            val code = item.optString("ticket")
            require(fields.map { it.key }.distinct().size == fields.size)
            require(!finished || (fields.isEmpty() && actions.isEmpty()))
            require(code.isEmpty() || (finished && code.matches(Regex("[0-9]{12}"))))
            val stage = item.optString("stage")
            val calendar = item.optJSONObject("calendar")?.let {
                require(stage == "slots" && !finished && actions.isEmpty() && fields.isEmpty())
                ReservationCalendar(it)
            }
            val page = DeskPage(item.getString("title"),item.getString("detail"),fields,actions,finished,code,
                stage,item.optString("kind"),item.optString("photo"),calendar)
            if (item.has("picker")) {
                val picker = item.getString("picker")
                require(stage == "schedule" && actions.lastOrNull()?.submit == true && picker.length in 1..4000)
                page.copy(fields=fields.filterNot { it.key == "day" || it.key == "time" },
                    actions=actions.dropLast(1) + DeskAction("날짜와 시간 선택","",picker,true))
            } else page
        }.getOrNull()
    }
}

/** Server-local dates with one availability digit for each start interval. */
class ReservationCalendar(data: JSONObject) {
    val year = data.getInt("year")
    val month = data.getInt("month")
    val weekday = data.getInt("weekday")
    val today = data.getInt("today")
    val previous = data.getString("previous")
    val next = data.getString("next")
    val confirm = data.getString("confirm")
    val refresh = data.getString("refresh")
    private val interval = data.getInt("interval")
    private val offsets: List<Int>
    val slots: List<String>

    init {
        val begins = data.getJSONArray("offsets")
        val masks = data.getJSONArray("slots")
        require(year in 1..9999 && month in 1..12 && weekday in 0..6 &&
            masks.length() in 28..31 && begins.length() == masks.length() &&
            today in 0..masks.length() && interval in 5..240 &&
            confirm.isNotEmpty() && refresh.isNotEmpty() &&
            listOf(previous,next,confirm,refresh).all { it.length <= 4000 })
        offsets = List(begins.length()) { begins.getInt(it).also { start -> require(start in 0..1439) } }
        slots = List(masks.length()) { index ->
            masks.getString(index).also { mask ->
                require(mask.length <= 288 && offsets[index]+(mask.length-1)*interval < 1440 &&
                    mask.all { it == '0' || it == '1' })
            }
        }
    }

    data class Time(val minute:Int, val enabled:Boolean) {
        val period get() = if (minute < 720) 0 else if (minute < 1080) 1 else 2
        val title get() = "%02d:%02d".format(java.util.Locale.ROOT,minute/60,minute%60)
    }

    fun times(day:Int) = slots[day-1].mapIndexed { index, bit ->
        Time(offsets[day-1]+index*interval, bit == '1')
    }
}

internal class DeskTrail {
    private val pages = ArrayDeque<Pair<DeskPage,Map<String,String>>>()
    val available get() = pages.isNotEmpty()

    fun push(page: DeskPage, values: Map<String,String>) {
        if (page.finished || page.stage !in setOf("catalog","schedule","slots","clubs","intake")) {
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
