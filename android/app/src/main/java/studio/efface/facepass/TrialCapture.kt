package studio.efface.facepass

/** The RGB attendance trial accepts 720p through a 5 MP front sensor, in either orientation. */
internal object TrialFormat {
    fun supports(w: Int, h: Int): Boolean =
        w % 2 == 0 && h % 2 == 0 && minOf(w,h) in 720..2048 && maxOf(w,h) in 1280..3072 &&
            w * h <= 5_400_000

    // Prefer the dimensions useful for distant faces. A large still camera does not
    // imply that it can also stream 5 MP with a live preview at an interactive rate.
    fun rank(w: Int, h: Int): Int = when {
        !supports(w,h) -> Int.MAX_VALUE
        minOf(w,h) == 1080 && maxOf(w,h) == 1920 -> 0
        w * h <= 1920 * 1080 -> 1920 * 1080 - w * h + 1
        else -> w * h
    }
}

/** Normalised upright, unmirrored camera coordinates. */
internal data class TrialBox(
    val left: Float, val top: Float, val right: Float, val bottom: Float, val state: String
)

/** A draw acknowledgement belongs to one screen colour in one visit. */
internal class TrialLight(val channel: Int) {
    @Volatile private var drawn: Long? = null
    fun displayed(now: Long) { if (drawn == null) drawn = now }
    fun ready(arrival: Long) = drawn?.let { arrival - it >= 145L } == true
}

internal data class TrialUpdate(
    val message: String,
    val progress: List<Int> = emptyList(),
    val boxes: List<TrialBox> = emptyList(),
    val samples: List<Vector> = emptyList(),
    val match: Int? = null,
    val failure: String? = null,
    val rechecking: Boolean = false,
    val preparation: String? = null,
    val frontSamples: Int = 0,
    val light: TrialLight? = null
)
