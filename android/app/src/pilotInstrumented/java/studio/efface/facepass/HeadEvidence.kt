package studio.efface.facepass

import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.io.Writer

/** Both logs receive identical frame/registration/control evidence. Only Q differs. */
internal class HeadEvidence(val candidate: Writer, val original: Writer) : Writer() {
    override fun write(buffer: CharArray, offset: Int, length: Int) {
        candidate.write(buffer, offset, length)
        original.write(buffer, offset, length)
    }

    override fun flush() {
        candidate.flush()
        original.flush()
    }

    // The enclosing use blocks own both files, including exceptional exits.
    override fun close() = flush()
}

internal fun headEvidence(directory: File?, method: String, block: (Writer, HeadPairing?) -> Unit) {
    val args = InstrumentationRegistry.getArguments()
    val corroborated = args.getString("corroborated", "false").toBooleanStrict()
    val paired = args.getString("paired", "false").toBooleanStrict()
    val oblique = args.getString("oblique", "false").toBooleanStrict()
    require(!corroborated || paired)
    require(!oblique || corroborated)
    fun render(out: Writer) {
        val pairing = if (paired) HeadPairing(corroborated, oblique) else null
        pairing.use { block(out, pairing) }
    }
    File(directory, "$method.tsv").bufferedWriter().use { candidate ->
        if (corroborated) {
            File(directory, "$method-direct.tsv").bufferedWriter().use { original ->
                render(HeadEvidence(candidate, original))
            }
        } else render(candidate)
    }
}
