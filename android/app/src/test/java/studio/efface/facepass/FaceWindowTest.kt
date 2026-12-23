package studio.efface.facepass

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class FaceWindowTest {
    private val rules = JSONObject(requireNotNull(javaClass.getResource("/synthetic.json")).readText())
        .getJSONObject("model").profile()
    private val marks = rules.points.map { Point(it.x+74,it.y+149) }
    private val primary = Face(Point(130.0,205.0),80.0,20.0,marks.dropLast(1),96.0)
    private val local = primary.copy(center=Point(130.0,130.0),yaw=21.0,marks=marks.map { Point(it.x,it.y-75) })
    private val rgb = RgbFrame.sensor(320,480,0) { _,_,_,_ -> error("No color before validation") }

    @Test fun restoresRawUnmirroredEdgesInAllRotations() {
        val cases = listOf(0 to (0 to 75),90 to (75 to 60),180 to (60 to 145),270 to (145 to 0))
        for ((rotation, origin) in cases) {
            val turned = rotation%180 != 0
            val frame = RgbFrame.sensor(if (turned) 480 else 320,if (turned) 320 else 480,rotation) {
                _,_,_,_ -> error("No image read")
            }
            var attempts = 0
            var result = DetailOutcome.PRIMARY
            val output = FaceWindow.refine(listOf(primary),frame,rotation,rules,{ result = it }) { box ->
                attempts++
                assertEquals(260,box.side)
                assertEquals(origin,box.sensorX to box.sensorY)
                listOf(local)
            }
            assertEquals(1,attempts)
            assertEquals(DetailOutcome.RECOVERED,result)
            assertEquals(primary.copy(marks=marks),output.single())
        }
    }

    @Test fun noRetryForGoodTooSmallMissingMultipleOrClippedFaces() {
        val complete = primary.copy(marks=marks)
        val skipped = listOf(emptyList(), listOf(primary,primary),listOf(complete),
            listOf(primary.copy(width=63.0)),listOf(primary.copy(marks=emptyList())),
            listOf(primary.copy(center=Point(15.0,205.0))),listOf(primary.copy(width=Double.NaN)),
            listOf(primary.copy(center=Point(45.0,205.0))),listOf(primary.copy(yaw=Double.NaN)))
        for (faces in skipped) {
            assertSame(faces,FaceWindow.refine(faces,rgb,0,rules) { error("unexpected retry") })
        }
        for (rule in listOf(null,rules.copy(minFace=0.3))) {
            val original = listOf(primary)
            assertSame(original,FaceWindow.refine(original,rgb,0,rule) { error("unexpected retry") })
        }
    }

    @Test fun ambiguousOrOppositeViewsDoNotSupplyLandmarks() {
        for (found in listOf(listOf(local,local), listOf(local.copy(center=Point(190.0,130.0))),
                listOf(local.copy(width=120.0)))) {
            val output = FaceWindow.refine(listOf(primary),rgb,0,rules) { found }
            assertTrue(output.size > 1)
        }
        for (found in listOf(emptyList(),listOf(local.copy(yaw=-20.0)), listOf(local.copy(marks=local.marks.take(4))),
            listOf(local.copy(marks=local.marks.map { Point(Double.NaN,it.y) })),
            listOf(local.copy(marks=local.marks.map { Point(it.x+11,it.y) })))) {
            val output = FaceWindow.refine(listOf(primary),rgb,0,rules) { found }
            assertEquals(primary,output.single())
        }
    }

    @Test fun onlyGeometricFailureMayRetryAndAllOtherGatesStillApply() {
        val p = rules.copy(maxResidual=0.04)
        val shifted = primary.copy(marks=marks.toMutableList().apply { this[3]=Point(this[3].x+7,this[3].y) })
        assertThrows(Retry::class.java) { rgb.transform(shifted,p) }
        val accepted = FaceWindow.refine(listOf(shifted),rgb,0,p) { listOf(local) }.single()
        assertEquals(marks,accepted.marks)
        fun frame(color: Int) = RgbFrame(320,480,IntArray(320*480) { color })
        assertEquals("light",assertThrows(Retry::class.java) { frame(0).align(accepted,p) }.reason)
        assertEquals("blur",assertThrows(Retry::class.java) { frame(0x808080).align(accepted,p) }.reason)
        val capture = Capture(p,object: Models {
            override fun live(frames: List<FloatArray>) = 0.01
            override fun extract(rgb: FloatArray): Vector = error("PAD first")
            override fun close() = Unit
        })
        val sharp = RgbFrame(320,480,IntArray(320*480) { if (it%2 == 0) 0xff0000 else 0x00ffff })
        assertNull(capture.accept(listOf(accepted),sharp,100))
        assertNull(capture.accept(listOf(accepted),sharp,200))
        assertEquals("spoof",assertThrows(Retry::class.java) {
            capture.accept(listOf(accepted),sharp,300)
        }.reason)
    }

    @Test fun recoveryDetailsExpireWithDebugScaleAndAreReadOnce() {
        fun history() = FaceStreamMeter().apply {
            for (i in 0L..2L) analyzed(320,480,50_000_000*i,primary,
                if (i == 1L) DetailOutcome.UNRESOLVED else DetailOutcome.RECOVERED)
        }
        val meter = history()
        assertTrue(meter.summary(true,150_000_000)!!.contains("복구 2장 · 보류 1장"))
        assertFalse(meter.summary(true,160_000_000)!!.contains("복구"))
        assertFalse(history().summary(false,150_000_000)!!.contains("복구"))
        assertFalse(history().summary(true,30_100_000_001)!!.contains("복구"))
    }
}
