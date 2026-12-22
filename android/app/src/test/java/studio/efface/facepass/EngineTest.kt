package studio.efface.facepass

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import kotlin.math.sqrt

class EngineTest {
    private val fixture = JSONObject(requireNotNull(javaClass.getResource("/synthetic.json")).readText())
    private val p = fixture.getJSONObject("model").profile()
    private fun vector(a: Double = 1.0) = Vector.from(FloatArray(DIM).apply {
        this[0] = a.toFloat()
        this[1] = sqrt(1.0-a*a).toFloat()
    })

    @Test fun sameCasesOnBothPlatforms() {
        val cases = fixture.getJSONArray("cases")
        repeat(cases.length()) { i ->
            val c = cases.getJSONObject(i)
            val gallery = Gallery("site", p, listOf(
                Person("a",10,20,List(3) { vector(c.getDouble("a")) }),
                Person("b",1,30,List(3) { vector(c.getDouble("b")) })
            ))
            assertEquals(c.getString("reason"), gallery.identify(vector(),c.getLong("time")).reason)
        }
        assertEquals("unknown", Gallery("site",p,emptyList()).identify(vector(),1).reason)
    }

    @Test fun noCorruptProfilesOrVectors() {
        for (v in listOf(FloatArray(0), FloatArray(DIM), FloatArray(DIM) { Float.NaN }))
            assertThrows(IllegalArgumentException::class.java) { Vector.from(v) }
        assertThrows(IllegalArgumentException::class.java) { p.copy(padMin = Double.NaN) }
        assertThrows(IllegalArgumentException::class.java) { p.copy(frames = 1) }
        assertThrows(IllegalArgumentException::class.java) { Vector.decode("AAAA") }
        val v = vector(0.6)
        assertEquals(1.0, v.similarity(Vector.decode(v.encode())), 1e-6)
        assertTrue(vector().encode().startsWith("AACAPw"))
        val a = Person("a",1,2,List(3){ v })
        assertThrows(IllegalArgumentException::class.java) { Gallery("x",p,listOf(a,a)) }
    }

    private val face = Face(Point(60.0,60.0),80.0,0.0,p.points)
    private val rgb = RgbFrame(120,120,IntArray(120*120){ if (it%2 == 0) 0xff0000 else 0x00ffff })
    private fun failure(expected: String, action: () -> Unit) {
        assertEquals(expected, assertThrows(Retry::class.java) { action() }.reason)
    }

    @Test fun checksGeometryQualityAndRgbOrder() {
        val aligned = rgb.align(face,p)
        assertArrayEquals(floatArrayOf(1f,-1f,-1f,-1f,1f,1f), aligned.copyOf(6), 0f)
        failure("closer") { rgb.align(face.copy(width = 10.0),p) }
        failure("center") { rgb.align(face.copy(center = Point(1.0,1.0)),p) }
        failure("landmarks") { rgb.align(face.copy(marks = emptyList()),p) }
        failure("light") { RgbFrame(120,120,IntArray(14400)).align(face,p) }
        failure("blur") { RgbFrame(120,120,IntArray(14400){0x777777}).align(face,p) }
    }

    @Test fun neverExtractsBeforeContinuousLiveSequence() {
        var live = 0.2
        var calls = 0
        val capture = Capture(p, object: Models {
            override fun live(frames: List<FloatArray>): Double { assertEquals(3,frames.size); return live }
            override fun extract(rgb: FloatArray): Vector { calls++; return vector() }
            override fun close() = Unit
        })
        fun add(t: Long) = capture.accept(listOf(face),rgb,t)
        assertNull(add(1))
        assertEquals(33,capture.progress)
        failure("multiple") { capture.accept(listOf(face,face),rgb,2) }
        assertEquals(0,capture.progress)
        assertNull(add(101))
        assertNull(add(201))
        assertNull(add(501))
        assertNull(add(601))
        failure("spoof") { add(701) }
        assertEquals(0,calls)
        live = 1.0
        assertNull(add(801))
        assertNull(add(850))
        assertNull(add(901))
        assertEquals(66,capture.progress)
        assertEquals(200L,add(1001)?.spanMs)
        assertEquals(0,capture.progress)
        assertEquals(1,calls)
    }

    @Test fun enrollmentUsesThreeConsistentPoses() {
        val flow = Enrollment(p)
        val shot = Scan(vector(),1.0,0.0,200)
        assertNull(flow.add(shot))
        failure("pose") { flow.add(shot) }
        failure("inconsistent") { flow.add(shot.copy(yaw = -20.0,vector = vector(0.0))) }
        assertEquals(1,flow.count)
        assertFalse(flow.accepts(Double.NaN))
        assertFalse(flow.accepts(Double.NEGATIVE_INFINITY))
        assertFalse(flow.accepts(subjectYaw(-20.0)))
        assertTrue(flow.accepts(subjectYaw(20.0)))
        assertNull(flow.add(shot.copy(yaw = subjectYaw(20.0))))
        failure("pose") { flow.add(shot.copy(yaw = subjectYaw(20.0))) }
        failure("spoof") { flow.add(shot.copy(yaw = 20.0,live = 0.0)) }
        failure("inconsistent") { flow.add(shot.copy(yaw = 20.0,vector = vector(0.0))) }
        assertEquals(2,flow.count)
        assertEquals(3,flow.add(shot.copy(yaw = subjectYaw(-20.0)))?.size)
    }
}
