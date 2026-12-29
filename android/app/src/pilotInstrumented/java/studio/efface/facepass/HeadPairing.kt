package studio.efface.facepass

import java.io.Writer
import java.util.IdentityHashMap

/** Link the paired measurements to the unchanged enrollment and order controls by
 * object reference only. Visiting vectors are dropped after the current comparisons.
 */
internal class HeadPairing(corroborated: Boolean) : AutoCloseable {
    val camera = StudyCamera(corroborated)
    private val views = IdentityHashMap<Vector, StudyView>()
    private val templates = IdentityHashMap<List<Vector>, StudyTemplate>()
    private val supports = IdentityHashMap<List<Vector>, StudySupport>()
    private var visit: StudyVisit? = null
    private var observations: List<Vector>? = null

    fun remember(view: StudyView) { views[view.direct] = view }

    fun release(probes: List<Vector>) {
        visit = null
        observations = null
        probes.forEach { views.remove(it)?.regions?.clear() }
    }

    override fun close() = clear()

    fun clear() {
        visit = null
        observations = null
        views.values.forEach { it.regions?.clear() }
        views.clear()
        templates.clear()
        supports.clear()
    }

    fun compare(probes: List<Vector>, roster: List<List<Vector>>): StudyOutcomes {
        val records = roster.map { record ->
            supports.getOrPut(record) { StudySupport(StudySamples(record.map { views.getValue(it) })) }
        }
        if (observations !== probes) {
            visit = StudyVisit(probes.map { views.getValue(it) })
            observations = probes
        }
        return checkNotNull(visit).compare(records)
    }

    fun write(probes: List<Vector>, roster: List<List<Vector>>, ids: List<String>,
              source: String, frame: HeadFrame, out: Writer) {
        require(ids.size == roster.size)
        val labels = ids.joinToString("").ifEmpty { "-" }
        fun emit(writer: Writer, result: StudyDecision) {
            val (decision, scores) = result
            writer.evidence("Q", frame.dir.name, frame.visit, source, labels, decision.reason,
                decision.index?.let(ids::get) ?: "-", scores.joinToString(",") { decimal(it) }.ifEmpty { "-" })
        }
        if (out is HeadEvidence) {
            val outcomes = compare(probes, roster)
            emit(out.candidate, outcomes.primary)
            emit(out.original, outcomes.original)
        } else {
            val records = roster.map { record ->
                templates.getOrPut(record) { StudyTemplate(record.map { views.getValue(it) }) }
            }
            emit(out, StudyComparison.assess(probes.map { views.getValue(it) }, records))
        }
    }
}
