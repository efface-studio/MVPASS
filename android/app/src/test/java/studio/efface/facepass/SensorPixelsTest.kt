package studio.efface.facepass

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class SensorPixelsTest {
    private val profile = JSONObject(requireNotNull(javaClass.getResource("/synthetic.json")).readText())
        .getJSONObject("model").profile().copy(minFace = 0.02, maxOffset = 0.5)
    private fun pixel(x: Int, y: Int) = (x * 91733 + y * 613_039) xor (x * y * 1021)

    @Test fun equivalentToFullFrameAtEveryRotation() {
        val w = 1080
        val h = 1920
        val direct = RgbFrame(w,h,IntArray(w*h) { pixel(it%w,it/w) })
        for (turn in listOf(0,90,180,270)) {
            val sw = if (turn%180 == 0) w else h
            val sh = if (turn%180 == 0) h else w
            var reads = 0
            val sensor = RgbFrame.sensor(sw,sh,turn) { x,y,width,height ->
                assertTrue(x >= 0 && x + width <= sw && y >= 0 && y + height <= sh)
                assertTrue(width*height < w*h / 20)
                reads++
                IntArray(width*height) { i ->
                    val u = x + i%width
                    val v = y + i/width
                    when (turn) {
                        0 -> pixel(u,v)
                        90 -> pixel(w-1-v,u)
                        180 -> pixel(w-1-u,h-1-v)
                        else -> pixel(v,h-1-u)
                    }
                }
            }
            for (b in listOf(0.0,-0.08,0.24)) for (a in listOf(0.53,1.0,1.85)) {
                fun transform(x: Double,y: Double) = Point(a*x-b*y+65.5,b*x+a*y+1307.0)
                val face = Face(transform(56.0,60.0),90*a,0.0,profile.points.map { transform(it.x,it.y) })
                assertArrayEquals(direct.align(face,profile),sensor.align(face,profile),0f)
            }
            assertEquals(9,reads)
        }
    }

    @Test fun invalidFramesDoNotRequestPixelsOrCallModels() {
        val sensor = RgbFrame.sensor(1920,1080,90) { _,_,_,_ -> error("unexpected copy") }
        val capture = Capture(profile,object: Models {
            override fun live(frames: List<FloatArray>): Double = error("unexpected PAD")
            override fun extract(rgb: FloatArray): Vector = error("unexpected vector")
            override fun close() {}
        })
        val face = Face(Point(55.0,60.0),55.0,0.0,profile.points)
        fun refuse(reason: String, vararg faces: Face) {
            val error = assertThrows(Retry::class.java) { capture.accept(faces.toList(),sensor,200) }
            assertEquals(reason,error.reason)
            assertEquals(0,capture.progress)
        }
        refuse("absent")
        refuse("multiple",face,face)
        refuse("landmarks",face.copy(marks=emptyList()))
        refuse("closer",face.copy(width=15.0))
        refuse("center",face.copy(marks=profile.points.map { Point(it.x-12,it.y) }))
        assertEquals("closer", assertThrows(Retry::class.java) {
            sensor.align(face,profile.copy(minFace = 0.2))
        }.reason)
        assertThrows(IllegalArgumentException::class.java) {
            RgbFrame.sensor(1920,1080,45) { _,_,_,_ -> error("rotation") }
        }
    }
}
