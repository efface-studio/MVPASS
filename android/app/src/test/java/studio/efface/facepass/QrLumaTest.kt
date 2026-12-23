package studio.efface.facepass

import org.junit.Assert.*
import org.junit.Test
import java.nio.ByteBuffer

class QrLumaTest {
    private val processor = QrLuma()

    @Test fun paddedPlaneWithOffsetMatchesOriginalNeighborsAndIsErased() {
        val width = 34
        val height = 40
        val stride = 48
        val offset = 7
        val bytes = ByteArray(offset + stride*(height-1) + width) { ((it*97 + it/7) % 256).toByte() }
        val camera = ByteBuffer.wrap(bytes).asReadOnlyBuffer()
        camera.position(offset)
        var scratch: ByteArray? = null
        fun value(x: Int,y: Int) = bytes[offset+y*stride+x].toInt() and 255
        val result = processor.retry(camera,stride,width,height) { frame ->
            scratch = frame
            for (y in 0 until height) for (x in 0 until width) {
                val pixel = value(x,y)
                val expected = if (x == 0 || x == width-1 || y == 0 || y == height-1) pixel
                else (pixel + (4*pixel - value(x-1,y) - value(x+1,y) - value(x,y-1) - value(x,y+1))/2)
                    .coerceIn(0,255)
                assertEquals(expected,frame[y*width+x].toInt() and 255)
            }
            assertEquals(width*height*3/2,frame.size)
            assertTrue(frame.drop(width*height).all { it == 128.toByte() })
            "ok"
        }
        assertEquals("ok",result)
        assertEquals(offset,camera.position())
        assertTrue(requireNotNull(scratch).all { it == 0.toByte() })
    }

    @Test fun invalidPlanesAreSkippedAndDecodeFailureClearsTheFrame() {
        val data = ByteBuffer.wrap(ByteArray(64*64) { 123.toByte() })
        for ((stride,width,height) in listOf(Triple(63,64,64),Triple(64,63,64),Triple(64,64,65),
            Triple(Int.MAX_VALUE,64,64),Triple(64,64,66),Triple(1920,1920,1920))) {
            assertNull(processor.retry(data,stride,width,height) { error("bad plane reached decoder") })
        }
        var scratch: ByteArray? = null
        val error = runCatching {
            processor.retry(data,64,64,64) { frame ->
                scratch = frame
                throw IllegalStateException("decoder stopped")
            }
        }.exceptionOrNull()
        assertTrue(error is IllegalStateException)
        assertTrue(requireNotNull(scratch).all { it == 0.toByte() })
    }

    @Test fun lighterDetailOnlyAppliesTo720pInEitherOrientation() {
        for ((width, height) in listOf(720 to 1280, 1280 to 720, 720 to 960, 1080 to 1920)) {
            val bytes = ByteArray(width * height) { 100.toByte() }
            bytes[width + 1] = 109
            for (gentle in listOf(false, true)) {
                val expected = when {
                    height == 1920 -> 145
                    gentle && maxOf(width, height) == 1280 -> 118
                    else -> 127
                }
                assertEquals("ok", processor.retry(ByteBuffer.wrap(bytes), width, width, height, gentle) { frame ->
                    assertEquals(expected, frame[width + 1].toInt() and 255)
                    "ok"
                })
            }
        }
    }

    @Test fun portraitAndLandscapeUseTheSameFullResolutionFilter() {
        for ((width,height) in listOf(1080 to 1920,1920 to 1080)) {
            val bytes = ByteArray(width*height) { 100.toByte() }
            bytes[width+1] = 109
            processor.retry(ByteBuffer.wrap(bytes),width,width,height) { frame ->
                assertEquals(145,frame[width+1].toInt() and 255)
                assertEquals(91,frame[width+2].toInt() and 255)
                assertEquals(91,frame[2*width+1].toInt() and 255)
                null
            }
            assertEquals(109,bytes[width+1].toInt())
        }
    }
}
