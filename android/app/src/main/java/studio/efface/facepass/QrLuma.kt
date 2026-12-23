package studio.efface.facepass

import java.nio.ByteBuffer

/** A single camera worker owns this scratch space. Only used after an empty detection. */
internal class QrLuma {
    private var nv21 = ByteArray(0)
    private var previous = ByteArray(0)

    fun retry(
        plane: ByteBuffer, stride: Int, width: Int, height: Int, gentle: Boolean = false,
        decode: (ByteArray) -> String?
    ): String? {
        if (width !in 32..1920 || height !in 32..1920 || width % 2 != 0 || height % 2 != 0 ||
            width * height > 1920 * 1080 || stride < width ||
            stride.toLong() * (height-1) + width > plane.remaining()) return null
        val pixels = width * height
        if (nv21.size != pixels * 3/2) nv21 = ByteArray(pixels * 3/2)
        if (previous.size != width) previous = ByteArray(width)
        try {
            // YUV_420_888 may have padded rows and an unpadded last row. Leave the
            // camera buffer's position alone and never copy the chroma or padding.
            val source = plane.duplicate()
            val offset = source.position()
            for (y in 0 until height) {
                source.position(offset + y * stride)
                source.get(nv21, y * width, width)
            }
            nv21.fill(128.toByte(),pixels)
            nv21.copyInto(previous,0,0,width)
            val shortSide = minOf(width,height)
            val full = shortSide >= 1080
            val fine = gentle && shortSide == 720 && maxOf(width,height) == 1280
            for (y in 1 until height-1) {
                val start = y * width
                var left = nv21[start].toInt() and 255
                for (x in 1 until width-1) {
                    val i = start+x
                    val center = nv21[i].toInt() and 255
                    val edge = 4*center - left - (nv21[i+1].toInt() and 255) -
                        (previous[x].toInt() and 255) - (nv21[i+width].toInt() and 255)
                    previous[x] = nv21[i]
                    left = center
                    val detail = when {
                        full -> edge
                        fine -> edge/4
                        else -> edge/2
                    }
                    nv21[i] = (center + detail).coerceIn(0,255).toByte()
                }
            }
            return decode(nv21)
        } finally {
            previous.fill(0)
            nv21.fill(0)
        }
    }
}
