package studio.efface.facepass

import org.json.JSONObject
import java.net.URI
import java.util.Locale
import javax.net.ssl.HttpsURLConnection

/** Only the official devices host receives kiosk credentials, never a pasted invitation. */
internal object KioskAccount {
    const val origin = "https://devices.mvpass.kr"
    private val account = Regex("[a-z0-9가-힣](?:[a-z0-9가-힣-]{0,61}[a-z0-9가-힣])?[.][a-z0-9][a-z0-9_-]{1,31}")
    private val fields = setOf("url", "org_id", "device_id", "server_key", "code")

    fun validLogin(value: String) = account.matches(value.lowercase(Locale.ROOT))

    fun invitation(json: String): JSONObject {
        val data = JSONObject(json)
        require(data.keys().asSequence().toSet() == fields && data.get("url") == origin)
        require((data.get("code") as String).matches(Regex("[A-Za-z0-9_-]{43}")))
        return data
    }

    fun login(id: String, password: String): JSONObject {
        require(validLogin(id) && password.length in 8..256)
        val connection = URI("$origin/v1/device/kiosk-login").toURL().openConnection() as HttpsURLConnection
        val raw = JSONObject().put("login",id.lowercase(Locale.ROOT))
            .put("password",password).put("platform","android").toString().toByteArray()
        try {
            connection.apply {
                requestMethod = "POST"
                instanceFollowRedirects = false
                useCaches = false
                connectTimeout = 4000
                readTimeout = 6000
                setRequestProperty("Content-Type","application/json")
                doOutput = true
                setFixedLengthStreamingMode(raw.size)
            }
            connection.outputStream.use { it.write(raw) }
            when (connection.responseCode) {
                200 -> return invitation(connection.inputStream.use {
                    it.readDeviceResponse(connection.contentLengthLong,8192)
                })
                401,422 -> throw Retry("account_invalid")
                403 -> throw Retry("account_disabled")
                409 -> throw Retry("account_in_use")
                412 -> throw Retry("account_platform")
                429 -> throw Retry("account_wait")
                else -> throw Retry("account_network")
            }
        } finally {
            raw.fill(0)
            connection.disconnect()
        }
    }
}
