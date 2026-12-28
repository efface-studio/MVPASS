package studio.efface.facepass

import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Base64
import java.util.UUID
import kotlin.math.abs

private const val MOTION_CAMERA = "rgb_challenge_v1"
private const val TRIAL_PROFILE = "sface-2021dec-int8-v1"
private const val CAPACITY = 32

private fun validUuid(id: String) = runCatching { UUID.fromString(id).toString() == id }.getOrDefault(false)

// Only a signed attendance sync can offer this online-only method. A regular
// model lease, cached roster or operator login alone cannot turn it on.
@ConsistentCopyVisibility
data class TrialPermit internal constructor(val id: String, val expires: Long, val sharing: String) {
    companion object {
        internal val enabled get() = BuildConfig.RGB_PILOT && BuildConfig.VERSION_NAME == "0.6.5"

        internal fun report(frontCamera: Boolean): String? =
            if (!enabled) null else if (frontCamera) MOTION_CAMERA else "unavailable"

        internal fun read(reply: JSONObject, camera: String?, now: Long): TrialPermit? {
            if (!enabled || camera != MOTION_CAMERA || reply.opt("action") != "pending" ||
                reply.opt("purpose") != "attendance" || reply.has("lease_until") || reply.has("people")) return null
            val features = reply.optJSONArray("features") ?: return null
            val rights = (0 until features.length()).map { features.optString(it) }.toSet()
            if (!rights.containsAll(listOf("face","people","member","kiosk_login","kiosk"))) return null
            val services = reply.optJSONObject("services") ?: return null
            if (services.opt("face") != false || services.opt("face_status") != "trial" ||
                services.opt("login") != true) return null
            val permit = services.optJSONObject("face_trial") ?: return null
            val id = permit.opt("id") as? String ?: return null
            val sharing = permit.opt("sharing") as? String ?: return null
            val end = permit.stamp("expires") ?: return null
            val issued = reply.stamp("issued_at") ?: return null
            if (!validUuid(id) || permit.opt("camera") != MOTION_CAMERA ||
                sharing !in setOf("site","organization") || issued !in now-30..now+30 ||
                end !in (maxOf(now,issued)+1)..253402300799L) return null
            return TrialPermit(id,end,sharing)
        }
    }
}

internal enum class TrialMode(val title: String) {
    ATTEND("얼굴 인증"), ENROLL("회원 얼굴 등록"), WITHDRAW("얼굴 등록 철회")
}

// Identity, biometric samples and attendance tickets never travel with the UI token.
internal class TrialVisit(val permit: TrialPermit, val mode: TrialMode, val operatorUntil: Long = 0L) {
    @Volatile var cancelled = false
    val admin get() = mode != TrialMode.ATTEND
    val until get() = if (admin) minOf(permit.expires,operatorUntil) else permit.expires
}

private class TrialRoster(
    val vectors: List<List<Vector>>, val tickets: List<Pair<String,String>>,
    val checked: Long, val requestedAt: Long
)

private fun decodeTrialVector(value: String): Vector {
    require(value.length == 684)
    val bytes = Base64.getDecoder().decode(value)
    val values = FloatArray(DIM)
    return try {
        require(bytes.size == DIM * 4)
        ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(values)
        val norm = values.sumOf { it.toDouble() * it }
        require(norm.isFinite() && abs(norm - 1.0) <= 1e-4)
        Vector.from(values)
    } finally {
        bytes.fill(0)
        values.fill(0f)
    }
}

/** One visit on the station worker. All replies have already been verified by DeviceApi. */
internal class TrialService(
    val visit: TrialVisit,
    private val operator: String?,
    private val authorized: () -> Boolean,
    private val post: (String, JSONObject) -> JSONObject,
    private val elapsed: () -> Long,
    private val now: () -> Long = ::epoch
) : AutoCloseable {
    private val permit = visit.permit
    private val validOperator = operator != null && operator.matches(Regex("[A-Za-z0-9_-]{43}"))
    private var member: DeskGrant? = null
    private var roster: TrialRoster? = null
    private var submitted = false

    private fun checkAccess() {
        if (visit.cancelled || !authorized() || now() >= visit.until ||
            (visit.admin && !validOperator)) throw Retry(if (visit.admin) "key" else "timeout")
    }

    private fun account(): String {
        checkAccess()
        val token = member ?: throw Retry("credentials")
        if (token.remaining(elapsed(),now()*1000) <= 0) throw Retry("credentials")
        return token.value
    }

    private fun send(action: String, body: JSONObject): JSONObject {
        checkAccess()
        val reply = post(action,body)
        check(reply.opt("purpose") == "attendance")
        return reply
    }

    private fun end(ticket: String) {
        runCatching { post("member-end",JSONObject().put("grant",ticket)) }
    }

    fun login(login: String, password: String): String {
        check(visit.admin && member == null && !submitted)
        require(AttendanceOptions.validLogin(login) && password.length in 1..256)
        val sent = elapsed()
        val reply = send("member-login",JSONObject().put("login",login).put("password",password)
            .put("intent","trial-face"))
        val ticket = DeskGrant.verified(reply)
            ?: throw Retry(if (reply.opt("action") == "limited") "limited" else "credentials")
        try {
            checkAccess()
            val name = reply.opt("name") as? String
            check(name != null && validField(name))
            member = checkNotNull(DeskGrant.read(reply,sent,elapsed(),now()*1000))
            return name
        } catch (error: Exception) {
            end(ticket)
            throw error
        }
    }

    private fun gallery(): TrialRoster {
        val sent = elapsed()
        val reply = send("trial-gallery",JSONObject().put("trial",permit.id).put("profile",TRIAL_PROFILE))
        checkAccess()
        if (reply.opt("action") == "full") throw Retry("full")
        check(reply.opt("action") == "eligible" && reply.opt("profile") == TRIAL_PROFILE &&
            reply.stamp("expires") == permit.expires)
        val checked = checkNotNull(reply.stamp("checked"))
        val issued = checkNotNull(reply.stamp("issued_at"))
        if (checked !in issued-30..issued || now()-checked !in 0L..30L) throw Retry("timeout")
        val tickets = reply.getJSONObject("tickets")
        val vectors = reply.getJSONObject("vectors")
        require(tickets.length() in 0..CAPACITY && tickets.length() == vectors.length())
        val refs = tickets.keys().asSequence().sorted().map { ref ->
            val value = tickets.get(ref) as String
            require(validUuid(ref) && value.matches(Regex("[0-9a-f]{64}")))
            ref to value
        }.toList()
        val samples = refs.map { (ref,_) ->
            val views = vectors.getJSONArray(ref)
            require(views.length() == 5)
            List(5) { decodeTrialVector(views.get(it) as String) }
        }
        return TrialRoster(samples,refs,checked,sent)
    }

    fun prepare(personal: Boolean = false, biometric: Boolean = false): List<List<Vector>> {
        check(roster == null && !submitted && visit.mode != TrialMode.WITHDRAW)
        if (visit.admin) {
            account()
            check(personal && biometric)
        }
        return loadRoster()
    }

    // A roster exists for an administrator only after checking both mandatory consents.
    // The same grant can restart an unsuccessful capture, never replay a registration.
    fun retake(): List<List<Vector>> {
        check(visit.mode == TrialMode.ENROLL && !submitted && roster != null)
        account()
        roster = null
        return loadRoster()
    }

    private fun loadRoster(): List<List<Vector>> {
        val data = gallery()
        if (!visit.admin && data.vectors.isEmpty()) throw Retry("empty")
        if (visit.admin && data.vectors.size >= CAPACITY) throw Retry("full")
        roster = data
        checkCapture()
        return data.vectors
    }

    fun checkCapture() {
        if (visit.admin) account() else checkAccess()
        val data = checkNotNull(roster)
        // Leave six seconds for the signed report. A clock rollback must never
        // extend the server's 45-second ticket or the operator's grant.
        if (!visit.admin && (now()-data.checked !in 0L..38L || elapsed()-data.requestedAt !in 0L..38999L))
            throw Retry("timeout")
    }

    private fun consent() = JSONObject().put("trial",permit.id)
        .put("member",account()).put("grant",checkNotNull(operator))

    fun withdraw(): CheckInResult {
        check(visit.mode == TrialMode.WITHDRAW && !submitted)
        submitted = true
        val reply = send("trial-withdraw",consent())
        check(reply.opt("action") == "removed" && reply.has("ref"))
        member = null
        if (reply.isNull("ref")) throw Retry("absent")
        check(validUuid(reply.get("ref") as String))
        return CheckInResult("얼굴 등록을 철회했습니다")
    }

    fun enroll(samples: List<Vector>): CheckInResult {
        check(visit.mode == TrialMode.ENROLL && !submitted)
        checkCapture()
        submitted = true
        if (samples.size != 5 || !TrialMatcher.consistent(samples)) throw Retry("inconsistent")
        // The roster may have changed since the first frame. Check every
        // orientation against a fresh list before committing the consent.
        val fresh = gallery()
        if (fresh.vectors.size >= CAPACITY) throw Retry("full")
        if (TrialMatcher.overlaps(samples,fresh.vectors)) throw Retry("similar")
        val ref = uuid()
        val body = consent().put("ref",ref).put("personal",true).put("biometric",true)
            .put("version",2).put("sharing",permit.sharing).put("profile",TRIAL_PROFILE)
            .put("vectors",JSONArray(samples.map { it.encode() }))
        val reply = send("trial-enroll",body)
        when (reply.opt("action") as? String) {
            "exists" -> throw Retry("linked")
            "full" -> throw Retry("full")
            "registered" -> check(reply.opt("ref") == ref)
            else -> throw Retry("offline")
        }
        member = null
        return CheckInResult("얼굴 등록 완료")
    }

    fun attend(index: Int): CheckInResult {
        check(!visit.admin && !submitted)
        submitted = true
        val data = checkNotNull(roster)
        val (ref,ticket) = data.tickets.getOrNull(index) ?: throw Retry("unknown")
        val body = JSONObject().put("trial",permit.id).put("ref",ref)
            .put("checked",data.checked).put("ticket",ticket)
        fun report(): JSONObject {
            checkCapture()
            return send("trial-attend",body)
        }
        // Retry only a lost transport response. The server enforces a single
        // daily visit and DeviceApi signs the same ticket with a fresh nonce.
        val reply = try { report() } catch (_: IOException) { report() }
        checkAccess()
        if (reply.opt("action") !in listOf("attended","already_attended")) throw Retry("disabled")
        val name = reply.opt("name") as? String ?: throw Retry("disabled")
        val moment = reply.stamp("moment") ?: throw Retry("disabled")
        check(validField(name) && moment in data.checked..data.checked+45)
        return CheckInResult.read(reply,qr=false).also { check(it.name != null) }
    }

    override fun close() {
        roster = null
        member?.value?.let(::end)
        member = null
        submitted = true
    }
}
