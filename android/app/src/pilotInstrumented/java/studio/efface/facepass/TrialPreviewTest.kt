package studio.efface.facepass

import android.content.Intent
import com.google.mlkit.vision.face.FaceDetection
import android.os.Build
import android.os.SystemClock
import android.view.ViewGroup
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.test.platform.app.InstrumentationRegistry
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

/** Opt in only on the disposable AVD using its built-in artificial camera. */
class TrialPreviewTest {
    @Test fun frontCameraDeliversSupportedUprightFrames() {
        assumeTrue(InstrumentationRegistry.getArguments().getString("emulated") == "yes" &&
            Build.HARDWARE == "ranchu")
        val context = Replay.context
        check(FaceCamera.supportsTrial(context))
        val activity = Replay.runner.startActivitySync(Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as MainActivity
        val provider = ProcessCameraProvider.getInstance(context).get(10,TimeUnit.SECONDS)
        val executor = Executors.newSingleThreadExecutor()
        val error = AtomicReference<Throwable?>()
        val frames = CountDownLatch(20)
        val input = ImageAnalysis.Builder().setResolutionSelector(FaceCamera.trialResolution())
            .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
        val detector = FaceDetection.getClient(kioskDetectorOptions())
        val engine = executor.submit<TrialCamera> { TrialCamera(context, true, emptyList(), detector) }.get(15,TimeUnit.SECONDS)
        val shapes = mutableSetOf<String>()
        var last = -1L
        var preview: Preview? = null
        try {
            input.setAnalyzer(executor) { proxy ->
                try {
                    if (frames.count == 0L) return@setAnalyzer
                    val t = proxy.imageInfo.timestamp
                    check(t > last)
                    last = t
                    val rotation = proxy.imageInfo.rotationDegrees
                    check(rotation in listOf(0,90,180,270))
                    check(TrialFormat.supports(proxy.width,proxy.height))
                    shapes.add("${proxy.width}x${proxy.height}@$rotation")
                    val response = engine.analyze(proxy,SystemClock.elapsedRealtime())
                    check(response.match == null && response.samples.isEmpty())
                    frames.countDown()
                } catch (failure: Throwable) {
                    error.compareAndSet(null,failure)
                    while (frames.count != 0L) frames.countDown()
                } finally { proxy.close() }
            }
            Replay.runner.runOnMainSync {
                val view = PreviewView(activity)
                activity.addContentView(view, ViewGroup.LayoutParams(-1,-1))
                val feed = Preview.Builder().setResolutionSelector(FaceCamera.resolution()).build()
                preview = feed
                feed.surfaceProvider = view.surfaceProvider
                provider.bindToLifecycle(activity,CameraSelector.DEFAULT_FRONT_CAMERA,feed,input)
            }
            assertTrue("20 virtual CameraX frames did not arrive",frames.await(30,TimeUnit.SECONDS))
            error.get()?.let { throw it }
            Replay.report("PREVIEW frames=20 geometry=$shapes completion=0")
        } finally {
            Replay.runner.runOnMainSync {
                input.clearAnalyzer()
                provider.unbind(input)
                preview?.let { provider.unbind(it) }
                activity.finish()
            }
            executor.submit { try { engine.close() } finally { detector.close() } }.get(10,TimeUnit.SECONDS)
            executor.shutdown()
        }
    }
}
