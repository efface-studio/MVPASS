package studio.efface.facepass

import android.app.ActivityManager
import android.content.Context
import android.net.ConnectivityManager
import android.os.PowerManager
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64

data class Screen(val message: String, val state: String, val online: Boolean, val paired: Boolean)

// All state, inference and disk/network writes run on a single serial worker.
class Station(private val context: Context, private val render: (Screen) -> Unit) : AutoCloseable {
    private val store = DeviceStore(context)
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
    var cameraReady = false
    private var lastScreen: Screen? = null
    private fun uptime() = SystemClock.elapsedRealtime()

    private fun show(reason: String) {
        val screen = Screen(reason,status,online,client != null)
        if (lastScreen != screen) { render(screen); lastScreen = screen }
    }

    fun connect(json: String) {
        if (client != null) {
            val p = gallery?.profile
            if (!online || p == null || !json.matches(Regex("[0-9]{10}"))) { show("ticket"); return }
            enrollment = Enrollment(p)
            ticket = json
            ticketExpiry = uptime()+90000
            capture?.clear()
            show("front")
            return
        }
        try {
            val config = JSONObject(json)
            val api = DeviceApi(config,store)
            val body = JSONObject().put("code",config.getString("code"))
                .put("public_key",store.provision()).put("platform","android")
            check(api.post("pair",body).getString("action") == "paired")
            config.remove("code")
            store.write("config",config.toString().toByteArray())
            client = api
            sync()
        } catch (_: Exception) { show("pair_error") }
    }

    private fun cancelEnrollment() {
        ticket = null
        enrollment = null
        capture?.clear()
    }

    private fun invalidate(state: String, forget: Boolean = false) {
        cancelEnrollment()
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
            if (client == null) {
                val raw = store.read("config") ?: return show("unpaired")
                client = DeviceApi(JSONObject(String(raw,Charsets.UTF_8)),store)
            }
            val api = checkNotNull(client)
            if (!online) { show("offline"); return }
            val cache = if (gallery == null) store.read("roster")?.let { JSONObject(String(it,Charsets.UTF_8)) } else null
            val previous = cache?.getLong("revision") ?: revision
            val info = ActivityManager.MemoryInfo()
            context.getSystemService(ActivityManager::class.java).getMemoryInfo(info)
            val health = when {
                !cameraReady -> "camera"
                power.currentThermalStatus >= PowerManager.THERMAL_STATUS_SEVERE -> "thermal"
                info.lowMemory -> "memory"
                else -> "ok"
            }
            val req = JSONObject().put("app_version","0.1.0").put("revision",previous)
                .put("model_version",gallery?.profile?.version).put("health",health)
                .put("memory_mb",info.availMem/1048576)
            val began = uptime()
            val res = api.post("sync",req)
            when (val action = res.getString("action")) {
                "wipe" -> {
                    invalidate("unpaired",true)
                    store.pending().forEach(store::remove)
                    runCatching { api.post("wipe",JSONObject()) }
                    store.destroy()
                    client = null
                    return show("wiped")
                }
                "blocked", "pending" -> {
                    invalidate(action,true)
                    if (action == "pending") flush(api)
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
            if (uptime() >= nextFrame) show("absent")
        } catch (_: Exception) {
            invalidate("sync_error")
            show("sync_error")
        }
    }

    fun resetCapture() = cancelEnrollment()

    fun needsFrame(): Boolean {
        if (uptime() < nextFrame) return false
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
            val res = checkNotNull(client).post("decide",event)
            check(res.getString("id") == id)
            val action = res.getString("action")
            check(action == "allow" || action == "deny")
            store.remove("event-$id")
            check(uptime()-start <= 5000)
            when {
                action == "allow" && match.reason == "candidate" -> "allow"
                res.optString("reason") == "forbidden" -> "forbidden"
                match.reason == "candidate" -> "denied"
                else -> match.reason
            }
        } else if (match.reason == "candidate") "allow" else match.reason
        if (result == "allow") {
            val now = checkNotNull(lease).now(epoch(),uptime(),connected)
            check(match.person != null && now >= match.person.start && now < match.person.end)
        }
        nextFrame = uptime()+2600
        show(result)
    }

    fun frame(faces: List<Face>, rgb: RgbFrame, timestampMs: Long) {
        val roster = gallery ?: return
        try {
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

    override fun close() = invalidate("closed")
}
