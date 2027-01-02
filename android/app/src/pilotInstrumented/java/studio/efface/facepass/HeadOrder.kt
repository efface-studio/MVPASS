package studio.efface.facepass

import java.io.Writer

/** Strict subset and reversed-order controls, never selected using probes. */
internal class HeadOrder {
    val candidates = sortedMapOf<String, List<Vector>>()

    fun isolated(source: String, out: Writer): Map<String, HeadRoster> {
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
        return result
    }

    fun alternatives(source: String, out: Writer): Map<String, HeadRoster> {
        require(candidates.size <= 8)
        val result = isolated(source, out).toMutableMap()
        val valid = result.values.map { it.ids.single() }
        var best = HeadRoster()
        for (mask in 0 until (1 shl valid.size)) {
            if (mask.countOneBits() <= best.ids.size) continue
            val attempt = HeadRoster()
            for (i in valid.indices) {
                if (mask and (1 shl i) == 0) continue
                val id = valid[i]
                if (attempt.register(id, candidates.getValue(id)) != "registered") break
            }
            if (attempt.ids.size == mask.countOneBits()) best = attempt
        }
        val reverse = HeadRoster()
        for (id in candidates.keys.reversed()) reverse.register(id, candidates.getValue(id))
        result["reverse-$source"] = reverse
        result["max-$source"] = best
        out.evidence("O", source, reverse.labels, best.labels)
        return result
    }
}
