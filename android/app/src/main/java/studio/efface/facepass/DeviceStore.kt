package studio.efface.facepass

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

private const val SIGN = "facepass.device"
private const val STORE = "facepass.records"
private const val PROVIDER = "AndroidKeyStore"

class DeviceStore(context: Context) {
    private val folder = File(context.noBackupFilesDir,"facepass").apply { mkdirs() }
    private val keys = KeyStore.getInstance(PROVIDER).apply { load(null) }

    fun provision(): String {
        if (!keys.containsAlias(SIGN)) {
            KeyPairGenerator.getInstance("EC",PROVIDER).apply {
                initialize(KeyGenParameterSpec.Builder(SIGN, KeyProperties.PURPOSE_SIGN)
                    .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_SHA256).build())
            }.generateKeyPair()
        }
        val privateKey = keys.getKey(SIGN,null) as PrivateKey
        val info = KeyFactory.getInstance("EC",PROVIDER).getKeySpec(privateKey,KeyInfo::class.java)
        @Suppress("DEPRECATION")
        if (!info.isInsideSecureHardware) throw Retry("hardware_key")
        if (!keys.containsAlias(STORE)) {
            KeyGenerator.getInstance("AES",PROVIDER).apply {
                init(KeyGenParameterSpec.Builder(STORE,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256).build())
            }.generateKey()
        }
        val public = keys.getCertificate(SIGN).publicKey as ECPublicKey
        fun scalar(bytes: ByteArray) = (ByteArray(32)+bytes).takeLast(32).toByteArray()
        val point = public.w
        return Base64.getEncoder().encodeToString(byteArrayOf(4)+scalar(point.affineX.toByteArray())+scalar(point.affineY.toByteArray()))
    }

    fun sign(bytes: ByteArray): String {
        val signer = Signature.getInstance("SHA256withECDSA")
        signer.initSign(keys.getKey(SIGN,null) as PrivateKey)
        signer.update(bytes)
        return Base64.getEncoder().encodeToString(signer.sign())
    }

    private fun file(name: String): AtomicFile {
        require(name.matches(Regex("[a-z0-9-]{1,90}")))
        return AtomicFile(File(folder,name))
    }

    fun write(name: String, bytes: ByteArray) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, keys.getKey(STORE,null) as SecretKey)
        cipher.updateAAD(name.toByteArray())
        val target = file(name)
        val out = target.startWrite()
        try {
            out.write(cipher.iv)
            out.write(cipher.doFinal(bytes))
            target.finishWrite(out)
        } catch (e: Exception) {
            target.failWrite(out)
            throw e
        }
    }

    fun read(name: String): ByteArray? {
        val target = file(name)
        if (!target.baseFile.exists()) return null
        val data = target.readFully()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, keys.getKey(STORE,null) as SecretKey,GCMParameterSpec(128,data,0,12))
        cipher.updateAAD(name.toByteArray())
        return cipher.doFinal(data,12,data.size-12)
    }

    fun remove(name: String) = file(name).delete()
    fun pending() = checkNotNull(folder.list()).filter { it.startsWith("event-") && !it.contains('.') }.sorted()
    fun destroy() {
        keys.deleteEntry(STORE)
        keys.deleteEntry(SIGN)
        folder.listFiles()?.forEach { it.delete() }
    }
}
