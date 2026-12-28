package studio.efface.facepass

import android.media.MediaMetadataRetriever
import com.google.mlkit.vision.face.FaceDetection
import org.junit.Assert.assertTrue
import org.junit.Test

/** Offline diagnostic only. Direction counts are opportunities, not accepted verification attempts. */
class TrialTrajectoryTest {
    private class Tally {
        var detected = 0
        var extracted = 0
        var ready = 0
        var neutral: TrialPose? = null
        var relief = 0
        var hasDetail = 0
        var meshFront = 0
        var pitch = 0.0
        var other = 0.0
        var vertical = 0.0
        val directions = IntArray(4)
        val skips = mutableMapOf<String,Int>()
        fun skip(reason: String) { skips[reason] = (skips[reason] ?: 0) + 1 }
        fun observe(detail: TrialDetail) {
            val pose = detail.pose
            pitch += pose.pitch
            other += checkNotNull(pose.attitude).pitch
            vertical += pose.vertical
            if (pose.copy(attitude=null).restHint == null) meshFront++
            hasDetail++
            val hint = pose.restHint
            if (hint == null) {
                ready++
                neutral = neutral ?: pose
            } else skip(hint)
            val base = neutral ?: return
            for (angle in ViewAngle.entries.drop(1)) {
                if (pose.covers(angle,base,false)) directions[angle.ordinal-1]++
            }
            if (TrialRelief.between(base,pose,1) != null || TrialRelief.between(base,pose,-1) != null) relief++
        }
    }

    @Test fun publicMotion() {
        val inputs = TrialInputs()
        val edge = androidx.test.platform.app.InstrumentationRegistry.getArguments()
            .getString("limit")?.toInt() ?: 960
        var front = 0
        FaceDetection.getClient(kioskDetectorOptions()).use { detector ->
            TrialLandmarks(Replay.context).use { mesh ->
                TrialModels(Replay.context).use { models ->
                    for (file in listOf("scan.mp4","enroll.mp4","portrait-960.mp4")) {
                        Replay.runner.context.assets.openFd(file).use { stream ->
                            val reader = MediaMetadataRetriever()
                            try {
                                reader.setDataSource(stream.fileDescriptor,stream.startOffset,stream.length)
                                val frames = checkNotNull(reader.extractMetadata(
                                    MediaMetadataRetriever.METADATA_KEY_VIDEO_FRAME_COUNT)).toInt()
                                val width = checkNotNull(reader.extractMetadata(
                                    MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)).toInt()
                                val height = checkNotNull(reader.extractMetadata(
                                    MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)).toInt()
                                val source = CameraFixture(width,height)
                                val locator = TrialLocator(width,height,edge)
                                val reports = if (locator.reduced) mapOf("reduced" to Tally())
                                    else mapOf("native" to Tally())
                                for (i in 0 until frames step 3) {
                                    val batch = reader.getFramesAtIndex(i,minOf(3,frames-i))
                                    require(batch.size == minOf(3,frames-i))
                                    for (frame in batch) {
                                        try { source.update(frame) } finally { frame.recycle() }
                                        for ((name,stats) in reports) {
                                            val found = detector.locate(source.input(),source.source,
                                                if (name == "native") null else locator)
                                            val winner = foreground(found.map { it.face }) ?: continue
                                            stats.detected++
                                            try {
                                                val hit = found[winner]
                                                val detail = mesh.measure(source.source,width,height,hit.face,hit.pitch)
                                                stats.observe(detail)
                                                inputs.aligned(source.source,width,height,detail.face,true)
                                                models.embed(inputs.rgb)
                                                stats.extracted++
                                            } catch (e: Retry) {
                                                if (e.reason == "model") throw e
                                                stats.skip(e.reason)
                                            } finally {
                                                inputs.clear()
                                            }
                                        }
                                    }
                                }
                                for ((name,stats) in reports) {
                                    front += stats.ready
                                    Replay.report("TRACK $file $width x $height $name n=$frames found=${stats.detected} " +
                                        "mesh=${stats.hasDetail} embedded=${stats.extracted} front=${stats.ready} " +
                                        "LRUD=${stats.directions.joinToString(",")} relief=${stats.relief}")
                                    Replay.report("SKIPS $file $name " + stats.skips)
                                    Replay.report("ANGLE $file $name cornersOnly=${stats.meshFront} pitch=${stats.pitch/stats.hasDetail} " +
                                        "meshPitch=${stats.other/stats.hasDetail} nose=${stats.vertical/stats.hasDetail}")
                                }
                            } finally { reader.release() }
                        }
                    }
                }
            }
        }
        assertTrue(front > 0)
    }
}
