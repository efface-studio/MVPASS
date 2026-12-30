package studio.efface.facepass

import java.nio.ByteBuffer
import org.junit.Assert.*
import org.junit.Test

class TrialPixelsTest {
    @Test fun chooseFullHdBeforeLargerSensorsAndNeverSilentlyUseVga() {
        val supported = listOf(1920 to 1080,1280 to 720,1440 to 1080,2592 to 1944,2560 to 1920)
        for ((w,h) in supported) {
            assertTrue(TrialFormat.supports(w,h))
            assertTrue(TrialFormat.supports(h,w))
            assertEquals(TrialFormat.rank(w,h),TrialFormat.rank(h,w))
        }
        for ((w,h) in listOf(640 to 480,3840 to 2160,1921 to 1080,1920 to 719,3072 to 2048)) {
            assertFalse(TrialFormat.supports(w,h))
        }
        assertEquals(1920 to 1080,supported.minBy { TrialFormat.rank(it.first,it.second) })
    }

    // Padded rows, odd buffer offsets and interleaved VU like a borrowed camera plane.
    private fun sensor(degrees: Int): TrialYuv {
        val y = ByteBuffer.allocateDirect(33).apply {
            for (row in 0..3) for (col in 0..5) put(1 + row * 8 + col, (16 + row * 30 + col * 3).toByte())
            position(1)
        }
        val chroma = ByteBuffer.allocateDirect(17).apply {
            for (i in 1..16) put(i, 128.toByte())
            put(1, 150.toByte())
            position(1)
        }
        val v = TrialYuv.Plane(chroma,8,2)
        chroma.position(2)
        val u = TrialYuv.Plane(chroma,8,2)
        return TrialYuv(6,4,degrees,TrialYuv.Plane(y,8,1),u,v)
    }

    @Test fun angleAndPlaneLayoutDoNotMirrorOrSwapChannels() {
        val original = sensor(0)
        val a = sensor(90)
        val b = sensor(180)
        val c = sensor(270)
        assertEquals(0xff230000.toInt(),original.argb(0,0))
        for (row in 0..3) for (col in 0..5) {
            val expected = original.argb(col,row)
            assertEquals(expected,a.argb(3-row,col))
            assertEquals(expected,b.argb(5-col,3-row))
            assertEquals(expected,c.argb(row,5-col))
        }
        assertThrows(IllegalArgumentException::class.java) { sensor(360) }
        assertThrows(IllegalArgumentException::class.java) { sensor(-90) }
    }

    @Test fun detectionViewCoversEveryQuadrantAndIsClearedAfterProcessing() {
        val source = sensor(0)
        val view = TrialLocator(6,4,4)
        assertTrue(view.reduced)
        val reduced = view.prepare(source)
        assertArrayEquals(byteArrayOf(33,36,42,45,93,96,102,105),reduced.copyOfRange(0,8))
        assertTrue(reduced.drop(8).all { it.toInt() == -128 })
        view.clear()
        assertTrue(reduced.take(8).all { it.toInt() == 0 })
        assertEquals(0xff230000.toInt(),source.argb(0,0))
        val sample = Face(Point(1.0,1.0),2.0,1.0,listOf(Point(2.0,1.0)),1.0)
        val upright = view.restore(sample,0)
        val rotated = view.restore(sample,90)
        assertEquals(Point(1.5,2.0),upright.center)
        assertEquals(Point(2.0,1.5),rotated.center)
        assertEquals(Point(4.0,1.5),rotated.marks[0])
        assertEquals(4.0,rotated.width,1e-8)
        assertEquals(1.5,rotated.height,1e-8)
        assertFalse(TrialLocator(1920,1080,1920).reduced)
    }

    private val marks = listOf(Point(38.2946,51.6963), Point(73.5318,51.5014),
        Point(56.0252,71.7366), Point(41.5493,92.3655), Point(70.7299,92.2041))
    private val face = Face(Point(56.0,65.0),78.0,0.0,marks,88.0)

    @Test fun noPartialDarkClippedOrBlurredFaceReachesAnEmbedding() {
        val inputs = TrialInputs()
        for (enrolling in listOf(false,true)) {
            fun blocked(f: Face, colour: Int, reason: String) {
                val error = assertThrows(Retry::class.java) {
                    inputs.aligned(TrialPixels { _,_ -> colour },112,112,f,enrolling)
                }
                assertEquals(reason,error.reason)
            }
            blocked(face.copy(width=61.0),0,"closer")
            blocked(face.copy(width=103.0),0,"farther")
            blocked(face.copy(marks=marks.take(4)),0,"closer")
            blocked(face.copy(marks=marks.dropLast(1)+Point(-1.0,8.0)),0,"center")
            blocked(face,0xff0a0a0a.toInt(),"light")
            blocked(face,0xfffafafa.toInt(),"light")
            blocked(face,0xff777777.toInt(),"blur")
        }
    }

    @Test fun padReceivesBgrAndSFaceReceivesRgbIndependently() {
        val inputs = TrialInputs()
        inputs.presentation(TrialPixels { _,_ -> 0xff1664dc.toInt() },112,112,face)
        assertEquals(220f,inputs.bgr.first(),0f)
        assertEquals(100f,inputs.bgr[6400],0f)
        assertEquals(22f,inputs.bgr[12800],0f)
        assertThrows(Retry::class.java) {
            inputs.aligned(TrialPixels { _,_ -> 0xff1664dc.toInt() },112,112,face,true)
        }
        val center = 50 * SIDE + 50
        assertEquals(22f,inputs.rgb[center],0.1f)
        assertEquals(100f,inputs.rgb[SIDE*SIDE+center],0.1f)
        assertEquals(220f,inputs.rgb[2*SIDE*SIDE+center],0.1f)
        inputs.clear()
        assertTrue(inputs.bgr.all { it == 0f } && inputs.rgb.all { it == 0f })
    }

    @Test fun tightCropIsNormalizedRgbAndClearedAfterUse() {
        val inputs = TrialInputs()
        val source = TrialPixels { _,_ -> 0xff1664dc.toInt() }
        inputs.faceCrop(source,112,112,face)
        assertEquals((22f-151.2405f)/63.0105f,inputs.crop.first(),0.0001f)
        assertEquals((100f-119.595f)/56.457f,inputs.crop[128*128],0.0001f)
        assertEquals((220f-107.8395f)/55.0035f,inputs.crop.last(),0.0001f)
        assertThrows(Retry::class.java) {
            inputs.faceCrop(source,112,112,face.copy(center=Point(0.0,0.0)))
        }
        inputs.clear()
        assertTrue(inputs.crop.all { it == 0f })
    }

    @Test fun pacingKeepsTheNewestExposureAndRecoversFromThermalLimits() {
        val pacer = TrialPacer()
        assertEquals(30L,pacer.delay(false))
        assertEquals(48L,pacer.delay(true))
        repeat(20) { pacer.observe(100,true) }
        assertEquals(78L,pacer.delay(false))
        repeat(3) { pacer.observe(5,false) }
        assertEquals(120L,pacer.delay(false))
        repeat(20) { pacer.observe(4,true) }
        assertEquals(30L,pacer.delay(false))
    }
}
