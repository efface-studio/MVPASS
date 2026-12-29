package studio.efface.facepass

import android.graphics.BitmapFactory
import java.io.File
import java.io.Writer
import java.util.Locale

/** Synthetic data provisioned only in a throwaway test emulator. */
internal data class HeadFrame(
    val dir: File, val key: String, val task: String, val camera: String, val subject: String,
    val distance: Int, val condition: String, val ms: Long
) {
    val visit get() = key.take(5)

    companion object {
        private val tag = Regex("[0-9]{5}_[0-9]{4}")

        fun schedule(dir: File, scale: Boolean = false): List<List<HeadFrame>> {
            if (scale) require(dir.name.startsWith("scale-"))
            val rows = File(dir, "frames.tsv").readLines().map { row ->
                val r = row.split('\t')
                require(r.size == 8 && tag.matches(r[0]) && r[1] in listOf("reference", "probe", "scan", "enroll"))
                require(r[2] in listOf("hd", "fhd", "upright", "wide", "fast", "five"))
                require(r[3].length == 1 && r[3] in "ABCDEFGHIJKLMNOPQRSTUV" && r[4].toInt() in 400..4000)
                HeadFrame(dir, r[0], r[1], r[2], r[3], r[4].toInt(), r[5], r[6].toLong())
            }
            require(rows.size in 1..100_000)
            return rows.groupBy { it.visit }.toSortedMap().values.onEach { batch ->
                val first = batch.first()
                require(batch.size <= 600 && first.ms == 0L)
                require(first.task != "reference" || (batch.size == 5 && (scale || first.subject in "ABCDGHIJSTUV")))
                require(first.task != "probe" || batch.size == 3)
                batch.forEachIndexed { i, e ->
                    require(e.key == first.visit + "_" + i.toString().padStart(4, '0'))
                    require(e.copy(key = first.key, ms = 0L) == first && (i == 0 || e.ms > batch[i-1].ms))
                }
            }.toList()
        }
    }
}

internal class HeadInput {
    private var data: CameraFixture? = null

    fun decode(frame: HeadFrame): CameraFixture {
        val image = checkNotNull(BitmapFactory.decodeFile(File(frame.dir, frame.key + ".jpg").path))
        return try {
            val w = image.width
            val h = image.height
            require(TrialFormat.supports(w, h))
            if (data?.w != w || data?.h != h) data = CameraFixture(w, h)
            checkNotNull(data).also { it.update(image) }
        } finally {
            image.recycle()
        }
    }
}

internal fun Writer.evidence(vararg entries: Any) = write(entries.joinToString("\t", postfix = "\n"))
internal fun decimal(value: Double) = String.format(Locale.ROOT, "%.5f", value)
