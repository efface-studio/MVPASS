package studio.efface.facepass

import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.FaceDetector

/** One worker, no retained camera planes. The caller owns the models and the image.
 * No attendance, identity store, challenge completion, or security decision here.
 */
internal class StudyCamera(corroborated: Boolean = false) {
    private val regions = if (corroborated) StudyRegionSampler() else null
    private val inputs = TrialInputs()
    private val flipped = FloatArray(PIXELS)
    private val low = FloatArray(PIXELS)
    private val filter = StudyBand()

    private fun reflection(source: FloatArray, models: TrialModels): Vector {
        for (row in 0 until SIDE * 3) for (x in 0 until SIDE) {
            flipped[row * SIDE + x] = source[(row + 1) * SIDE - 1 - x]
        }
        return models.embed(flipped)
    }

    data class Reading(val view: StudyView, val resting: Boolean, val presentation: Float)

    fun locate(
        detector: FaceDetector, input: InputImage, source: TrialPixels, locator: TrialLocator?
    ): List<TrialDetection> {
        val primary = detector.locate(input, source, locator)
        // A second full-field pass uses original pixels only if the short pass found nobody.
        return if (primary.isEmpty() && locator?.reduced == true) detector.locate(input, source, null)
            else primary
    }

    fun read(
        source: TrialPixels, width: Int, height: Int, detections: List<TrialDetection>,
        detector: FaceDetector, mesh: TrialLandmarks, models: TrialModels, enrolling: Boolean
    ): Reading {
        val index = foreground(detections.map { it.face }) ?: throw Retry(if (detections.isEmpty()) "none" else "crowd")
        val selected = detections[index]
        val face = selected.face
        try {
            var compact = false
            val pose = try {
                val detail = mesh.measure(source, width, height, face, selected.pitch)
                inputs.aligned(source, width, height, detail.face, enrolling)
                detail.pose
            } catch (issue: Retry) {
                if (issue.reason != "closer" || enrolling || detections.size != 1) throw issue
                compact = true
                StudyDetail.refined(detector, mesh, inputs, source, width, height, selected)
            }
            // Reflections and the fixed low-pass filter commute. One filter pass suffices.
            filter.lowPass(inputs.rgb, low)
            val normal = models.embed(inputs.rgb)
            val mirrored = reflection(inputs.rgb, models)
            val band = models.embed(low)
            val bandMirror = reflection(low, models)
            val extra = regions?.measure(low, models::embed)
            filter.attenuateEyes(low)
            val view = StudyView(
                normal, mirrored, band, bandMirror, models.embed(low), reflection(low, models),
                face.center, face.width, compact, inputs.signature(), extra
            )
            inputs.presentation(source, width, height, face)
            return Reading(view, pose.restHint == null, models.assess(inputs.bgr))
        } finally {
            low.fill(0f)
            flipped.fill(0f)
            inputs.clear()
        }
    }
}
