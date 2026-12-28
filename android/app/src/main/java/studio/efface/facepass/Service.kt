package studio.efface.facepass

import org.json.JSONObject

enum class Purpose(val code: String, val accepted: String, val title: String) {
    ATTENDANCE("attendance","attended","출석 체크"),
    RESERVATION("reservation","redeemed","예약 확인"),
    ACCESS("access","matched","출입 인증");

    companion object {
        fun from(code: String) = entries.single { it.code == code }
    }
}

data class Confirmation(val message: String, val greeting: String? = null)

// Only a verified, fresh response bound to this exact event may show a name.
// A disconnected attendance is queued, and a reservation always needs the server.
fun confirmation(purpose: Purpose, match: String, id: String, reply: JSONObject?): Confirmation {
    if (reply == null) return Confirmation(when {
        match != "candidate" -> match
        purpose == Purpose.ATTENDANCE -> "queued"
        purpose == Purpose.RESERVATION -> "online_required"
        else -> "allow"
    })
    check(reply.getString("id") == id && reply.getString("purpose") == purpose.code)
    val reason = reply.getString("reason")
    val action = reply.getString("action")
    if (action == "deny") {
        val known = listOf("forbidden","already_attended","already_used","no_reservation","online_required")
        return Confirmation(when {
            reason in known -> reason
            match == "candidate" -> "denied"
            else -> match
        })
    }
    check(action == "allow" && match == "candidate" && reason == purpose.accepted)
    if (purpose == Purpose.ACCESS) return Confirmation("allow")
    if (purpose == Purpose.RESERVATION) return Confirmation("redeemed")
    val person = reply.optJSONObject("welcome") ?: return Confirmation("attended")
    val name = person.getString("name")
    val team = person.getString("affiliation")
    check(name.isNotBlank() && name.length <= 80 && team.length <= 80)
    check((name + team).none { it.isISOControl() })
    return Confirmation("attended","환영합니다, "+name+"님"+if (team.isBlank()) "" else " ("+team+")")
}

data class OperatorState(
    val name: String, val checks: Int?, val requests: Int?, val siteEnabled: Boolean,
    val paused: Boolean, val face: Boolean,
) {
    companion object {
        fun read(data: JSONObject) = OperatorState(data.getString("name"),
            data.optInt("checks",-1).takeIf { it >= 0 }, data.optInt("requests",-1).takeIf { it >= 0 },
            data.getBoolean("site_enabled"), data.getBoolean("paused"), data.getBoolean("face"))
    }
}

data class RegistrationGrant(
    val site: String, val expires: Long, val validUntil: Long, val biometric: Boolean,
    val form: SignupForm, val panel: OperatorState?, val purpose: Purpose,
    val canIssueMember: Boolean = false,
)

// Keep credentials out of the organization's custom answers and diagnostic strings.
internal class AssistedMember(private val login: String, private val password: String, confirmation: String) {
    val problem = when {
        login.isEmpty() && password.isEmpty() && confirmation.isEmpty() -> null
        !AttendanceOptions.validLogin(login) -> "아이디는 영문, 숫자, 마침표, 밑줄, 하이픈으로 입력해 주세요."
        password.trim().length < 8 || password.length > 256 || password == login || password == login.lowercase() ->
            "비밀번호는 아이디와 다르게 8자 이상 입력해 주세요."
        password != confirmation -> "비밀번호가 일치하지 않습니다."
        else -> null
    }

    fun credentials(): JSONObject? {
        check(problem == null)
        return if (login.isEmpty()) null else JSONObject().put("login",login).put("password",password)
    }
}

fun enrollmentProgress(completed: Int,current: Int): List<Int> {
    require(completed in 0..3 && current in 0..99)
    return List(3) { step ->
        when {
            step < completed -> 100
            step == completed -> current
            else -> 0
        }
    }
}

fun validField(value: String) = value.isNotBlank() && value.length <= 80 && value.none { it.isISOControl() }
