package studio.efface.facepass

/** A second spatial band of an already accepted crop. SFace uses planar RGB.
 * Never used as a source of quality, pose, or liveness evidence.
 */
internal class StudyBand {
    private val horizontal = FloatArray(PIXELS)

    fun lowPass(source: FloatArray, target: FloatArray) {
        require(source.size == PIXELS && target.size == PIXELS && source !== target)
        // Keep the two-pixel border: no padding, channel crossing, or invented context.
        source.copyInto(horizontal)
        source.copyInto(target)
        try {
            filter(source, horizontal, 1)
            filter(horizontal, target, SIDE)
        } finally {
            horizontal.fill(0f)
        }
    }

    private fun filter(source: FloatArray, target: FloatArray, step: Int) {
        for (channel in 0..2) for (y in 2 until SIDE - 2) {
            val offset = (channel * SIDE + y) * SIDE
            for (x in 2 until SIDE - 2) {
                val i = offset + x
                val outer = source[i - 2 * step] + source[i + 2 * step]
                val inner = source[i - step] + source[i + step]
                target[i] = (outer + 4 * inner + 6 * source[i]) / 16
            }
        }
    }
}
