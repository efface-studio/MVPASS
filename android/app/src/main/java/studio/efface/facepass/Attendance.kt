package studio.efface.facepass

import org.json.JSONObject
import java.security.MessageDigest

// Last camera check in this foreground session. Do not open the camera just
// to report health, or claim readiness while waiting for the first use.
enum class CameraCheck {
    STANDBY, READY, FAILED;

    fun health(hot: Boolean, lowMemory: Boolean): String = when {
        hot -> "thermal"
        lowMemory -> "memory"
        this == FAILED -> "camera"
        this == READY -> "ok"
        else -> "standby"
    }

    fun onStop() = if (this == FAILED) FAILED else STANDBY
}

/** One camera binding. A single clear frame can still be missing a second QR. */
internal class QrConfirmation {
    private class Pending(val digest: ByteArray,val visit: Long,val time: Long,val regularRetry: Boolean)
    private var pending: Pending? = null
    private var missedRetries = 0

    // A full-strength pass can merge adjacent modules on an HD feed.
    // Give two lighter passes a chance before cycling back to full detail.
    val gentleRetry: Boolean get() = missedRetries != 0

    // A code recovered on a regular retry gets one enhanced confirmation.
    // The extra pass cannot start a new chain of retries.
    val retryNext: Boolean get() = pending?.regularRetry == true

    fun confirm(code: String?, token: Long, now: Long, regularRetry: Boolean = false): String? {
        val previous = pending
        pending = null
        if (code == null && (regularRetry || previous?.regularRetry == true)) {
            missedRetries = (missedRetries + 1) % 3
        }
        if (code == null || !AttendanceOptions.isCode(code) || now < 0) return null
        val digest = MessageDigest.getInstance("SHA-256").digest(code.toByteArray())
        if (previous != null && previous.visit == token) {
            if (now <= previous.time) return null
            if (now - previous.time <= 500 && MessageDigest.isEqual(previous.digest,digest)) return code
        }
        pending = Pending(digest,token,now,regularRetry)
        return null
    }
}

enum class EntryMethod { LOGIN, QR, GUEST }

data class AttendanceOptions(
    val organization: String = "", val site: String = "",
    val qr: Boolean = false, val login: Boolean = false, val kinds: List<String> = emptyList(),
    val face: Boolean = false, val frontdesk: Boolean = false, val faceStatus: String? = null,
    val facilityVisit: Boolean = false, val lookup: Boolean = false,
    val signup: Boolean = false, val titles: Map<String,String> = emptyMap()
) {
    val showsFace get() = face || faceStatus != null
    val faceNotice get() = when (faceStatus) {
        "model" -> "이곳은 아직 얼굴 인증 설정이 끝나지 않았어요."
        "device" -> "이 기기는 얼굴 인증 승인을 기다리고 있어요."
        "unsupported" -> "이 기기는 얼굴 인증을 지원하지 않아요."
        else -> "지금은 이 기기에서 얼굴 인증을 할 수 없어요."
    }
    val available get() = showsFace || login || qr || shortcuts.isNotEmpty() || frontdesk
    val guestDesk get() = frontdesk || shortcuts.any { it != DeskShortcut.CLUBS && it != DeskShortcut.JOIN }
    fun display(entry: DeskShortcut) = titles[entry.key] ?: entry.title
    fun methodsFor(destination: DeskShortcut?) = entryMethods.filter {
        when {
            destination == DeskShortcut.JOIN -> false
            it != EntryMethod.GUEST -> true
            destination == DeskShortcut.ROOM && facilityVisit -> lookup
            else -> destination != DeskShortcut.CLUBS
        }
    }
    val entryMethods: List<EntryMethod> get() = buildList {
        if (shortcuts.isEmpty() && !frontdesk) return@buildList
        if (login) add(EntryMethod.LOGIN)
        if (qr) add(EntryMethod.QR)
        if (guestDesk) add(EntryMethod.GUEST)
    }
    val shortcuts get() = DeskShortcut.entries.filter {
        when (it) {
            DeskShortcut.JOIN -> signup
            DeskShortcut.HISTORY -> false
            else -> it.key in kinds
        }
    }
    val welcomeName get() = organization.ifBlank { site.ifBlank { "MovePass" } }
    val heading get() = listOf(organization,site).filter { it.isNotBlank() }.distinct().joinToString(" · ")

    companion object {
        fun read(data: JSONObject?, includesFace: Boolean = false): AttendanceOptions {
            if (data == null) return AttendanceOptions()
            val kinds = data.optJSONArray("kinds")
            val allowed = if (kinds == null) emptyList() else (0 until kinds.length())
                .map { kinds.optString(it) }.filter { it in setOf("room","visitor","item") }
            val clubs = data.optBoolean("clubs") && (data.optBoolean("qr") || data.optBoolean("login"))
            // Older servers include the feature in the signed contract, with no readiness detail.
            val status = (data.opt("face_status") as? String) ?: if (includesFace) "unavailable" else null
            val labels = data.optJSONObject("titles")
            val titles = mapOf("room" to "room", "visitor" to "program", "item" to "equipment", "signup" to "signup")
                .mapValues { labels?.opt(it.value) as? String ?: "" }.filterValues { it.isNotBlank() }
            return AttendanceOptions(data.optString("organization"),data.optString("site"),
                data.optBoolean("qr"),data.optBoolean("login"),if (clubs) allowed+"clubs" else allowed,
                data.optBoolean("face"),data.optBoolean("frontdesk"),status,
                data.optBoolean("facility_visit"),data.optBoolean("center_lookup"),data.optBoolean("center_signup"),titles)
        }
        private val code = Regex("MVP1\\.[A-Za-z0-9_-]{43}")
        private val account = Regex("[A-Za-z0-9._-]{1,64}")
        fun isCode(value: String) = value.matches(code)
        fun validLogin(value: String) = value.matches(account)
    }
}

enum class CheckIn(val seconds: Long) {
    HOME(0), MENU(60), SERVICE(60), DESK(60), RECEIPT(8), TICKET(25), LOGIN(60), REVIEW(90), FACE(60), QR(60), SENDING(20), DONE(5), ERROR(12)
}

data class CheckInResult(val message: String, val name: String? = null, val moment: Long? = null) {
    companion object {
        fun read(result: JSONObject?, qr: Boolean): CheckInResult {
            val error = CheckInResult("연결 상태를 확인하고 다시 시도해 주세요.")
            if (result == null || result.optString("purpose") != "attendance") return error
            return when (val action = result.optString("action")) {
                "attended","already_attended" -> {
                    val name = result.optString("name")
                    val affiliation = result.optString("affiliation")
                    val time = result.optLong("moment")
                    if (time <= 0 || name.isBlank() || name.length > 80 || affiliation.length > 80 ||
                        (name + affiliation).any { it.isISOControl() }) return error
                    CheckInResult(if (action == "attended") "출석 완료" else "오늘 이미 출석했습니다",
                        name + "님" + if (affiliation.isBlank()) "" else " ($affiliation)", time)
                }
                "invalid" -> CheckInResult(if (qr) "회원 웹에서 새 QR 코드를 발급해 주세요."
                    else "아이디 또는 비밀번호를 확인해 주세요.")
                "limited" -> CheckInResult("로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요.")
                else -> error
            }
        }
    }
}

// Reject JSON strings and fractions instead of coercing signed times.
internal fun JSONObject.stamp(key: String): Long? {
    val value = opt(key)
    return if (value is Int) value.toLong() else value as? Long
}

// The signed expiry is the upper bound. Touches, a slow reply, or moving
// the system clock backward must never extend a visitor's identity.
internal class DeskGrant private constructor(
    val value: String, private val from: Long, private val deadline: Long, private val wallEnd: Long
) {
    fun remaining(uptime: Long, wall: Long): Long {
        if (uptime < from || wall < 0) return 0
        return minOf(deadline - uptime, wallEnd - wall).coerceAtLeast(0)
    }

    companion object {
        private val token = Regex("[0-9a-f]{64}")
        fun verified(reply: JSONObject?): String? {
            if (reply?.optString("action") != "verified") return null
            return (reply.opt("grant") as? String)?.takeIf { token.matches(it) }
        }

        fun read(reply: JSONObject?, sent: Long, uptime: Long, wall: Long): DeskGrant? {
            val value = verified(reply) ?: return null
            if (reply == null || sent < 0 || uptime < sent || wall < 0) return null
            val issued = reply.stamp("issued_at") ?: return null
            val seconds = reply.stamp("seconds") ?: return null
            if (issued !in 1L..253402300799L || seconds !in 1L..300L) return null
            val end = if (reply.has("expires_at")) reply.stamp("expires_at") ?: return null else issued + seconds
            if (end <= issued || end > issued + seconds) return null
            val left = minOf((end - issued)*1000 - (uptime - sent), end*1000 - wall)
            if (left <= 0 || uptime > Long.MAX_VALUE - left) return null
            return DeskGrant(value, uptime, uptime + left, end*1000)
        }
    }
}
