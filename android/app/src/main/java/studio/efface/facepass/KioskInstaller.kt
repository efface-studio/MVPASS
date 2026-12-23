package studio.efface.facepass

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.os.Build
import java.io.File
import javax.net.ssl.HttpsURLConnection

/** Only the platform's explicit PendingIntent to this non-exported receiver is accepted. */
class InstallResult: BroadcastReceiver() {
    companion object {
        internal val callbacks = mutableMapOf<String,(Int,Intent?)->Unit>()
    }

    @Suppress("DEPRECATION")
    override fun onReceive(context: Context, intent: Intent) {
        val callback = callbacks.remove(intent.action) ?: return
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS,PackageInstaller.STATUS_FAILURE)
        val confirm = if (status == PackageInstaller.STATUS_PENDING_USER_ACTION)
            intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT) else null
        callback(status,confirm)
    }
}

internal class KioskInstaller(private val context: Context) {
    private val manager = context.packageManager
    private val installer = manager.packageInstaller
    private val applicationId = context.packageName
    val permitted get() = manager.canRequestPackageInstalls()

    private fun PackageInfo.certificate(): String =
        checkNotNull(signingInfo).apkContentsSigners.single().toByteArray().sha256()

    @Suppress("DEPRECATION")
    fun stage(update: AndroidEdition): Int {
        check(permitted && !BuildConfig.DEBUG && update.until>epoch())
        val flags=PackageManager.GET_SIGNING_CERTIFICATES
        val installed=manager.getPackageInfo(applicationId,flags)
        check(update.build>installed.longVersionCode && update.certificate==installed.certificate())
        val tmp = File.createTempFile("mvpass-",".apk",context.cacheDir)
        try {
            val source = update.uri.toURL().openConnection() as HttpsURLConnection
            try {
                source.instanceFollowRedirects=false
                source.useCaches=false
                source.connectTimeout=10000
                source.readTimeout=20000
                source.setRequestProperty("Accept-Encoding","identity")
                require(source.responseCode==200 &&
                    (source.contentLengthLong == -1L || source.contentLengthLong == update.size))
                source.inputStream.use { input -> tmp.outputStream().use { update.transfer(input,it) } }
            } finally { source.disconnect() }
            val info = checkNotNull(manager.getPackageArchiveInfo(tmp.path,flags))
            check(info.packageName==applicationId && info.versionName==update.version &&
                info.longVersionCode==update.build.toLong() && info.certificate()==update.certificate)
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
            params.setAppPackageName(applicationId)
            params.setSize(update.size)
            if (Build.VERSION.SDK_INT>=31) {
                params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            }
            val id = installer.createSession(params)
            try {
                installer.openSession(id).use { session ->
                    session.openWrite("base.apk",0,update.size).use { out ->
                        tmp.inputStream().use { update.transfer(it,out) }
                        session.fsync(out)
                    }
                }
                return id
            } catch (e: Exception) {
                discard(id)
                throw e
            }
        } finally { tmp.delete() }
    }

    fun discard(id:Int) { runCatching { installer.abandonSession(id) } }

    // PackageInstaller needs a mutable callback so the system can attach status and consent intent.
    fun commit(id:Int, key:String, result:(Int,Intent?)->Unit) {
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT>=31) PendingIntent.FLAG_MUTABLE else 0
        val intent = Intent(context,InstallResult::class.java).setAction(key)
        val pending = PendingIntent.getBroadcast(context,id,intent,flags)
        InstallResult.callbacks[key]=result
        try {
            installer.openSession(id).use { it.commit(pending.intentSender) }
        } catch (e:Exception) {
            InstallResult.callbacks.remove(key)
            discard(id)
            throw e
        }
    }
}
