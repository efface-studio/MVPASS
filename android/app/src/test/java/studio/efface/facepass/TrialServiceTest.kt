package studio.efface.facepass

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException
import java.util.Base64

class TrialServiceTest {
    private val camera = "rgb_challenge_v1"
    private val profile = "sface-2021dec-int8-v1"
    private val permit = TrialPermit(uuid(),2200L,"organization")
    private val roles = listOf("kiosk","member","people","face","kiosk_login")
    private val member = "a".repeat(64)
    private val token = "b".repeat(64)
    private val operator = Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(32) { it.toByte() })
    private val ref = uuid()
    private var wall = 1000L
    private var elapsed = 100L
    private var connected = true
    private val sent = mutableListOf<String>()
    private fun sync() = JSONObject().put("purpose","attendance").put("action","pending")
        .put("features",JSONArray(roles)).put("issued_at",wall)
        .put("services",JSONObject().put("face",false).put("face_status","trial").put("login",true)
            .put("face_trial",JSONObject().put("id",permit.id).put("expires",permit.expires)
                .put("sharing",permit.sharing).put("camera",camera)))

    @Test fun normalBuildCannotOfferPilotAndPilotNeedsFullSignedContract() {
        if (!BuildConfig.RGB_PILOT) {
            assertNull(TrialPermit.report(true))
            assertNull(TrialPermit.report(false))
            assertNull(TrialPermit.read(sync(),camera,wall))
            return
        }
        assertEquals("0.6.5",BuildConfig.VERSION_NAME)
        assertEquals(camera,TrialPermit.report(true))
        assertEquals("unavailable",TrialPermit.report(false))
        assertEquals(permit,TrialPermit.read(sync(),camera,wall))
        for (reported in listOf(null,"unavailable","depth")) assertNull(TrialPermit.read(sync(),reported,wall))
        fun rejected(change: JSONObject.() -> Unit) =
            assertNull(TrialPermit.read(sync().apply(change),camera,wall))
        for (key in roles) rejected { put("features",JSONArray(roles-key)) }
        rejected { put("action","ready") }
        rejected { put("purpose","access") }
        rejected { put("purpose","reservation") }
        rejected { put("lease_until",1200) }
        rejected { put("issued_at",wall-31) }
        rejected { getJSONObject("services").put("face",true) }
        rejected { getJSONObject("services").put("login",false) }
        rejected { getJSONObject("services").put("face_status","ready") }
        rejected { getJSONObject("services").remove("face_trial") }
        for ((key,value) in mapOf("camera" to "depth","expires" to wall,"sharing" to "all","id" to "1-1-1-1-1"))
            rejected { getJSONObject("services").getJSONObject("face_trial").put(key,value) }
    }

    private fun sample(i:Int) = Vector.from(FloatArray(DIM) { if (it == i) 1f else 0f })
    @Test fun retakeRefreshesTheRosterOnlyDuringTheConsentedEnrollment() {
        val client = service(TrialMode.ENROLL) { op,_ ->
            assertEquals("trial-gallery",op)
            gallery()
        }
        client.login("member",uuid())
        assertThrows(IllegalStateException::class.java) { client.retake() }
        client.prepare(true,true)
        assertEquals(5,client.retake().single().size)
        assertEquals(listOf("member-login","trial-gallery","trial-gallery"),sent)
        connected = false
        assertThrows(Retry::class.java) { client.retake() }
        connected = true
        elapsed += 301000
        assertThrows(Retry::class.java) { client.retake() }
        assertEquals(3,sent.size)
        client.close()
        val attendance = service(TrialMode.ATTEND) { _,_ -> gallery() }
        attendance.prepare()
        assertThrows(IllegalStateException::class.java) { attendance.retake() }
        attendance.close()
    }

    private fun gallery() = JSONObject().put("action","eligible").put("checked",wall).put("issued_at",wall)
        .put("profile",profile).put("expires",permit.expires)
        .put("tickets",JSONObject().put(ref,token))
        .put("vectors",JSONObject().put(ref,JSONArray(List(5) { sample(0).encode() })))

    private fun service(
        mode: TrialMode, key: String? = operator,
        reply: (String,JSONObject) -> JSONObject = { operation,_ -> error(operation) }
    ): TrialService {
        val visit = TrialVisit(permit,mode,wall+180)
        return TrialService(visit,if (visit.admin) key else null,{ connected },{ operation,body ->
            sent.add(operation)
            val result = when(operation) {
                "member-login" -> {
                    assertEquals("trial-face",body.getString("intent"))
                    JSONObject().put("action","verified").put("grant",member).put("seconds",300)
                        .put("name","회원").put("issued_at",wall).put("expires_at",wall+300)
                }
                "member-end" -> {
                    assertEquals(member,body.getString("grant"))
                    JSONObject().put("action","cleared")
                }
                else -> {
                    assertEquals(permit.id,body.getString("trial"))
                    if (operation == "trial-gallery") assertEquals(profile,body.getString("profile"))
                    reply(operation,body)
                }
            }
            result.put("purpose","attendance")
        },{ elapsed },{ wall })
    }

    @Test fun enrollmentNeedsTwoConsentsAndChecksFreshGalleryBeforeSaving() {
        val client = service(TrialMode.ENROLL) { action,body ->
            if (action == "trial-gallery") gallery() else {
                assertEquals("trial-enroll",action)
                assertEquals(member,body.getString("member"))
                assertEquals(operator,body.getString("grant"))
                assertEquals(2,body.getInt("version"))
                assertEquals(profile,body.getString("profile"))
                assertEquals(permit.sharing,body.getString("sharing"))
                assertTrue(body.getBoolean("personal") && body.getBoolean("biometric"))
                assertEquals(5,body.getJSONArray("vectors").length())
                assertEquals(sample(1).encode(),body.getJSONArray("vectors").getString(4))
                JSONObject().put("action","registered").put("ref",body.getString("ref"))
            }
        }
        assertThrows(Retry::class.java) { client.prepare(true,true) }
        assertEquals("회원",client.login("member",uuid()))
        for (personal in listOf(false,true)) for (biometric in listOf(false,true)) {
            if (!personal || !biometric)
                assertThrows(IllegalStateException::class.java) { client.prepare(personal,biometric) }
        }
        assertEquals(listOf("member-login"),sent)
        assertEquals(5,client.prepare(true,true).single().size)
        assertEquals("얼굴 등록 완료",client.enroll(List(5) { sample(1) }).message)
        assertThrows(IllegalStateException::class.java) { client.retake() }
        assertThrows(IllegalStateException::class.java) { client.enroll(List(5) { sample(1) }) }
        client.close()
        assertEquals(listOf("member-login","trial-gallery","trial-gallery","trial-enroll"),sent)
    }

    @Test fun noApprovalNoGrantAndNoImplicitAttendance() {
        for (grant in listOf(null,"",uuid(),operator+"_",operator.dropLast(1)+"=")) {
            val inactive = service(TrialMode.ENROLL,grant)
            assertThrows(Retry::class.java) { inactive.login("member",uuid()) }
        }
        val attendance = service(TrialMode.ATTEND)
        assertThrows(IllegalStateException::class.java) { attendance.login("member",uuid()) }
        assertThrows(IllegalStateException::class.java) { attendance.withdraw() }
        assertTrue(sent.isEmpty())
        val client = service(TrialMode.ENROLL)
        client.login("member",uuid())
        wall += 180
        assertThrows(Retry::class.java) { client.prepare(true,true) }
        client.close()
        assertEquals(listOf("member-login","member-end"),sent)
    }

    @Test fun withdrawalOnlySendsMemberAndOperatorProof() {
        val client = service(TrialMode.WITHDRAW) { action,body ->
            assertEquals("trial-withdraw",action)
            assertEquals(setOf("trial","grant","member"),body.keys().asSequence().toSet())
            assertEquals(operator,body.getString("grant"))
            assertEquals(member,body.getString("member"))
            JSONObject().put("action","removed").put("ref",ref)
        }
        client.login("member",uuid())
        assertThrows(IllegalStateException::class.java) { client.prepare(true,true) }
        assertEquals("얼굴 등록을 철회했습니다",client.withdraw().message)
        client.close()
        assertEquals(listOf("member-login","trial-withdraw"),sent)
    }

    @Test fun noLocalTemplateDoesNotClaimDeletionOfSharedIdentity() {
        val client = service(TrialMode.WITHDRAW) { _,_ -> JSONObject().put("action","removed").put("ref",JSONObject.NULL) }
        client.login("member",uuid())
        assertEquals("absent",assertThrows(Retry::class.java) { client.withdraw() }.reason)
        client.close()
        assertEquals(listOf("member-login","trial-withdraw"),sent)
    }

    @Test fun changedRosterInconsistentViewsOrInterruptedVisitCannotEnroll() {
        for (failure in listOf("similar","inconsistent","offline","cancelled")) {
            val client = service(TrialMode.ENROLL) { action,_ ->
                assertEquals("trial-gallery",action)
                gallery()
            }
            client.login("member",uuid())
            client.prepare(true,true)
            if (failure == "offline") connected = false
            if (failure == "cancelled") client.visit.cancelled = true
            val views = List(5) { i ->
                sample(if (failure == "similar" || (i == 4 && failure == "inconsistent")) 0 else 1)
            }
            val rejected = assertThrows(Retry::class.java) { client.enroll(views) }
            if (failure == "similar" || failure == "inconsistent") assertEquals(failure,rejected.reason)
            client.close()
            connected = true
        }
        assertFalse(sent.contains("trial-enroll"))
        assertFalse(sent.contains("trial-attend"))
    }

    @Test fun registrationOnAnotherDeviceDuringCaptureCanStillBlockTheSave() {
        var first = true
        val client = service(TrialMode.ENROLL) { operation,_ ->
            assertEquals("trial-gallery",operation)
            val data = gallery()
            if (!first) data.getJSONObject("vectors").put(ref,JSONArray(List(5) { sample(1).encode() }))
            first = false
            data
        }
        client.login("member",uuid())
        client.prepare(true,true)
        val error = assertThrows(Retry::class.java) { client.enroll(List(5) { sample(1) }) }
        assertEquals("similar",error.reason)
        client.close()
        assertEquals(listOf("member-login","trial-gallery","trial-gallery","member-end"),sent)
    }

    @Test fun noStaleOrMismatchedRoster() {
        fun rejected(change: JSONObject.() -> Unit) {
            val client = service(TrialMode.ATTEND) { _,_ -> gallery().apply(change) }
            assertThrows(Exception::class.java) { client.prepare() }
        }
        rejected { put("profile","other") }
        rejected { put("expires",permit.expires+1) }
        rejected { put("checked",wall-31) }
        rejected { put("checked",wall+1) }
        rejected { getJSONObject("tickets").put(ref,"wrong") }
        rejected { getJSONObject("tickets").remove(ref) }
        rejected { getJSONObject("vectors").getJSONArray(ref).remove(0) }
        rejected { getJSONObject("vectors").getJSONArray(ref).put(0,Base64.getEncoder().encodeToString(ByteArray(512))) }
        rejected {
            repeat(32) {
                val id = uuid()
                getJSONObject("vectors").put(id,getJSONObject("vectors").get(ref))
                getJSONObject("tickets").put(id,token)
            }
        }
        assertTrue(sent.all { it == "trial-gallery" })
    }

    @Test fun retriesOnlyLostResponseUsingSameDeviceTicketAndNeverQueuesAttendance() {
        var attempts = 0
        val attendance = service(TrialMode.ATTEND) { operation,body ->
            if (operation == "trial-gallery") gallery() else {
                assertEquals("trial-attend",operation)
                assertEquals(setOf("trial","ref","checked","ticket"),body.keys().asSequence().toSet())
                assertEquals(ref,body.getString("ref"))
                assertEquals(token,body.getString("ticket"))
                assertEquals(1000L,body.getLong("checked"))
                if (++attempts == 1) throw IOException()
                JSONObject().put("action","already_attended").put("name","회원").put("moment",wall)
            }
        }
        attendance.prepare()
        wall += 2
        assertEquals("오늘 이미 출석했습니다",attendance.attend(0).message)
        assertThrows(IllegalStateException::class.java) { attendance.attend(0) }
        assertEquals(listOf("trial-gallery","trial-attend","trial-attend"),sent)
    }

    @Test fun afterExpiryRevocationOrWrongIndexNoReportCanLeaveTheKiosk() {
        for (failure in listOf("uptime","clock","offline","index","cancelled")) {
            connected = true
            val client = service(TrialMode.ATTEND) { operation,_ ->
                assertEquals("trial-gallery",operation)
                gallery()
            }
            client.prepare()
            when (failure) {
                "uptime" -> elapsed += 39000
                "clock" -> wall += 39
                "offline" -> connected = false
                "cancelled" -> client.visit.cancelled = true
            }
            assertThrows(Retry::class.java) { client.attend(if (failure == "index") 1 else 0) }
            client.close()
        }
        assertTrue(sent.all { it == "trial-gallery" })
    }

    @Test fun noRetryAfterTimeoutAndNoSuccessAfterCancellation() {
        val first = service(TrialMode.ATTEND) { operation,_ ->
            if (operation == "trial-gallery") gallery() else {
                elapsed += 39000
                throw IOException()
            }
        }
        first.prepare()
        assertEquals("timeout",assertThrows(Retry::class.java) { first.attend(0) }.reason)
        assertEquals(listOf("trial-gallery","trial-attend"),sent)
        val second = service(TrialMode.ATTEND) { operation,_ ->
            if (operation == "trial-gallery") gallery() else {
                connected = false
                JSONObject().put("action","attended").put("name","회원").put("moment",wall)
            }
        }
        second.prepare()
        assertThrows(Retry::class.java) { second.attend(0) }
    }

    @Test fun onlyFreshSignedAttendanceCanDisplayItsGreeting() {
        val client = service(TrialMode.ATTEND) { operation,_ ->
            if (operation == "trial-gallery") gallery() else
                JSONObject().put("action","attended").put("name","회원").put("affiliation","본관").put("moment",wall)
        }
        client.prepare()
        assertEquals(CheckInResult("출석 완료","회원님 (본관)",wall),client.attend(0))
        assertEquals(listOf("trial-gallery","trial-attend"),sent)
    }

    @Test fun disabledIsNeverRetriedOrConvertedIntoSuccess() {
        val client = service(TrialMode.ATTEND) { operation,_ ->
            if (operation == "trial-gallery") gallery() else JSONObject().put("action","disabled")
        }
        client.prepare()
        assertEquals("disabled",assertThrows(Retry::class.java) { client.attend(0) }.reason)
        assertEquals(listOf("trial-gallery","trial-attend"),sent)
    }

    @Test fun uprightRectanglesMapBackToSensorBeforePreviewMirroring() {
        val box = TrialBox(.125f,.375f,.25f,.75f,"green")
        assertEquals(box,box.unrotate(0))
        assertEquals(TrialBox(.375f,.75f,.75f,.875f,"green"),box.unrotate(90))
        assertEquals(TrialBox(.75f,.25f,.875f,.625f,"green"),box.unrotate(180))
        assertEquals(TrialBox(.25f,.125f,.625f,.25f,"green"),box.unrotate(270))
        assertNull(box.unrotate(45))
        assertNull(box.copy(top=Float.NaN).unrotate(90))
    }
}
