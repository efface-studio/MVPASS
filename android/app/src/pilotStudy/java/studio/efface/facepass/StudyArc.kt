package studio.efface.facepass

/** Additional measured views for a synthetic study. Never used to add anyone to a
 * gallery. A complete ordinary enrollment remains a prerequisite. No roster IDs,
 * requested poses, generated labels or probe scores participate in this selection. */
internal object StudyArc {
    data class Bank(val reason: String, val views: List<StudyView>? = null)

    fun turned(probes: List<StudyView>) = probes.size == 3 &&
        (probes.all { it.turn < -0.32 } || probes.all { it.turn > 0.32 })

    private val regional = listOf(StudyCue.OVAL, StudyCue.SOFT, StudyCue.WIDE, StudyCue.LIGHT, StudyCue.LIGHT_WIDE)

    private fun adjacent(a: StudyView, b: StudyView): Boolean {
        if (!a.stable(b) || a.support(b) < 0.75) return false
        val supplemental = (regional.sumOf { it.similarity(a, b) } + a.maskedSupport(b)) / 6
        return (a.support(b) + supplemental) / 2 >= 0.80
    }

    // A turn is a moving track, not a stationary identification. The first and
    // last exposures, too, must agree with their two nearest neighbours.
    private fun continuous(anchor: StudyView, track: List<StudyView>): Boolean {
        val chain = listOf(anchor) + track
        return (1 until chain.size).all { i ->
            adjacent(chain[i - 1], chain[i]) && (i < 2 || adjacent(chain[i - 2], chain[i]))
        }
    }

    fun bank(base: List<StudyView>, first: List<StudyView>, second: List<StudyView>): Bank {
        if (first.size != 5 || second.size != 5) return Bank("incomplete")
        if (base.size != 5) return Bank("missing-base")
        if (listOf(base, first, second).any { samples ->
                samples.any { it.compact || !it.turn.isFinite() || it.regions == null } ||
                    !TrialMatcher.consistent(samples.map { it.direct })
            }) return Bank("inconsistent")

        val (a, b) = if (first.last().turn < second.last().turn) first to second else second to first
        val (left, right) = if (base[1].turn < base[2].turn) base[1] to base[2] else base[2] to base[1]
        if (left.turn >= 0 || right.turn <= 0 || a.any { it.turn >= 0 } || b.any { it.turn <= 0 } ||
            a.takeLast(2).any { it.turn >= -0.28 } || b.takeLast(2).any { it.turn <= 0.28 })
            return Bank("direction")
        if (!continuous(left, a) || !continuous(right, b)) return Bank("changed")

        val views = listOf(base[0], a[2], b[2], a[4], b[4])
        if (!TrialMatcher.consistent(views.map { it.direct })) return Bank("anchor")
        return Bank("confirmed", views)
    }

    /** Check all three exposures against all five views of an already selected
     * identity. Masked evidence alone must never grant an angular comparison. */
    fun veto(probes: List<StudyView>, reference: List<StudyView>): String? {
        require(probes.size == 3 && reference.size == 5)
        val margin = TrialMatcher.SEPARATION
        val differences = DoubleArray(probes.size)
        var weak = true
        for ((index, p) in probes.withIndex()) {
            fun mean(a: StudyCue, b: StudyCue) = reference.sumOf {
                a.similarity(it, p) + b.similarity(it, p)
            } / (2 * reference.size)
            val interior = mean(StudyCue.OVAL, StudyCue.LIGHT)
            val partial = mean(StudyCue.EYE_PAIR, StudyCue.LOWER)
            if (interior !in -1.00001..1.00001 || partial !in -1.00001..1.00001) return "ambiguous"
            differences[index] = partial - interior
            weak = weak && interior < 0.75 - margin
        }
        if (weak && differences.all { it > 2 * margin }) return "unknown"
        return if (differences.average() > 2 * margin) "ambiguous" else null
    }
}
