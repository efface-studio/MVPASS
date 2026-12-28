package studio.efface.facepass

import android.system.Os
import android.system.OsConstants
import androidx.test.platform.app.InstrumentationRegistry
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.face.FaceDetection
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File
import java.util.Locale

/** Pinned, public photos only. No UI, attendance client, live camera or database. */
class TrialInteropTest {
    @Test fun compareWithApplePipeline() {
        val name = InstrumentationRegistry.getArguments().getString("pair")
        assumeTrue(name != null)
        require(BuildConfig.DEBUG && checkNotNull(name).matches(Regex("pair-[a-f0-9]{16}")))
        val pipe = File(Replay.context.cacheDir, checkNotNull(name))
        check(OsConstants.S_ISFIFO(Os.lstat(pipe.path).st_mode))
        val files = listOf("portrait.jpg","check-in.webp","T1.jpg","F1.jpg","F2.jpg")
        val references = pipe.bufferedReader().use { reader ->
            files.map { file ->
                val line = checkNotNull(reader.readLine())
                check(line.startsWith("$file "))
                line.substringAfter(' ').takeUnless { it == "-" }?.let(Vector::decode)
            }
        }
        val inputs = TrialInputs()
        var paired = 0
        var consistent = 0
        FaceDetection.getClient(kioskDetectorOptions()).use { detector ->
            TrialLandmarks(Replay.context).use { mesh ->
                TrialModels(Replay.context).use { models ->
                    for ((i,file) in files.withIndex()) {
                        val reference = references[i] ?: continue
                        val image = Replay.upright(file)
                        try {
                            val pixels = IntArray(image.width*image.height)
                            image.getPixels(pixels,0,image.width,0,0,image.width,image.height)
                            val source = TrialPixels { x,y -> pixels[y*image.width+x] }
                            val results = Tasks.await(detector.process(Replay.input(image)))
                            val faces = results.map { it.toFace() }
                            val index = checkNotNull(foreground(faces))
                            val detail = mesh.measure(source,image.width,image.height,faces[index],
                                -results[index].headEulerAngleX.toDouble())
                            inputs.aligned(source,image.width,image.height,detail.face,true)
                            val probe = models.embed(inputs.rgb)
                            val score = probe.similarity(reference)
                            paired++
                            if (score >= TrialMatcher.REFERENCE) consistent++
                            Replay.report(String.format(Locale.ROOT,"PAIR %s cosine=%.4f",file,score))
                        } finally {
                            inputs.clear()
                            image.recycle()
                        }
                    }
                }
            }
        }
        Replay.report("PAIR paired=$paired consistent=$consistent total=" + files.size)
        assertTrue(paired >= 2 && paired == consistent)
    }
}
