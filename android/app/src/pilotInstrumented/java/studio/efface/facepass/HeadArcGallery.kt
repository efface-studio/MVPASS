package studio.efface.facepass

import java.io.Writer
import java.util.IdentityHashMap

/** Build a separate, complete comparison bank per original roster. Never
 * admit a new member, delete a competitor or mix enrollment protocols. */
internal class HeadArcGallery(
    private val pairing: HeadPairing, private val out: Writer
) {
    private val orders = sortedMapOf<String, HeadOrder>()
    private val rosters = sortedMapOf<String, HeadRoster>()
    private val turns = sortedMapOf<String, MutableMap<String, MutableMap<String, List<StudyView>>>>()
    private val confirmed = IdentityHashMap<List<Vector>, List<Vector>>()

    fun append(batch: List<HeadFrame>, samples: List<Vector>) {
        val head = batch.first()
        require(batch.size == 5 && head.task == "reference")
        val source = head.camera + "-" + head.distance
        val subject = head.subject
        if (head.dir.name.startsWith("arc-")) {
            require(head.condition in listOf("viewL", "viewR"))
            require(batch.indices.all { i -> batch[i].ms == i * 100L })
            val byPerson = turns.getOrPut(source) { sortedMapOf() }
            val clips = byPerson.getOrPut(subject) { mutableMapOf() }
            require(clips.put(head.condition, pairing.measured(samples)) == null)
        } else {
            val order = orders.getOrPut(source) { HeadOrder() }
            require(order.candidates.put(subject, samples) == null)
            val roster = rosters.getOrPut(source) { HeadRoster() }
            val status = roster.register(subject, samples)
            out.evidence("R", head.dir.name, head.visit, source, roster.labels, status)
        }
    }

    class Gallery(
        val name: String, val roster: HeadRoster, val extended: List<List<Vector>>?
    ) {
        val camera = name.substringBeforeLast('-').substringAfterLast('-')
        fun records(turned: Boolean) = if (turned && extended != null) extended else roster.records
    }

    fun finish(): List<Gallery> {
        require(orders.isNotEmpty() && orders.keys == turns.keys)
        for ((source, order) in orders) {
            val frames = turns.getValue(source)
            require(order.candidates.keys == frames.keys)
            val clips = frames.mapValues { (_, sides) ->
                listOf(sides.getValue("viewL"), sides.getValue("viewR"))
            }
            for ((who, record) in order.candidates) {
                val base = pairing.measured(record)
                val (first, second) = clips.getValue(who)
                val bank = StudyArc.bank(base, first, second)
                out.evidence("E", source, who, first.size, second.size, bank.reason)
                bank.views?.let { confirmed[record] = it.map(StudyView::direct) }
                // For each direction swap every nonempty subset of the five
                // exposures with each other visitor from the same camera/range.
                val original = clips.getValue(who)
                for ((other, donor) in clips) {
                    if (who == other) continue
                    for (side in 0..1) {
                        val count = if (original[side].size == 5 && donor[side].size == 5) 31 else 0
                        var accepted = 0L
                        for (mask in 1..count) {
                            val mixed = original[side].mapIndexed { i, sample ->
                                if (mask and (1 shl i) == 0) sample else donor[side][i]
                            }
                            if (StudyArc.bank(base, mixed, original[1 - side]).views != null)
                                accepted = accepted or (1L shl (mask - 1))
                        }
                        out.evidence("X", source, who, other, side, count, accepted)
                    }
                }
            }
            rosters.putAll(order.alternatives(source, out))
        }
        return rosters.map { (name, roster) ->
            val extra = roster.records.mapNotNull { confirmed[it] }
            Gallery(name, roster, extra.takeIf { it.isNotEmpty() && it.size == roster.ids.size })
        }
    }
}
