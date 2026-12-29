package studio.efface.facepass

import java.io.Writer

/** Synthetic 1:N diagnostics. Never write a simulated pool to a HeadRoster. */
internal class HeadScale {
    private val order = HeadOrder()
    private val sequence = mutableListOf<String>()
    private val roster = HeadRoster()
    private val sizes = setOf(1, 2, 3, 6, 10, 15)

    fun register(id: String, views: List<Vector>, source: String, visit: HeadFrame, out: Writer) {
        require(order.candidates.put(id, views) == null)
        sequence.add(id)
        val status = roster.register(id, views)
        out.evidence("R", visit.dir.name, visit.visit, source, roster.labels, status)
    }

    class Group(val ids: List<String>, private val records: List<List<Vector>>) {
        val labels get() = ids.joinToString("").ifEmpty { "-" }

        fun assess(probes: List<Vector>, source: String, visit: HeadFrame, out: Writer, pairing: HeadPairing) {
            val (decision, scores) = pairing.assess(probes, records)
            out.evidence("Q", visit.dir.name, visit.visit, source, labels, decision.reason,
                decision.index?.let(ids::get) ?: "-", scores.joinToString(",") { decimal(it) }.ifEmpty { "-" })
        }
    }

    private fun group(ids: List<String>) = Group(ids.toList(), ids.map(order.candidates::getValue))

    fun plans(source: String, out: Writer): Map<String, Group> {
        require(sequence.size == sizes.max())
        val singles = order.isolated(source, out)
        val eligible = singles.values.map { it.ids.single() }.toSet()
        val result = singles.mapValues { group(it.value.ids) }.toMutableMap()
        for (reverse in listOf(false, true)) {
            val pending = if (reverse) sequence.reversed() else sequence
            val running = HeadRoster()
            for ((i, id) in pending.withIndex()) {
                running.register(id, order.candidates.getValue(id))
                val size = i + 1
                if (size !in sizes) continue
                val tried = pending.take(size)
                fun snapshot(method: String, ids: List<String>) {
                    val plan = group(ids)
                    check(result.put("$method-$size-$source", plan) == null)
                    out.evidence("G", source, method, tried.joinToString(""), plan.labels)
                }
                snapshot(if (reverse) "rev" else "seq", running.ids)
                // A separate what-if test for identities individually eligible
                // but not necessarily eligible to coexist in a real gallery.
                snapshot(if (reverse) "back" else "pool", tried.filter { it in eligible })
            }
            if (!reverse) check(running.ids == roster.ids)
        }
        return result
    }
}
