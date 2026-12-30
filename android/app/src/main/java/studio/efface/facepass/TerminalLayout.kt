package studio.efface.facepass

/** Use the available window, including when a tablet is in split screen. */
internal class TerminalLayout(width: Int, height: Int) {
    val wide = width >= 620
    val landscape = width > height
    val split = landscape && width >= 960 && height >= 480
    // Keep a usable ten-key row and at least 320dp of form after padding.
    val dockWidth = if (split) (width * 59 / 100).coerceAtMost(784) else 0
    val cameraShare = if (split) (1f - (width * 0.32f).coerceIn(304f,420f) / width) else 1f
    val sideInset = maxOf(
        if (landscape) 32 else if (wide) 48 else 20,
        (width - if (split) 1120 else if (landscape) 1024 else 700) / 2
    )
    val contentWidth = (width - 2 * sideInset).coerceAtLeast(1)

    fun centerPreview(face: Boolean, enrolling: Boolean) = landscape && face && !enrolling

    fun <T> serviceRows(shortcuts: List<T>, desk: List<T>) = shortcuts.chunked(2) + desk.chunked(2)

    fun menuRowHeight(rows: Int, otherRows: Int, available: Int): Int {
        val count = maxOf(rows,otherRows)
        val height = (available + 12).coerceIn(88 * count,137 * count)
        return height / rows - 12
    }

    fun shortcutColumns(count: Int, large: Boolean): Int = when {
        split && count == 4 && !large -> 4
        split && count == 4 -> 2
        split && count >= 3 && (!large || count == 5 || contentWidth >= 1020) -> 3
        !split && landscape && contentWidth >= 736 && count == 4 && !large -> 4
        wide && (!large || contentWidth >= 664) && count == 3 -> 3
        else -> 2
    }
}
