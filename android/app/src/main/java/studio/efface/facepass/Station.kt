package studio.efface.facepass

import android.app.ActivityManager
import android.content.Context
import com.google.mlkit.vision.face.FaceDetector
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.os.PowerManager
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64

data class Screen(
    val message: String, val state: String, val online: Boolean, val paired: Boolean,
    val purpose: Purpose, val progress: List<Int>, val greeting: String?, val brand: KioskBrand=KioskBrand(),
    val options: AttendanceOptions=AttendanceOptions(), val assistance: String = "idle",
    val trial: TrialPermit? = null
) {
    val enrolling get() = paired && progress.isNotEmpty() && message != "enrolled"
    val hasMenu get() = paired && state in setOf("pending","ready") &&
        progress.isEmpty() && message != "registered"

    // Re-rendering the same unregistered state must not interrupt setup.
    fun closesOperator(wasPaired: Boolean) =
        paired != wasPaired || state == "blocked" || message == "wiped"
}

// All state, inference and disk/network writes run on a single serial worker.
class Station(private val context: Context, private val detector: FaceDetector,
              private val render: (Screen) -> Unit) : AutoCloseable {
    private val store = DeviceStore(context)
    internal val updates = KioskUpdates(context,store)
    private val connectivity = context.getSystemService(ConnectivityManager::class.java)
    private val power = context.getSystemService(PowerManager::class.java)
    private val online get() = connectivity.activeNetwork != null
    private var client: DeviceApi? = null
    private var lease: Lease? = null
    private var leaseId: String? = null
    private var revision = 0L
    private var gallery: Gallery? = null
    private var models: Models? = null
    private var capture: Capture? = null
    private var enrollment: Enrollment? = null
    private var ticket: String? = null
    private var ticketExpiry = 0L
    private var nextFrame = 0L
    private var status = "unpaired"
    private var setupMessage = "unpaired"
    private var purpose = Purpose.ATTENDANCE
    private var editing = false
    @Volatile private var options = AttendanceOptions()
    val faceSetup get() = options.faceStatus
    private var assistance = "idle"
    @Volatile internal var trialPermit: TrialPermit? = null
        private set
    private var trialFlow: TrialFlow? = null
    private var trialWeights: TrialWeights? = null

    internal fun releaseTrialWeights() {
        if (trialFlow != null) return
        val previous = trialWeights
        trialWeights = null
        runCatching { previous?.close() }
    }

    private fun updatePermit(permit: TrialPermit?) {
        if (trialPermit == permit) return
        trialPermit = permit
        trialFlow?.let { finishTrial(it.visit) }
        releaseTrialWeights()
    }

    internal fun trial(visit: TrialVisit): TrialFlow {
        val api = checkNotNull(client)
        val key = if (visit.admin) grant else null
        fun authorized(): Boolean = TrialPermit.enabled && !visit.cancelled && online &&
            client === api && purpose == Purpose.ATTENDANCE && status == "pending" &&
            trialPermit == visit.permit && if (visit.admin) {
                editing && key != null && grant == key && uptime() < grantDeadline
            } else !editing
        if (!authorized()) throw Retry(if (visit.admin && (key == null || uptime() >= grantDeadline)) "key" else "offline")
        trialFlow?.let { check(it.visit === visit); return it }
        val service = TrialService(visit,key,::authorized,{ operation,body ->
            if (operation == "trial-attend" || operation == "trial-enroll") checkTrialCamera()
            api.post(operation,body)
        },::uptime)
        return TrialFlow(context, service, detector) {
            trialWeights ?: TrialWeights(context).also { trialWeights = it }
        }.also { trialFlow = it }
    }

    internal fun checkTrialCamera() {
        if (power.currentThermalStatus >= PowerManager.THERMAL_STATUS_SEVERE) throw Retry("heat")
        if (context.checkSelfPermission(android.Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED ||
            cameraCheck == CameraCheck.FAILED) throw Retry("camera")
    }

    internal fun finishTrial(visit: TrialVisit) {
        if (trialFlow != null && trialFlow?.visit !== visit) return
        visit.cancelled = true
        val previous = trialFlow
        trialFlow = null
        if (visit.admin) closeOperator()
        previous?.close()
    }

    var choseFace = false
    fun terminalPost(action: String, data: JSONObject): JSONObject {
        check(online && purpose == Purpose.ATTENDANCE && status in setOf("pending","ready"))
        require(action in setOf("member-login","member-qr","member-end","apply","desk","help"))
        val response = checkNotNull(client).post(action,data)
        if (action == "help" && response.optString("action") == "assistance") {
            assistance = response.optString("status","idle")
            lastScreen = null
        }
        return response
    }

    fun refreshView() {
        lastScreen = null
        sync()
    }
    private var grant: String? = null
    private var grantDeadline = 0L
    private var completedUntil = 0L
    var cameraCheck = CameraCheck.STANDBY
    private var lastScreen: Screen? = null
    private fun uptime() = SystemClock.elapsedRealtime()

    private fun show(reason: String,greeting: String? = null) {
        val progress = enrollment?.let { enrollmentProgress(it.count,capture?.progress ?: 0) }
            ?: if (reason == "enrolled" && uptime() < completedUntil) listOf(100,100,100) else emptyList()
        val screen = Screen(reason,status,online,client != null,purpose,progress,greeting,client?.branding ?: KioskBrand(),options,assistance,trialPermit)
        if (lastScreen != screen) {
            render(screen)
            lastScreen = screen.copy(greeting = null)
        }
    }

    fun edit() {
        trialFlow?.let { finishTrial(it.visit) }
        editing = true
        cancelEnrollment()
        grant = null
        grantDeadline = 0
    }

    fun closeOperator() {
        grant = null
        grantDeadline = 0
        editing = false
    }

    fun verifyOperator(code: String): RegistrationGrant {
        check(editing && online && status in setOf("pending","ready"))
        grant = null
        require(code.matches(Regex("[0-9]{6}")))
        val answer = checkNotNull(client).post("operator",JSONObject().put("key",code))
        check(answer.getString("purpose") == purpose.code)
        if (answer.getString("action") != "unlocked") throw Retry("key")
        val expires = answer.getLong("expires_at")
        val seconds = expires-epoch()
        check(seconds in 1..180L+30)
        val details = RegistrationGrant(answer.getString("site_name"),expires,answer.getLong("valid_until"),
            answer.getBoolean("can_enroll") && gallery != null, SignupForm.read(answer.optJSONObject("form")),
            answer.optJSONObject("panel")?.let(OperatorState::read),purpose,answer.optBoolean("can_issue_member",false))
        grant = answer.getString("grant")
        grantDeadline = uptime()+minOf(180L,seconds)*1000L
        return details
    }

    fun manage(session: RegistrationGrant, action: String): RegistrationGrant {
        check(editing && online && uptime() < grantDeadline && session.purpose == purpose)
        require(action in setOf("inspect","pause","resume"))
        val payload = JSONObject().put("grant",checkNotNull(grant)).put("action",action)
        val response = checkNotNull(client).post("operator-panel",payload)
        check(response.getString("action") == "panel" && response.getString("purpose") == purpose.code)
        val state = OperatorState.read(response.getJSONObject("panel"))
        sync()
        check(editing && grant != null && uptime() < grantDeadline && purpose == session.purpose)
        if (enrollment == null) show(if (status == "pending") "pending" else "absent")
        return session.copy(panel=state,biometric=session.biometric && gallery != null && state.face)
    }

    fun createProfile(name: String, affiliation: String, evidence: String?, form:JSONObject, member:JSONObject? = null): Boolean {
        require(validField(name) && validField(affiliation) && (evidence == null || validField(evidence)))
        check(online && editing && uptime() < grantDeadline && purpose != Purpose.ACCESS)
        val payload = JSONObject().put("grant",checkNotNull(grant))
            .put("name",name).put("affiliation",affiliation).put("consent_ref",evidence).put("form",form)
        if (member != null) payload.put("member",member)
        try {
            val result = checkNotNull(client).post("register",payload)
            check(result.getString("purpose") == purpose.code)
            if (result.getString("action") == "exists") throw Retry("exists")
            if (result.getString("action") == "rejected" && result.has("reason")) {
                val reason = result.optString("reason")
                throw Retry(if (reason == "member_login_taken" || reason == "member_unavailable") reason else "form")
            }
            check(result.getString("action") == "registered")
            if (result.has("ticket")) {
                check(evidence != null)
                connect(result.getString("ticket"))
                return enrollment != null
            }
            nextFrame = uptime()+2500
            show("registered")
            return false
        } finally { closeOperator() }
    }

    // A damaged or temporarily unreadable installation is not an empty device.
    private fun canConnect(): Boolean {
        if (runCatching { store.read("config") == null }.getOrDefault(false)) return true
        setupMessage = "account_storage"
        show(setupMessage)
        return false
    }

    fun loginKiosk(login: String, password: String) {
        if (client != null) return refreshView()
        if (!canConnect()) return
        lastScreen = null
        try {
            check(online)
            link(KioskAccount.login(login, password), byAccount = true)
        } catch (error: Exception) {
            setupMessage = (error as? Retry)?.reason ?: "account_network"
            show(setupMessage)
        }
    }

    fun connect(json: String) {
        if (client != null) {
            val p = gallery?.profile
            if (!editing || grant == null || uptime() >= grantDeadline ||
                !online || p == null || !json.matches(Regex("[0-9]{10}"))) {
                show("ticket")
                return
            }
            enrollment = Enrollment(p)
            ticket = json
            ticketExpiry = uptime()+90000
            capture?.clear()
            show("front")
            return
        }
        if (!canConnect()) return
        try {
            require(json.length <= 32768)
            link(JSONObject(json), byAccount = false)
        } catch (error: Exception) {
            setupMessage = if (error is Retry && error.reason == "hardware_key") "hardware_key" else "pair_error"
            show(setupMessage)
        }
    }

    private fun link(invite: JSONObject, byAccount: Boolean) {
        val code = invite.get("code") as String
        require(code.matches(Regex("[A-Za-z0-9_-]{43}")))
        val config = connectionFields(invite)
        val api = DeviceApi(config,store)
        val body = JSONObject().put("code",code)
            .put("public_key",store.provision()).put("platform","android")
        // A lost pair reply must not strand an already-bound device. The encrypted
        // draft has neither login, password nor invitation code.
        if (byAccount) store.write("pending-link",config.toString().toByteArray())
        val reply = api.post("pair",body)
        check(reply.getString("action") == "paired" && !reply.optBoolean("local_sync"))
        activate(config, api, reply)
        sync()
    }

    private fun activate(config: JSONObject, api: DeviceApi, reply: JSONObject) {
        purpose = Purpose.from(reply.getString("purpose"))
        config.put("purpose",purpose.code)
        store.write("config",config.toString().toByteArray())
        store.remove("pending-link")
        client = api
        setupMessage = "unpaired"
    }

    private fun cancelEnrollment() {
        ticket = null
        enrollment = null
        capture?.clear()
    }

    private fun invalidate(state: String, forget: Boolean = false) {
        cancelEnrollment()
        if (state != "pending") {
            updatePermit(null)
            closeOperator()
        }
        models?.close()
        models = null
        capture = null
        gallery = null
        lease = null
        leaseId = null
        revision = 0L
        status = state
        if (forget) {
            store.remove("roster")
            store.remove("embedding")
            store.remove("pad")
        }
    }

    private fun model(api: DeviceApi, profile: Profile, kind: String, hash: String): ByteArray {
        store.read(kind)?.let { if (it.sha256() == hash) return it }
        val res = api.post("model",JSONObject().put("version",profile.version).put("kind",kind))
        check(res.getString("action") == "model")
        val bytes = Base64.getDecoder().decode(res.getString("data"))
        check(bytes.sha256() == hash)
        store.write(kind,bytes)
        return bytes
    }

    private fun configure(api: DeviceApi, data: JSONObject) {
        val p = data.getJSONObject("model").profile()
        val list = data.getJSONArray("people")
        val people = List(list.length()) { i ->
            val user = list.getJSONObject(i)
            val vectors = user.getJSONArray("vectors")
            Person(user.getString("id"),user.getLong("start"),user.getLong("end"),
                List(vectors.length()) { Vector.decode(vectors.getString(it)) })
        }
        val fresh = Gallery(data.getString("site_id"),p,people)
        invalidate("loading")
        val loaded = LiteModels(p,model(api,p,"embedding",p.embeddingHash),model(api,p,"pad",p.padHash))
        models = loaded
        capture = Capture(p,loaded)
        gallery = fresh
        revision = data.getLong("revision")
        store.write("roster",data.toString().toByteArray())
    }

    private fun flush(api: DeviceApi) {
        for (batch in store.pending().take(256).chunked(32)) {
            val events = JSONArray()
            batch.forEach { events.put(JSONObject(String(checkNotNull(store.read(it)),Charsets.UTF_8))) }
            val receipt = api.post("history",JSONObject().put("events",events))
            check(receipt.getString("action") == "recorded")
            val ids = receipt.getJSONArray("ids")
            val ack = List(ids.length()) { "event-"+ids.getString(it) }.toSet()
            check(ack == batch.toSet())
            batch.forEach(store::remove)
        }
    }

    fun sync() {
        try {
            var draft: JSONObject? = null
            if (client == null) {
                val raw = store.read("config")
                if (raw == null) {
                    val pending = store.read("pending-link") ?: return show(setupMessage)
                    if (!online) return show(setupMessage)
                    draft = JSONObject(String(pending,Charsets.UTF_8))
                    require(draft.getString("url") == KioskAccount.origin && !draft.has("tls_ca"))
                } else {
                    val config = JSONObject(String(raw,Charsets.UTF_8))
                    client = DeviceApi(config,store)
                    purpose = Purpose.from(config.optString("purpose","attendance"))
                }
            }
            val api = client ?: DeviceApi(checkNotNull(draft),store)
            if (draft == null) updates.attach(api)
            if (!online) { updatePermit(null); show("offline"); return }
            val cache = if (gallery == null) store.read("roster")?.let { JSONObject(String(it,Charsets.UTF_8)) } else null
            val previous = cache?.getLong("revision") ?: revision
            val info = ActivityManager.MemoryInfo()
            context.getSystemService(ActivityManager::class.java).getMemoryInfo(info)
            val health = cameraCheck.health(
                power.currentThermalStatus >= PowerManager.THERMAL_STATUS_SEVERE,
                info.lowMemory
            )
            val req = JSONObject().put("app_version",BuildConfig.VERSION_NAME).put("revision",previous)
                .put("model_version",gallery?.profile?.version).put("health",health)
                .put("memory_mb",info.availMem/1048576)
            val camera = if (BuildConfig.RGB_PILOT && purpose == Purpose.ATTENDANCE)
                TrialPermit.report(TrialPermit.enabled && FaceCamera.supportsTrial(context))
                else null
            if (camera != null) req.put("face_camera",camera)
            val began = uptime()
            val res = api.post("sync",req)
            if (draft != null) {
                // DeviceApi verifies the signed reply and both IDs before activation.
                activate(draft,api,res)
                updates.attach(api)
            }
            purpose = Purpose.from(res.getString("purpose"))
            val features = res.optJSONArray("features")
            val includesFace = purpose == Purpose.ATTENDANCE && features != null &&
                (0 until features.length()).any { features.optString(it) == "face" }
            options = AttendanceOptions.read(res.optJSONObject("services"),includesFace)
            if (BuildConfig.RGB_PILOT) updatePermit(TrialPermit.read(res,camera,epoch()))
            assistance = res.optString("assistance","idle")
            if (purpose == Purpose.ATTENDANCE && !options.face && res.getString("action") == "pending") choseFace = false
            when (val action = res.getString("action")) {
                "wipe" -> {
                    invalidate("unpaired",true)
                    store.pending().forEach(store::remove)
                    runCatching { api.post("wipe",JSONObject()) }
                    updates.detach()
                    store.destroy()
                    client = null
                    return show("wiped")
                }
                "blocked", "pending" -> {
                    invalidate(action,true)
                    if (action == "pending") { flush(api); updates.sync(api,res) }
                    else updates.detach()
                    return show(action)
                }
                "ready", "unchanged" -> {
                    val next = res.getLong("revision")
                    require(next >= previous && next > 0)
                    if (action == "ready") configure(api,res)
                    else {
                        require(next == previous)
                        if (cache != null) configure(api,cache)
                        check(revision == next && gallery != null)
                    }
                    leaseId = res.getString("nonce")
                    lease = Lease(res.getLong("issued_at"),began,res.getLong("lease_until"),res.getLong("offline_until"))
                    status = "ready"
                }
                else -> error("Invalid response")
            }
            flush(api)
            updates.sync(api,res)
            if (uptime() >= nextFrame && enrollment == null && !editing) show("absent")
        } catch (_: Exception) {
            if (client == null && status == "unpaired") {
                if (canConnect()) show(setupMessage)
                return
            }
            invalidate("sync_error")
            show("sync_error")
        }
    }

    fun resetCapture() = cancelEnrollment()

    val cameraProfile: Profile? get() = gallery?.profile

    fun needsFrame(): Boolean {
        if (cameraCheck != CameraCheck.READY || editing || uptime() < nextFrame) return false
        if (enrollment == null && !choseFace) return false
        if (power.currentThermalStatus >= PowerManager.THERMAL_STATUS_SEVERE) {
            capture?.clear()
            show("thermal")
            return false
        }
        if (enrollment != null && (uptime() >= ticketExpiry || !online)) {
            cancelEnrollment()
            show("ticket")
            return false
        }
        if (lease == null) return false
        try { lease?.now(epoch(),uptime(),online) } catch (_: Retry) {
            capture?.clear()
            show("expired")
            return false
        }
        return true
    }

    private fun register(scan: Scan, flow: Enrollment, roster: Gallery) {
        val shots = flow.add(scan)
        if (shots == null) {
            show(if (flow.count == 1) "left" else "right")
            return
        }
        val body = JSONObject().put("ticket",ticket).put("version",roster.profile.version)
            .put("revision",revision).put("shots",JSONArray(shots.map {
                JSONObject().put("vector",it.vector.encode()).put("live",it.live)
                    .put("yaw",it.yaw).put("span_ms",it.spanMs)
            }))
        cancelEnrollment()
        val res = checkNotNull(client).post("enroll",body)
        check(res.getString("action") == "enrolled")
        nextFrame = uptime()+2800
        completedUntil = nextFrame
        show("enrolled")
        sync()
    }

    private fun record(match: Match, timestamp: Long, connected: Boolean, scan: Scan?) {
        val id = uuid()
        val event = JSONObject().put("id",id).put("at",timestamp).put("revision",revision)
            .put("lease_id",checkNotNull(leaseId))
            .put("version",checkNotNull(gallery).profile.version).put("reason",match.reason)
            .put("mode",if (connected) "online" else "offline")
            .put("user_id",match.person?.id).put("score",match.best).put("next",match.next)
            .put("live",scan?.live).put("span_ms",scan?.spanMs)
        check(store.pending().size < 10000)
        store.write("event-$id",event.toString().toByteArray())
        val result = if (connected) {
            val start = uptime()
            val reply = checkNotNull(client).post("decide",event)
            val outcome = confirmation(purpose,match.reason,id,reply)
            check(uptime()-start <= 5000)
            store.remove("event-$id")
            outcome
        } else confirmation(purpose,match.reason,id,null)
        if (result.message in setOf("allow","attended","redeemed","queued")) {
            val now = checkNotNull(lease).now(epoch(),uptime(),connected)
            check(match.person != null && now >= match.person.start && now < match.person.end)
        }
        nextFrame = uptime() + if (result.greeting == null) 2600 else 5000
        if (result.message in setOf("attended","already_attended","queued")) choseFace = false
        show(result.message,result.greeting)
    }

    fun frame(faces: List<Face>, rgb: RgbFrame, timestampMs: Long) {
        val roster = gallery ?: return
        try {
            val person = faces.singleOrNull()
            val active = enrollment
            if (active != null && person != null && !active.accepts(person.yaw)) {
                capture?.clear()
                show(when (active.count) { 1 -> "left"; 2 -> "right"; else -> "front" })
                return
            }
            val scan = checkNotNull(capture).accept(faces,rgb,timestampMs)
            val connected = online
            val now = checkNotNull(lease).now(epoch(),uptime(),connected)
            if (scan == null) {
                show(when (enrollment?.count) { 0 -> "front"; 1 -> "left"; 2 -> "right"; else -> "scanning" })
                return
            }
            val flow = enrollment
            if (flow != null) {
                check(connected && uptime() < ticketExpiry)
                register(scan,flow,roster)
            } else record(roster.identify(scan.vector,now),now,connected,scan)
        } catch (retry: Retry) {
            when {
                retry.reason == "pose" -> show(when (enrollment?.count) { 1 -> "left"; 2 -> "right"; else -> "front" })
                retry.reason == "spoof" && enrollment == null -> {
                    try {
                        val connected = online
                        val now = checkNotNull(lease).now(epoch(),uptime(),connected)
                        record(Match("spoof"),now,connected,null)
                    } catch (_: Exception) { invalidate("sync_error"); show("sync_error") }
                }
                else -> show(retry.reason)
            }
        } catch (_: Exception) { invalidate("sync_error"); show("sync_error") }
    }

    override fun close() {
        updates.close()
        invalidate("closed")
        releaseTrialWeights()
    }
}
