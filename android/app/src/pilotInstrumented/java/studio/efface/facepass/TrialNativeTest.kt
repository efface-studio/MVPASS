package studio.efface.facepass

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Bundle
import androidx.test.platform.app.InstrumentationRegistry
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.FaceDetection
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale

internal object Replay {
    val runner get() = InstrumentationRegistry.getInstrumentation()
    val context get() = runner.targetContext
    fun report(line: String) {
        runner.sendStatus(0, Bundle().apply { putString("stream", "\nEVIDENCE $line\n") })
    }
    fun image(name: String): Bitmap = runner.context.assets.open(name).use {
        checkNotNull(BitmapFactory.decodeStream(it))
    }
    // The upstream three samples contain a sideways subject. CameraX normally
    // supplies this correction via rotationDegrees rather than bitmap EXIF.
    fun upright(name: String): Bitmap {
        val raw = image(name)
        if (name !in setOf("T1.jpg", "F1.jpg", "F2.jpg")) return raw
        return Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height,
            android.graphics.Matrix().apply { postRotate(90f) }, false).also { raw.recycle() }
    }
    fun input(bitmap: Bitmap) = InputImage.fromBitmap(bitmap, 0)
}

class TrialNativeTest {
    @Test fun yawAndNoseMotionChangeTogetherWhenMirrored() {
        TrialLandmarks(Replay.context).use { mesh ->
            FaceDetection.getClient(kioskDetectorOptions()).use { detector ->
                for (name in listOf("T1.jpg", "F1.jpg")) {
                    val original = Replay.upright(name)
                    val flipped = Bitmap.createBitmap(original, 0, 0, original.width, original.height,
                        android.graphics.Matrix().apply { setScale(-1f, 1f) }, false)
                    try {
                        val poses = listOf(original, flipped).map { image ->
                            val hit = Tasks.await(detector.process(Replay.input(image))).single()
                            val src = TrialPixels { x, y -> image.getPixel(x, y) }
                            mesh.measure(src, image.width, image.height, hit.toFace(),
                                -hit.headEulerAngleX.toDouble()).pose
                        }
                        for (pose in poses) {
                            val angle = checkNotNull(pose.attitude)
                            Replay.report(String.format(Locale.ROOT, "YAW %s nose=%.3f MLKit=%.2f mesh=%.2f",
                                name, pose.offset, pose.yaw, angle.yaw))
                            assertTrue(pose.frontHint != null)
                            assertTrue(pose.offset * pose.yaw < 0 && pose.offset * angle.yaw < 0)
                            assertTrue(kotlin.math.abs(pose.yaw - angle.yaw) <= 12)
                        }
                        assertTrue(poses.first().offset * poses.last().offset < 0)
                    } finally {
                        flipped.recycle()
                        original.recycle()
                    }
                }
            }
        }
    }

    @Test fun sameModelsAndCrops() {
        val samples = TrialInputs()
        var extracted = 0
        val failures = mutableListOf<String>()
        TrialModels(Replay.context).use { models ->
            TrialLandmarks(Replay.context).use { mesh ->
                FaceDetection.getClient(kioskDetectorOptions()).use { detector ->
                    for (file in listOf("T1.jpg", "F1.jpg", "F2.jpg", "portrait.jpg", "check-in.webp")) {
                        val image = Replay.upright(file)
                        try {
                            val source = TrialPixels { x, y -> image.getPixel(x, y) }
                            val detections = Tasks.await(detector.process(Replay.input(image)))
                            val faces = detections.map { it.toFace() }
                            val i = checkNotNull(foreground(faces)) { "No subject: $file" }
                            val face = faces[i]
                            samples.presentation(source, image.width, image.height, face)
                            val pad = models.assess(samples.bgr)
                            val note = String.format(Locale.ROOT, "%s w=%.0f pad=%.4f", file, face.width, pad)
                            try {
                                val detail = mesh.measure(source, image.width, image.height, face,
                                    -detections[i].headEulerAngleX.toDouble())
                                samples.aligned(source, image.width, image.height, detail.face, true)
                                val a = models.embed(samples.rgb)
                                val b = models.embed(samples.rgb)
                                assertTrue(a.similarity(b) > 0.999)
                                extracted++
                                Replay.report("$note feature=true rest=" + (detail.pose.restHint == null))
                            } catch (e: Retry) {
                                Replay.report("$note rejected=" + e.reason + " in " + e.stackTrace.first() +
                                    " MLmarks=" + face.marks.size)
                            }
                            if (file.startsWith("F") && pad >= 0.5) failures.add(file)
                            if (file.startsWith("T") && pad <= 0.8) failures.add(file)
                        } finally {
                            image.recycle()
                            samples.clear()
                        }
                    }
                }
            }
        }
        assertTrue(failures.toString(), failures.isEmpty())
        assertTrue(extracted == 5)
    }

}
