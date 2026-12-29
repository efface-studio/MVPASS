package studio.efface.facepass

import java.io.Writer

/** Strict subset and reversed-order controls, never selected using probes. */
internal class HeadOrder {
    val candidates = sortedMapOf<String, List<Vector>>()

    fun alternatives(source: String, out: Writer): Map<String, HeadRoster> {
        val result = mutableMapOf<String, HeadRoster>()
        val valid = mutableListOf<String>()
        for ((label, views) in candidates) {
            val solo = HeadRoster()
            val status = solo.register(label, views)
            out.evidence("I", source, label, status)
            if (status != "registered") continue
            result["single-$label-$source"] = solo
            valid.add(label)
        }
        for ((i, a) in valid.withIndex()) for (b in valid.drop(i + 1)) {
            val right = candidates.getValue(b)
            val left = candidates.getValue(a)
            val pairs = left.flatMap { ref -> right.map { ref.similarity(it) } }.sorted()
            val block = TrialMatcher.overlaps(left, listOf(right))
            out.evidence("P", source, a, b, if (block) 1 else 0, decimal(pairs.last()),
                decimal(pairs[12]), pairs.count { it >= TrialMatcher.REFERENCE })
        }
        val reverse = HeadRoster()
        for (id in candidates.keys.reversed()) reverse.register(id, candidates.getValue(id))
        result["reverse-$source"] = reverse
        return result
    }
}
