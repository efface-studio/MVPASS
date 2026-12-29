package studio.efface.facepass

import android.os.SystemClock
import com.google.mlkit.vision.face.FaceDetector
import java.io.Writer

/** Unmodified camera state machine. No simulated answer to a live challenge. */
internal class HeadClip {
    private val decoder = HeadInput()

    fun replay(
        batch: List<HeadFrame>, source: String, roster: HeadRoster, detector: FaceDetector, out: Writer
    ) {
        val first = batch.first()
        val enrolling = first.task == "enroll"
        val before = roster.labels
        var outcome = "unfinished"
        var identity = "-"
        var last = 0L
        TrialCamera(Replay.context, enrolling, roster.records, detector).use { camera ->
            for (frame in batch) {
                val buffer = decoder.decode(frame)
                val started = SystemClock.elapsedRealtimeNanos()
                val update = camera.process(
                    buffer.input(), buffer.source, buffer.w, buffer.h, frame.ms + 1000
                )
                val elapsed = (SystemClock.elapsedRealtimeNanos() - started) / 1e6
                last = frame.ms
                check(update.failure != "model")
                val front = update.progress.firstOrNull() ?: -1
                val percent = if (update.progress.isEmpty()) -1 else update.progress.sum() / update.progress.size
                out.evidence("T", first.dir.name, frame.key, "rgb", source, last, update.boxes.size,
                    front, percent, "-", update.message, decimal(elapsed))
                when {
                    update.failure != null -> outcome = update.failure
                    update.samples.isNotEmpty() -> {
                        check(enrolling)
                        outcome = roster.register(first.subject, update.samples)
                        check(outcome == "registered")
                    }
                    update.match != null -> {
                        check(!enrolling)
                        identity = roster.ids[update.match]
                        outcome = "match"
                    }
                    else -> continue
                }
                break
            }
        }
        out.evidence("M", first.dir.name, first.visit, "rgb", source, before, outcome,
            identity, last, roster.labels)
        out.flush()
    }
}
