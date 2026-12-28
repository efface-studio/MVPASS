package studio.efface.facepass

import android.content.Context
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.CaptureResult
import android.hardware.camera2.TotalCaptureResult
import android.util.Range
import android.util.Size
import androidx.camera.camera2.interop.Camera2CameraInfo
import androidx.camera.camera2.interop.Camera2Interop
import androidx.camera.camera2.interop.ExperimentalCamera2Interop
import androidx.camera.core.CameraInfo
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy

@androidx.annotation.OptIn(ExperimentalCamera2Interop::class)
internal object FaceCamera {
    val fhd = Size(FaceStream.WIDTH,FaceStream.HEIGHT)

    fun resolution(): ResolutionSelector = ResolutionSelector.Builder()
        .setAspectRatioStrategy(AspectRatioStrategy.RATIO_16_9_FALLBACK_AUTO_STRATEGY)
        .setResolutionStrategy(ResolutionStrategy(fhd,
            ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER))
        .build()

    fun trialResolution(): ResolutionSelector = ResolutionSelector.Builder()
        .setResolutionStrategy(ResolutionStrategy(fhd,
            ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER))
        .setResolutionFilter { sizes, _ ->
            sizes.filter { TrialFormat.supports(it.width,it.height) }
                .sortedBy { TrialFormat.rank(it.width,it.height) }
        }.build()

    fun supportsTrial(context: Context): Boolean = try {
        val manager = context.getSystemService(CameraManager::class.java)
        manager.cameraIdList.any { id ->
            val info = manager.getCameraCharacteristics(id)
            info.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_FRONT &&
                info.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
                    ?.getOutputSizes(ImageFormat.YUV_420_888)
                    ?.any { TrialFormat.supports(it.width,it.height) } == true
        }
    } catch (_: Exception) { false }

    fun rate(info: CameraInfo): Range<Int>? = runCatching {
        val map = Camera2CameraInfo.from(info).getCameraCharacteristic(
            CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP) ?: return null
        val streams = listOf(ImageFormat.YUV_420_888,ImageFormat.PRIVATE)
        val durations = streams.map { format ->
            if (map.getOutputSizes(format)?.contains(fhd) != true) return null
            map.getOutputMinFrameDuration(format,fhd).also { if (it <= 0) return null }
        }
        FaceStream.choose(info.supportedFrameRateRanges.map { it.lower..it.upper },durations.max())
            ?.let { Range(it.first,it.last) }
    }.getOrNull()

    fun observe(builder: Preview.Builder, meter: FaceStreamMeter) {
        Camera2Interop.Extender(builder).setSessionCaptureCallback(
            object: CameraCaptureSession.CaptureCallback() {
                override fun onCaptureCompleted(session: CameraCaptureSession, request: CaptureRequest,
                                                result: TotalCaptureResult) {
                    result.get(CaptureResult.SENSOR_TIMESTAMP)?.let(meter::captured)
                }
            })
    }
}
