package studio.efface.facepass

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayOutputStream

class UpdateTest {
    @Test fun signedSyncOnlySkipsWhenBuildAndDisplayMatch() {
        val receipt = JSONObject().put("build",7).put("display",0)
        val message = JSONObject().put("ota_current",receipt)
        assertTrue(hasCurrentReceipt(message,7,0))
        assertFalse(hasCurrentReceipt(JSONObject(),7,0))
        assertFalse(hasCurrentReceipt(message,8,0))
        assertFalse(hasCurrentReceipt(message,7,1))
        receipt.put("display","0")
        assertFalse(hasCurrentReceipt(message,7,0))
        receipt.put("display",LAST_REVISION)
        assertTrue(hasCurrentReceipt(message,7,LAST_REVISION))
    }

    @Test fun greetingUsesDefaultWhenBlankAndPreservesLiteralInstitutionNames() {
        val obj=WelcomeEdition(8,"ja",true,"light",mapOf("ko" to "", "ja" to "{기관명}へ\nようこそ！","en" to "","zh" to "")).encode()
        val result=WelcomeEdition.read(obj)
        assertEquals("청소년센터へ\nようこそ！",result.title("ja","", "청소년센터"))
        assertEquals("A$1에 오신 걸 환영합니다.",result.title("ko","{기관명}에 오신 걸 환영합니다.","A$1"))
        for (text in listOf("이름 없음","{기관명}{기관명}","<b>{기관명}</b>","{기관명}\n1\n2")) {
            assertTrue(runCatching { WelcomeEdition.read(obj.put("ko",text)) }.isFailure)
        }
    }

    private val bytes="test fixture".toByteArray()
    private val address="https://example.mvpass.kr/v1/install/updates/"+"A".repeat(43)+
        "/9/MVPASS.apk?until=1600&proof="+"B".repeat(43)
    private fun packageInfo()=JSONObject().put("name","MVPASS.apk").put("platform","android")
        .put("revision",9).put("version","1.0.0").put("build",12).put("size",bytes.size)
        .put("sha256",bytes.sha256()).put("certificate","1".repeat(64)).put("until",1600).put("url",address)

    @Test fun checksOriginLifetimeRevisionAndBuild() {
        assertEquals(12,AndroidEdition.read(packageInfo(),1000,11,9).build)
        for (value in listOf(address.replace("https:","http:"),address.replace(".kr/",".kr.example/"),
            address.replace("/9/","/8/"),address+"#extra",address.replace("https://","https://a@"))) {
            assertTrue(runCatching { AndroidEdition.read(packageInfo().put("url",value),1000,11,0) }.isFailure)
        }
        assertTrue(runCatching { AndroidEdition.read(packageInfo(),1600,11,0) }.isFailure)
        assertTrue(runCatching { AndroidEdition.read(packageInfo(),1000,12,0) }.isFailure)
        assertTrue(runCatching { AndroidEdition.read(packageInfo(),1000,10,10) }.isFailure)
    }

    @Test fun exactPackageBytesAreRequired() {
        val update=AndroidEdition.read(packageInfo(),1000,11,0)
        val out=ByteArrayOutputStream()
        update.transfer(bytes.inputStream(),out)
        assertArrayEquals(bytes,out.toByteArray())
        for (data in listOf(bytes.copyOf(5),ByteArray(bytes.size),bytes+1.toByte())) {
            assertTrue(runCatching { update.transfer(data.inputStream(),ByteArrayOutputStream()) }.isFailure)
        }
    }
}
