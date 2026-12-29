package studio.efface.facepass

import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.FaceDetector

/** One worker, no retained camera planes. The caller owns the models and the image.
 * No attendance, identity store, challenge completion, or security decision here.
 */
internal class StudyCamera {
    private val inputs = TrialInputs()
    private val flipped = FloatArray(PIXELS)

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
            val direct = models.embed(inputs.rgb)
            // SFace's input layout on Android is planar (CHW).
            for (row in 0 until SIDE * 3) for (x in 0 until SIDE) {
                flipped[row * SIDE + x] = inputs.rgb[(row + 1) * SIDE - 1 - x]
            }
            val view = StudyView(direct, models.embed(flipped), face.center, face.width,
                compact, inputs.signature())
            inputs.presentation(source, width, height, face)
            return Reading(view, pose.restHint == null, models.assess(inputs.bgr))
        } finally {
            flipped.fill(0f)
            inputs.clear()
        }
    }
}
