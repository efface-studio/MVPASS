package studio.efface.facepass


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

}
