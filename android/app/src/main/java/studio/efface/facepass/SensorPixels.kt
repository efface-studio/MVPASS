package studio.efface.facepass

import kotlin.math.floor

// ML Kit returns upright, unmirrored coordinates. Only copy the source
// rectangle touched by the alignment transform, including bilinear neighbours.
internal class SensorPixels private constructor(
    private val pixels: IntArray, private val start: Int,
    private val dx: Int, private val dy: Int
) {
    fun sample(x: Double, y: Double, shift: Int): Double {
        val u = x.toInt()
        val v = y.toInt()
        val i = start + v * dy + u * dx
        val fx = x - u
        val fy = y - v
        fun channel(k: Int) = (pixels[k] ushr shift) and 255
        return (1 - fy) * ((1 - fx) * channel(i) + fx * channel(i + dx)) +
            fy * ((1 - fx) * channel(i + dy) + fx * channel(i + dy + dx))
    }

    companion object {
        fun upright(pixels: IntArray, width: Int) = SensorPixels(pixels,0,1,width)

        fun window(width: Int, height: Int, rotation: Int, a: Double, b: Double,
                   tx: Double, ty: Double, read: (Int,Int,Int,Int) -> IntArray): SensorPixels {
            val ax = a * (SIDE - 1)
            val bx = b * (SIDE - 1)
            val left = floor(minOf(0.0,ax) - maxOf(0.0,bx) + tx).toInt()
            val top = floor(minOf(0.0,ax) + minOf(0.0,bx) + ty).toInt()
            val right = floor(maxOf(0.0,ax) - minOf(0.0,bx) + tx).toLong() + 1
            val bottom = floor(maxOf(0.0,ax) + maxOf(0.0,bx) + ty).toLong() + 1
            if (left < 0 || top < 0 || right !in 1L until width.toLong() ||
                bottom !in 1L until height.toLong()) throw Retry("center")
            val w = right.toInt() - left + 1
            val h = bottom.toInt() - top + 1
            // Translate the first upright sample back to the unrotated sensor window.
            fun block(x: Int, y: Int, stride: Int, origin: Int, dx: Int, dy: Int): SensorPixels {
                val data = read(x,y,stride,w*h/stride)
                require(data.size >= w*h)
                return SensorPixels(data,origin-left*dx-top*dy,dx,dy)
            }
            return when (rotation) {
                0 -> block(left,top,w,0,1,w)
                90 -> block(top,width-left-w,h,(w-1)*h,-h,1)
                180 -> block(width-left-w,height-top-h,w,w*h-1,-1,-w)
                270 -> block(height-top-h,left,h,h-1,h,-1)
                else -> throw Retry("camera")
            }
        }
    }
}
