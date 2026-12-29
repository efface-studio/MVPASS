package studio.efface.facepass

import java.io.Writer

/** Only synthetic SFace vectors, held in memory until instrumentation returns. */
internal class HeadRoster {
    val ids = mutableListOf<String>()
    val records = mutableListOf<List<Vector>>()
    val labels get() = ids.joinToString("").ifEmpty { "-" }

    fun register(id: String, vectors: List<Vector>): String {
        if (vectors.size != 5) return "incomplete"
        if (!TrialMatcher.consistent(vectors)) return "inconsistent"
        if (id in ids || TrialMatcher.overlaps(vectors, records)) return "overlap"
        ids.add(id)
        records.add(vectors)
        return "registered"
    }

    fun assess(probes: List<Vector>, source: String, visit: HeadFrame, output: Writer, pairing: HeadPairing?) {
        if (pairing != null) {
            val (decision, scores) = pairing.assess(probes, records)
            output.evidence("Q", visit.dir.name, visit.visit, source, labels, decision.reason,
                decision.index?.let(ids::get) ?: "-", scores.joinToString(",") { decimal(it) }.ifEmpty { "-" })
            return
        }
        val result = when {
            probes.size != 3 -> TrialMatcher.Result("incomplete")
            records.isEmpty() -> TrialMatcher.Result("empty")
            else -> TrialMatcher.identify(probes, records)
        }
        // Report the median of three majority scores for separate 1:1 diagnostics.
        // Only the production matcher above makes the 1:N decision.
        val similarities = if (probes.size != 3) "-" else records.joinToString(",") { record ->
            val votes = probes.map { query -> record.map { it.similarity(query) }.sorted()[2] }
            decimal(votes.sorted()[1])
        }.ifEmpty { "-" }
        output.evidence("Q", visit.dir.name, visit.visit, source, labels, result.reason,
            result.index?.let(ids::get) ?: "-", similarities)
    }
}
