package studio.efface.facepass

import org.json.JSONObject
import java.net.URI
import java.security.MessageDigest
import java.io.InputStream
import java.io.OutputStream

internal const val LAST_REVISION = 9007199254740991L

// The server only adds this to signed sync replies for recent, settled receipts.
internal fun hasCurrentReceipt(sync: JSONObject, build: Int, display: Long): Boolean {
    val receipt = sync.optJSONObject("ota_current") ?: return false
    val revision = receipt.opt("display")
    return build > 0 && display in 0..LAST_REVISION && receipt.opt("build") == build &&
        ((revision is Int && revision.toLong() == display) || (revision is Long && revision == display))
}

internal data class WelcomeEdition(
    val revision: Long = 0,
    val language: String = "ko",
    val large: Boolean = false,
    val background: String = "lobby",
    val messages: Map<String,String> = emptyMap()
) {
    fun title(code: String, fallback: String, name: String) =
        (messages[code]?.ifBlank { fallback } ?: fallback).replace("{기관명}",name)

    fun encode(): JSONObject = JSONObject(messages).put("revision",revision).put("language",language)
        .put("large",large).put("background",background)

    companion object {
        private val languages = listOf("ko","en","zh","ja")
        fun read(data: JSONObject): WelcomeEdition {
            val revision = data.getLong("revision")
            val language = data.getString("language")
            val background = data.getString("background")
            require(revision in 1..LAST_REVISION && language in languages && background in setOf("lobby","light","white"))
            val messages = languages.associateWith { code ->
                val text = data.getString(code).trim()
                require(text.isEmpty() || (text.codePointCount(0,text.length) <= 80 && text.count { it=='\n' } <= 1 &&
                    text.split("{기관명}").size == 2 &&
                    text.replace("{기관명}","").none { it in "<>{}" || it != '\n' && it.isISOControl() }))
                text
            }
            return WelcomeEdition(revision, language, data.getBoolean("large"), background, messages)
        }
    }
}

internal data class AndroidEdition(
    val revision: Long, val version: String, val build: Int, val digest: String,
    val certificate: String, val size: Long, val uri: URI, val until: Long
) {
    fun same(other: AndroidEdition?) = other!=null && revision==other.revision && build==other.build &&
        version==other.version && digest==other.digest && certificate==other.certificate && size==other.size

    // The signed device reply binds the exact bytes. Do not trust a filename or response length alone.
    fun transfer(input: InputStream, output: OutputStream) {
        val computed = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(64*1024)
        var received = 0L
        while (true) {
            val n = input.read(buffer)
            if (n<0) break
            received+=n
            check(received<=size && !Thread.currentThread().isInterrupted)
            computed.update(buffer,0,n)
            output.write(buffer,0,n)
        }
        check(received == size && computed.digest().toHexString() == digest)
    }

    companion object {
        private val sha = Regex("[0-9a-f]{64}")
        private val host = Regex("[a-z0-9-]{1,63}\\.mvpass\\.kr")
        private val semver = Regex("[0-9]{1,6}\\.[0-9]{1,6}\\.[0-9]{1,6}")
        fun read(data: JSONObject, now: Long, installed: Int, last: Long): AndroidEdition {
            val revision=data.getLong("revision")
            val build=data.getLong("build")
            val version=data.getString("version")
            val bytes=data.getLong("size")
            val crypto=data.getString("sha256")
            val certificate=data.getString("certificate")
            val uri=URI(data.getString("url"))
            val deadline=data.getLong("until")
            require(data.getString("platform")=="android" && data.getString("name")=="MVPASS.apk")
            require(revision in 1..LAST_REVISION && revision >= last && build>installed && build<=Int.MAX_VALUE)
            require(semver.matches(version) && sha.matches(crypto) && sha.matches(certificate))
            require(bytes in 1..536870912L && deadline>now && deadline<=now+660)
            require(uri.scheme=="https" && host.matches(uri.host.orEmpty()) && uri.rawUserInfo==null &&
                uri.port == -1 && uri.fragment==null &&
                Regex("/v1/install/updates/[0-9A-Za-z_-]{43}/$revision/MVPASS\\.apk").matches(uri.rawPath) &&
                Regex("until=$deadline&proof=[0-9A-Za-z_-]{43}").matches(uri.rawQuery.orEmpty()))
            return AndroidEdition(revision,version,build.toInt(),crypto,certificate,bytes,uri,deadline)
        }
    }
}
