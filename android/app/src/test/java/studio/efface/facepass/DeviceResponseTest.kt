package studio.efface.facepass

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class DeviceResponseTest {
    @Test fun boundsBothDeclaredAndChunkedBodies() {
        val contents = "회원".repeat(3000)
        val bytes = contents.toByteArray()
        val limit = bytes.size
        assertEquals(contents, bytes.inputStream().readDeviceResponse(limit.toLong(), limit))
        assertEquals(contents, bytes.inputStream().readDeviceResponse(-1, limit))
        for (length in listOf(-1L, 3L, Long.MAX_VALUE)) {
            val input = bytes.inputStream()
            assertThrows(IllegalArgumentException::class.java) {
                input.readDeviceResponse(length, limit - 1)
            }
            if (length == Long.MAX_VALUE) assertEquals(limit, input.available())
        }
    }

    @Test fun inviteOnlyStoresConnectionFields() {
        val json = JSONObject().put("device_id", "device").put("code", "transient")
            .put("tls_ca", "privateCA").put("extra", "ignored")
        val filtered = connectionFields(json)
        assertEquals(setOf("device_id", "tls_ca"), filtered.keys().asSequence().toSet())
        assertThrows(ClassCastException::class.java) { connectionFields(json.put("url", 1)) }
    }

    @Test fun digestUsesLowercasePaddedBytes() {
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            "abc".toByteArray().sha256())
    }
}
