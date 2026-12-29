package studio.efface.facepass

import java.io.Writer

/** Same inline evidence format as the independent Apple arc audit. The
 * roster is resolved anew for each track, including every mixed track. */
internal class HeadArcAudit(
    private val pairing: HeadPairing, private val output: Writer,
    private val galleries: List<HeadArcGallery.Gallery>, private val audit: Boolean
) {
    private var orders = 0
    private var tracks = 0
    private var comparisons = 0

    private fun compare(probes: List<Vector>, records: List<List<Vector>>, turned: Boolean): StudyOutcomes {
        val decisions = pairing.compare(probes, records)
        val index = decisions.primary.result.index ?: return decisions
        val track = pairing.measured(probes)
        val views = pairing.measured(records[index])
        val review = if (turned) StudyArc.veto(track, views) else null
        if (review == null && StudyArcSupport.agrees(track, views)) return decisions
        val issue = review ?: "ambiguous"
        return decisions.copy(primary = decisions.primary.copy(result = TrialMatcher.Result(issue)))
    }

    fun query(sequence: HeadSequence) {
        val frame = sequence.start
        val probes = sequence.features
        val turned = StudyArc.turned(pairing.measured(probes))
        output.evidence("T", frame.dir.name, frame.visit, if (turned) 1 else 0,
            if (turned) galleries.count { it.extended != null } else 0)
        for (g in galleries) {
            val records = g.records(turned)
            val verdict = compare(probes, records, turned)
            if (audit && records.size > 1) {
                val normal = verdict.primary
                val reverse = compare(probes, records.asReversed(), turned).primary
                check(reverse.result.reason == normal.result.reason)
                check(reverse.result.index == normal.result.index?.let { records.lastIndex - it })
                check(reverse.scores == normal.scores.asReversed())
                orders++
            }
            fun emit(type: String, d: StudyDecision) {
                output.evidence(type, frame.dir.name, frame.visit, g.name, g.roster.labels, d.result.reason,
                    d.result.index?.let { g.roster.ids[it] } ?: "-",
                    d.scores.joinToString(",") { decimal(it) }.ifEmpty { "-" })
            }
            emit("Q", verdict.primary)
            emit("D", verdict.original)
        }
    }

    fun replacements(visits: List<HeadSequence>) {
        if (!audit) return
        val local = galleries.filter { it.camera == visits.first().start.camera }
        require(local.isNotEmpty())
        for (a in visits) for (b in visits) {
            if (a.start.subject == b.start.subject) continue
            for (i in a.frames.indices) {
                val probes = a.replaceWith(b, i)
                val turned = StudyArc.turned(pairing.measured(probes))
                val stable = pairing.observation(probes).stableObservations()
                tracks++
                for (g in local) {
                    val records = g.records(turned)
                    fun emit(type: String, result: TrialMatcher.Result) {
                        output.evidence(type, a.start.dir.name, a.start.visit, b.start.visit, i, g.name,
                            g.roster.labels, result.reason, result.index?.let { g.roster.ids[it] } ?: "-")
                    }
                    comparisons++
                    if (probes.size != 3 || records.isEmpty()) {
                        val unavailable = TrialMatcher.Result(if (probes.size != 3) "incomplete" else "empty")
                        emit("X", unavailable)
                        emit("Y", unavailable)
                    } else if (!stable) {
                        emit("X", TrialMatcher.Result("changed"))
                        emit("Y", TrialMatcher.identify(probes, records))
                    } else {
                        val verdict = compare(probes, records, turned)
                        emit("X", verdict.primary.result)
                        emit("Y", verdict.original.result)
                    }
                }
            }
        }
    }

    fun finish() {
        if (audit) output.evidence("Z", orders, tracks, comparisons)
    }
}
