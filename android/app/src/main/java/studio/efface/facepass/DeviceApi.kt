package studio.efface.facepass

import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.math.BigInteger
import java.net.URI
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.Signature
import java.security.KeyStore
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.util.Base64
import java.util.UUID
import javax.net.ssl.HttpsURLConnection
import kotlin.math.abs

fun epoch() = System.currentTimeMillis() / 1000
fun uuid() = UUID.randomUUID().toString()

data class KioskBrand(val revision: Int=0, val logo: String?=null, val accent: String?=null)

class DeviceApi(config: JSONObject, private val store: DeviceStore) {
    private val base = URI(config.getString("url"))
    private val device = UUID.fromString(config.getString("device_id")).toString()
    private val org = UUID.fromString(config.getString("org_id")).toString()
    // Optional private CA, scoped to this device endpoint. Keep HTTPS hostname checks.
    private val sockets = if (config.has("tls_ca")) {
        val raw = Base64.getDecoder().decode(config.getString("tls_ca"))
        require(raw.size in 1..16384)
        val root = CertificateFactory.getInstance("X.509")
            .generateCertificate(raw.inputStream()) as X509Certificate
        require(root.basicConstraints >= 0)
        root.checkValidity()
        val certs = KeyStore.getInstance(KeyStore.getDefaultType()).apply {
            load(null,null)
            setCertificateEntry("facepass",root)
        }
        val trust = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
        trust.init(certs)
        SSLContext.getInstance("TLS").apply { init(null,trust.trustManagers,null) }.socketFactory
    } else null

    private val pinnedKey = run {
        val raw = Base64.getDecoder().decode(config.getString("server_key"))
        require(raw.size == 65 && raw[0] == 4.toByte())
        val point = ECPoint(BigInteger(1,raw.copyOfRange(1,33)),BigInteger(1,raw.copyOfRange(33,65)))
        val params = AlgorithmParameters.getInstance("EC").apply { init(ECGenParameterSpec("secp256r1")) }
        KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(point,params.getParameterSpec(ECParameterSpec::class.java)))
    }

    init {
        require(base.scheme == "https" && base.host != null && base.userInfo == null &&
            base.query == null && base.fragment == null && base.path in listOf("","/"))
    }

    var branding = KioskBrand()
        private set

    fun post(operation: String, body: JSONObject): JSONObject {
        val path = "/v1/device/$operation"
        val raw = body.toString().toByteArray()
        val nonce = uuid()
        val timestamp = epoch()
        val text = listOf("FP1","POST",path,org,device,timestamp,nonce,raw.sha256()).joinToString("\n")
        val conn = base.resolve(path).toURL().openConnection() as HttpsURLConnection
        val response = try {
            conn.apply {
                sockets?.let { sslSocketFactory = it }
                requestMethod = "POST"
                instanceFollowRedirects = false
                useCaches = false
                connectTimeout = 4000
                readTimeout = if (operation == "model") 30000 else 6000
                setRequestProperty("Content-Type","application/json")
                setRequestProperty("X-Org",org)
                setRequestProperty("X-Device",device)
                setRequestProperty("X-Time",timestamp.toString())
                setRequestProperty("X-Nonce",nonce)
                setRequestProperty("X-Signature",store.sign(text.toByteArray()))
                doOutput = true
                setFixedLengthStreamingMode(raw.size)
            }
            conn.outputStream.use { it.write(raw) }
            check(conn.responseCode == 200)
            val limit = if (operation in listOf("model","sync")) 48 * 1024 * 1024 else 128 * 1024
            val out = ByteArrayOutputStream()
            conn.inputStream.use { input ->
                val buffer = ByteArray(8192)
                while (true) {
                    val n = input.read(buffer)
                    if (n == -1) break
                    require(out.size() + n <= limit)
                    out.write(buffer,0,n)
                }
            }
            JSONObject(out.toString("UTF-8"))
        } finally { conn.disconnect() }
        val payload = Base64.getDecoder().decode(response.getString("payload"))
        val verifier = Signature.getInstance("SHA256withECDSA")
        verifier.initVerify(pinnedKey)
        verifier.update(payload)
        check(verifier.verify(Base64.getDecoder().decode(response.getString("signature"))))
        val result = JSONObject(String(payload,Charsets.UTF_8))
        check(result.getString("nonce") == nonce && result.getString("device_id") == device &&
            result.getString("org_id") == org && result.getString("operation") == operation &&
            abs(epoch()-result.getLong("issued_at")) <= 30)
        if (operation == "sync") {
            val current=result.optInt("brand_revision",0)
            if (current == 0) branding = KioskBrand()
            else if (current != branding.revision) {
                // Cosmetic changes cannot invalidate the signed roster response.
                runCatching {
                    val update=post("branding",JSONObject().put("revision",branding.revision))
                    if (update.getString("action")=="branding") {
                        branding = KioskBrand(
                            update.getInt("revision"),
                            if (update.isNull("logo")) null else update.getString("logo"),
                            if (update.isNull("accent")) null else update.getString("accent"))
                    }
                }
            }
        }
        return result
    }
}
