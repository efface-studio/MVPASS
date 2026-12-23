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
}
