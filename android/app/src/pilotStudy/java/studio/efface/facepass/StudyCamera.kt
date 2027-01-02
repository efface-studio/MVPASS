package studio.efface.facepass

import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.FaceDetector

/** One worker, no retained camera planes. The caller owns the models and the image.
 * No attendance, identity store, challenge completion, or security decision here.
 */
internal class StudyCamera(
    corroborated: Boolean = false, private val oblique: StudyOblique? = null
) {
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

    data class Alignment(val face: Face, val sample: StudyOblique.Sample, val compact: Boolean)

    private fun align(
        source: TrialPixels, width: Int, height: Int, detections: List<TrialDetection>,
        detector: FaceDetector, mesh: TrialLandmarks, enrolling: Boolean, sweep: Boolean = false
    ): Alignment {
        val index = foreground(detections.map { it.face }) ?: throw Retry(if (detections.isEmpty()) "none" else "crowd")
        val selected = detections[index]
        val face = selected.face
        require(!sweep || (enrolling && oblique != null))
        if (sweep && detections.size != 1) throw Retry("crowd")
        val profile = oblique?.takeIf {
            (!enrolling || sweep) && detections.size == 1 && kotlin.math.abs(face.yaw) in 30.0..53.0
        }
        return try {
            val sample = StudyOblique.capture(
                mesh, profile, source, width, height, face, selected.pitch, probe = !enrolling
            )
            inputs.aligned(source, width, height, sample.aligned, enrolling)
            Alignment(face, sample, false)
        } catch (issue: Retry) {
            if (issue.reason != "closer" || enrolling || detections.size != 1) throw issue
            val refined = StudyDetail.refined(detector, mesh, inputs, source, width, height, selected, profile)
            Alignment(face, refined, true)
        }
    }

    /** Geometry and quality diagnostics only. No embedding, comparison or live decision. */
    fun inspect(
        source: TrialPixels, width: Int, height: Int, detections: List<TrialDetection>,
        detector: FaceDetector, mesh: TrialLandmarks, sweep: Boolean
    ): Alignment = try {
        align(source, width, height, detections, detector, mesh, sweep, sweep)
    } finally {
        inputs.clear()
    }

    fun read(
        source: TrialPixels, width: Int, height: Int, detections: List<TrialDetection>,
        detector: FaceDetector, mesh: TrialLandmarks, models: TrialModels, enrolling: Boolean,
        sweep: Boolean = false
    ): Reading {
        try {
            val (face, sample, compact) = align(source, width, height, detections, detector, mesh, enrolling, sweep)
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
                face.center, face.width, compact, inputs.signature(), extra, sample.turn
            )
            inputs.presentation(source, width, height, face)
            return Reading(view, sample.resting, models.assess(inputs.bgr))
        } finally {
            low.fill(0f)
            flipped.fill(0f)
            inputs.clear()
        }
    }
}
