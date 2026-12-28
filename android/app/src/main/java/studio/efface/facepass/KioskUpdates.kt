package studio.efface.facepass

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/** OTA runs outside the serial camera / transaction queue. A late reply cannot outlive pairing. */
internal class KioskUpdates(context: Context, private val store:DeviceStore) {
    private val io=Executors.newSingleThreadExecutor()
    private val main=Handler(Looper.getMainLooper())
    private val installer=KioskInstaller(context)
    val launcher=KioskLauncher(context)
    private fun unattended() = Build.VERSION.SDK_INT>=31 && launcher.dedicated && installer.permitted && !confirmByStaff
    private val checking=AtomicBoolean()
    @Volatile private var channel:DeviceApi?=null
    @Volatile private var status="idle"
    @Volatile private var lastApp=0L
    @Volatile private var applied=0L
    @Volatile private var active=true
    private var ready:AndroidEdition?=null
    private var retryAt=0L
    private var transfer=false
    private var installing=false
    private var confirmByStaff=false
    var displayed=WelcomeEdition()
        private set
    private var proposed=WelcomeEdition()
    var refresh:()->Unit={}
    var idle:()->Boolean={false}
    var block:(Boolean)->Unit={}

    fun attach(api: DeviceApi) {
        if (channel===api) return
        val cached = runCatching {
            store.read("ota")?.let { WelcomeEdition.read(JSONObject(String(it,Charsets.UTF_8))) }
        }.getOrNull() ?: WelcomeEdition()
        applied=cached.revision
        channel=api
        main.post {
            if (channel===api && active) {
                displayed=cached
                proposed=cached
            }
        }
    }

    fun detach() {
        channel=null
        lastApp=0L
        applied=0L
        status="idle"
        main.post {
            ready=null
            retryAt=0
            confirmByStaff=false
            displayed=WelcomeEdition()
            proposed=displayed
        }
    }

    // Called only on the welcome screen, without an active visit or settings dialog.
    fun enter(): WelcomeEdition {
        if (proposed.revision>applied && proposed.revision>=displayed.revision) {
            val next=proposed
            val api=channel ?: return displayed
            displayed=next
            io.execute {
                if (api===channel && active) runCatching {
                    store.write("ota",next.encode().toString().toByteArray())
                    if (api===channel) applied=next.revision
                }
            }
        }
        return displayed
    }

    private fun fetch(api:DeviceApi): JSONObject {
        val response=api.post("ota",JSONObject()
            .put("version",BuildConfig.VERSION_NAME).put("build",BuildConfig.VERSION_CODE)
            .put("display",applied).put("app",lastApp).put("status",status))
        require(response.getString("action")=="ota" && response.getString("platform")=="android")
        return response
    }

    // The pilot can still receive the organization's welcome screen but
    // must never install a package from the production app channel.
    private fun app(reply:JSONObject) = if (BuildConfig.RGB_PILOT) null else reply.optJSONObject("app")?.let {
        AndroidEdition.read(it,epoch(),BuildConfig.VERSION_CODE,lastApp)
    }

    fun sync(api:DeviceApi, signedSync:JSONObject) {
        if (!active || channel!==api) return
        if (status=="idle" && hasCurrentReceipt(signedSync,BuildConfig.VERSION_CODE,applied)) return
        if (!checking.compareAndSet(false,true)) return
        io.execute {
            try {
                val reply=fetch(api)
                val next=reply.optJSONObject("display")?.let(WelcomeEdition::read)
                val update=app(reply)
                main.post {
                    if (!active || channel!==api) return@post
                    if (next!=null && next.revision>applied) {
                        proposed=next
                        refresh()
                    } else if (next==null) proposed=displayed
                    if (update==null || update.revision>lastApp) {
                        status="idle"
                        retryAt=0
                        confirmByStaff=false
                    }
                    ready=update
                    if (update!=null) {
                        lastApp=update.revision
                        if (!unattended()) status="approval"
                        else attempt()
                    }
                }
            } catch (_: Exception) {
                // A missing endpoint, disconnected device or bad package must not invalidate check-in.
            } finally { checking.set(false) }
        }
    }

    val summary:String? get() = ready?.let {
        "앱 업데이트  "+it.version+"  ·  "+when(status) {
            "downloading"->"받는 중"
            "installing"->"설치 중"
            "failed"->"다시 시도"
            "approval"->"설치 승인"
            else->"설치"
        }
    }

    fun authorize(owner:Activity, valid:()->Boolean, finish:(String)->Unit) {
        if (!valid() || ready==null) { finish("기기 동기화 후 다시 확인해 주세요."); return }
        if (!installer.permitted) {
            runCatching {
                owner.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+owner.packageName)))
            }.onFailure { finish("기기 설정에서 앱 설치 권한을 확인해 주세요.") }
            return
        }
        attempt(owner,valid,finish)
    }

    fun attempt(owner:Activity?=null, valid:()->Boolean=idle, finish:(String)->Unit={}) {
        val update=ready
        val api=channel
        if (api==null || update==null) { finish("기기 동기화 후 다시 확인해 주세요."); return }
        val manual=owner!=null
        if (!active || installing || transfer || !valid()) { finish("진행 중인 업데이트가 있습니다."); return }
        if (!manual && (!unattended() || SystemClock.elapsedRealtime()<retryAt)) return
        transfer=true
        status="downloading"
        io.execute {
            var session:Int?=null
            val allowed=runCatching {
                val fresh=checkNotNull(app(fetch(api)))
                check(update.same(fresh) && api===channel && active)
                session=installer.stage(fresh)
                // A stop, a different digest or a new publication cancels the staged session.
                val grant=app(fetch(api))
                update.same(grant) && api===channel && active
            }.getOrDefault(false)
            main.post {
                transfer=false
                val id=session
                if (!allowed || id==null || !active || channel!==api || !update.same(ready) || !valid() ||
                    (!manual && !unattended())) {
                    id?.let(installer::discard)
                    if (update.same(ready)) {
                        status=if(allowed) "waiting" else "failed"
                        retryAt=SystemClock.elapsedRealtime()+if(allowed) 0 else 5*60000L
                    }
                    if (manual && valid()) finish("설치 파일과 네트워크를 확인한 뒤 다시 시도하세요.")
                    return@post
                }
                installing=true
                status="installing"
                if (!manual) block(true)
                val key="studio.efface.facepass.install."+uuid()
                fun complete(result:Int, consent:Intent?) {
                    installing=false
                    if (!manual && active) block(false)
                    if (!active || api!==channel) return
                    when(result) {
                        PackageInstaller.STATUS_SUCCESS -> { status="installing"; finish("설치가 완료되었습니다.") }
                        PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                            confirmByStaff=true
                            status="approval"
                            if (owner!=null && consent!=null && valid()) {
                                runCatching { owner.startActivity(consent) }.onFailure {
                                    installer.discard(id)
                                    finish("설치 승인 화면을 열 수 없습니다.")
                                }
                            } else {
                                installer.discard(id)
                                if (manual && valid()) finish("설치 승인 화면을 열 수 없습니다.")
                            }
                        }
                        else -> {
                            retryAt=SystemClock.elapsedRealtime()+5*60000L
                            status="failed"
                            finish("설치하지 못했습니다. 앱 버전과 기기 설정을 확인해 주세요.")
                        }
                    }
                }
                runCatching { installer.commit(id,key,::complete) }.onFailure {
                    complete(PackageInstaller.STATUS_FAILURE,null)
                }
                main.postDelayed({
                    if (InstallResult.callbacks.remove(key)!=null) {
                        installer.discard(id)
                        complete(PackageInstaller.STATUS_FAILURE,null)
                    }
                },60000L)
            }
        }
    }

    fun close() {
        active=false
        channel=null
        io.shutdownNow()
    }
}
