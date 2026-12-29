package studio.efface.facepass

import java.util.IdentityHashMap

/** Link the paired measurements to the unchanged enrollment and order controls by
 * object reference only. Visiting vectors are dropped after the current comparisons.
 */
internal class HeadPairing {
    val camera = StudyCamera()
    private val views = IdentityHashMap<Vector, StudyView>()
    private val templates = IdentityHashMap<List<Vector>, StudyTemplate>()

    fun remember(view: StudyView) { views[view.direct] = view }

    fun release(probes: List<Vector>) = probes.forEach { views.remove(it) }

    fun assess(probes: List<Vector>, roster: List<List<Vector>>): StudyDecision {
        val records = roster.map { record ->
            templates.getOrPut(record) { StudyTemplate(record.map { views.getValue(it) }) }
        }
        return StudyComparison.assess(probes.map { views.getValue(it) }, records)
    }
}
