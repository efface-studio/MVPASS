package studio.efface.facepass

/** Same SFace pilot operating point as iOS LocalMatch. Not a signed access-control profile. */
internal object TrialMatcher {
    const val REFERENCE = 0.363
    const val SEPARATION = 0.05

    private fun valid(views: List<Vector>) = views.size == 3 || views.size == 5

    fun consistent(views: List<Vector>): Boolean {
        if (!valid(views)) return false
        val front = views.first()
        if (views.any { front.similarity(it) < REFERENCE }) return false
        return views.size == 3 || unsupported(views).isEmpty()
    }

    fun unsupported(views: List<Vector>): List<Int> = views.indices.filter { i ->
        views.indices.count { j -> i != j && views[i].similarity(views[j]) >= REFERENCE } < 2
    }

    fun overlaps(views: List<Vector>, gallery: List<List<Vector>>): Boolean = gallery.any { records ->
        !valid(records) || views.any { v -> records.any { v.similarity(it) >= REFERENCE } }
    }

    private class Scores {
        var peak = -1.0
        var majority = -1.0

        fun compare(probe: Vector, views: List<Vector>) {
            var best = -1.0
            var second = -1.0
            var third = -1.0
            for (view in views) {
                val value = probe.similarity(view)
                when {
                    value > best -> { third = second; second = best; best = value }
                    value > second -> { third = second; second = value }
                    value > third -> third = value
                }
            }
            peak = best
            majority = if (views.size == 3) second else third
        }
    }

    data class Result(val reason: String, val index: Int? = null)

    fun identify(probes: List<Vector>, gallery: List<List<Vector>>): Result {
        if (probes.size != 3 || !consistent(probes) || probes[1].similarity(probes[2]) < REFERENCE)
            return Result("changed")
        if (gallery.isEmpty() || gallery.size > 32 || !gallery.all(::valid)) return Result("unknown")
        var selected: Int? = null
        val score = Scores()
        for (probe in probes) {
            var winner: Int? = null
            var evidence = -1.0
            var runnerUp = -1.0
            for (i in gallery.indices) {
                score.compare(probe, gallery[i])
                if (score.peak < REFERENCE) {
                    runnerUp = maxOf(runnerUp, score.peak)
                    continue
                }
                if (score.majority < REFERENCE || winner != null) return Result("ambiguous")
                winner = i
                evidence = score.majority
            }
            if (winner == null) return Result("unknown")
            if (evidence - runnerUp < SEPARATION) return Result("ambiguous")
            if (selected != null && selected != winner) return Result("changed")
            selected = winner
        }
        return Result("match", selected)
    }

    // A single overlap is reason to wait, not proof of prior enrollment.
    fun alreadyEnrolled(fronts: List<Vector>, gallery: List<List<Vector>>): Boolean {
        val views = gallery[identify(fronts, gallery).index ?: return false]
        val score = Scores()
        return fronts.all {
            score.compare(it, views)
            it.similarity(views.first()) >= REFERENCE && score.majority >= REFERENCE + SEPARATION
        }
    }
}
