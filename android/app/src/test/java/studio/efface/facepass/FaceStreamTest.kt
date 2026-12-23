package studio.efface.facepass

import org.junit.Assert.*
import org.junit.Test

class FaceStreamTest {
    private val modes = listOf(30..60,15..30,60..60,30..30,120..120)
    @Test fun onlyRequestsSixtyWhenFhdCanDeliverIt() {
        assertEquals(60..60,FaceStream.choose(modes,16_683_350))
        assertEquals(30..60,FaceStream.choose(modes - listOf(60..60),16_666_667))
        assertEquals(30..30,FaceStream.choose(modes,33_366_668))
        assertNull(FaceStream.choose(modes,0))
        assertNull(FaceStream.choose(listOf(60..60),33_333_333))
        assertNull(FaceStream.choose(emptyList(),1))
    }

    @Test fun measuresCaptureAndDetectionIndependently() {
        val m = FaceStreamMeter()
        assertNull(m.summary())
        for (i in 0L..90L) {
            val ns = i * 1_000_000_000 / 60
            m.captured(ns)
            m.captured(ns)
            if (i%3 == 0L) m.analyzed(1920,1080,ns)
        }
        assertEquals("최근 얼굴 분석 입력 1920 × 1080\n카메라 60.0 fps · 얼굴 검출 20.0 fps",m.summary())
        m.captured(4_000_000_000)
        m.analyzed(1280,720,4_000_000_000)
        assertTrue(m.summary()!!.contains("1280 × 720\n카메라 측정 대기 · 얼굴 검출 측정 대기"))
    }

    private fun face(width: Double, span: Double = 18.0) =
        Face(Point(100.0,100.0),width,0.0,listOf(
            Point(90.0,90.0),Point(90.0+span,90.0),
            Point(99.0,98.0),Point(96.0,112.0),Point(108.0,112.0)))

    @Test fun scaleIsPrivateRecentAndReadOnce() {
        fun recent() = FaceStreamMeter().apply {
            for ((i,w) in listOf(54.0,80.0,53.0).withIndex()) {
                analyzed(1920,1080,i*50_000_000L,face(w))
            }
        }
        val m = recent()
        assertTrue(m.summary(true,150_000_000)!!.contains("얼굴 폭 54px · 양눈 간격 18px"))
        assertFalse(m.summary(true,160_000_000)!!.contains("px"))
        val locked = recent()
        assertFalse(locked.summary(false,150_000_000)!!.contains("px"))
        assertFalse(locked.summary(true,160_000_000)!!.contains("px"))
        assertFalse(recent().summary(true,30_100_000_001L)!!.contains("px"))
        assertFalse(recent().summary(true,0)!!.contains("px"))
        for (bad in listOf(null,face(Double.NaN),face(2000.0))) {
            val sample = recent()
            sample.analyzed(1920,1080,150_000_000L,bad)
            assertFalse(sample.summary(true,160_000_000)!!.contains("px"))
        }
        val cleared = recent()
        cleared.forgetScale()
        assertFalse(cleared.summary(true,160_000_000)!!.contains("px"))
        val resized = recent()
        resized.analyzed(1280,720,150_000_000,face(40.0))
        assertFalse(resized.summary(true,160_000_000)!!.contains("px"))
        val delayed = recent()
        delayed.analyzed(1920,1080,1_000_000_000,face(40.0))
        assertFalse(delayed.summary(true,1_010_000_000)!!.contains("px"))
    }

    @Test fun scaleDoesNotInventMissingEyeLandmarks() {
        val m = FaceStreamMeter()
        repeat(55) { i ->
            val sample = if (i < 24) face(350.0) else face(53.8).copy(marks=emptyList())
            m.analyzed(1920,1080,i*25_000_000L,sample)
        }
        assertTrue(m.summary(true,1_400_000_000L)!!.contains("31장 중앙값 · 얼굴 폭 54px · 양눈 간격 미측정"))
    }
}
