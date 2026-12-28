package studio.efface.facepass

import android.app.Activity
import android.app.Instrumentation
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.os.Bundle
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.FaceDetection

/** R8 sees and rewrites both sides of the test. No test runner inside the distribution APK. */
class ModelSmoke : Instrumentation() {
    override fun onCreate(arguments: Bundle?) {
        super.onCreate(arguments)
        start()
    }

    override fun onStart() {
        val result = runCatching {
            val ctx = targetContext
            check(ctx.packageName.endsWith(".rgbsmoke"))
            val samples = TrialInputs()
            FaceDetection.getClient(kioskDetectorOptions()).use { detector ->
                TrialModels(ctx).use { models ->
                    TrialLandmarks(ctx).use { mesh ->
                        for (name in listOf("T1.jpg","F1.jpg","F2.jpg")) {
                            val raw = ctx.assets.open(name).use { checkNotNull(BitmapFactory.decodeStream(it)) }
                            val image = Bitmap.createBitmap(raw,0,0,raw.width,raw.height,
                                Matrix().apply { postRotate(90f) },false)
                            raw.recycle()
                            try {
                                val w = image.width
                                val h = image.height
                                val pixels = IntArray(w*h)
                                image.getPixels(pixels,0,w,0,0,w,h)
                                val source = TrialPixels { x,y -> pixels[y*w+x] }
                                val found = detector.locate(InputImage.fromBitmap(image,0),source,null)
                                val selected = checkNotNull(foreground(found.map { it.face }))
                                val detection = found[selected]
                                val detail = mesh.measure(source,w,h,detection.face,detection.pitch)
                                samples.aligned(source,w,h,detail.face,true)
                                val vector = models.embed(samples.rgb)
                                check(vector.similarity(Vector.decode(vector.encode())) > 0.999)
                                samples.presentation(source,w,h,detection.face)
                                val score = models.assess(samples.bgr)
                                check(if (name == "T1.jpg") score > 0.8 else score < 0.5)
                            } finally {
                                samples.clear()
                                image.recycle()
                            }
                        }
                    }
                }
            }
        }
        val detail = result.exceptionOrNull()
        val status = if (detail == null) "PASS: detector mesh embedding PAD" else
            "FAIL: " + detail.stackTraceToString().take(1700)
        finish(if (detail == null) Activity.RESULT_OK else Activity.RESULT_CANCELED,
            Bundle().apply { putString("status",status) })
    }
}
