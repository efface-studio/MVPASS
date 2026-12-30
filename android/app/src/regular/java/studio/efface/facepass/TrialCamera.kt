package studio.efface.facepass

import android.content.Context
import androidx.camera.core.ImageProxy
import com.google.mlkit.vision.face.FaceDetector

@Suppress("UNUSED_PARAMETER")
internal class TrialWeights(context: Context) : AutoCloseable {
    init { error("RGB pilot unavailable") }
    override fun close() = Unit
}

// The standard build has no trial model, runtime, or alternative local identity path.
@Suppress("UNUSED_PARAMETER")
internal class TrialCamera(context: Context, enrolling: Boolean, gallery: List<List<Vector>>,
                           detector: FaceDetector, shared: TrialWeights? = null) : AutoCloseable {
    init { error("RGB pilot unavailable") }
    fun analyze(proxy: ImageProxy, nowMs: Long): TrialUpdate = error("RGB pilot unavailable")
    fun interrupted() = Unit
    override fun close() = Unit
}
