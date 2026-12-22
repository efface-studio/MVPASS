package studio.efface.facepass

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.*
import android.os.Bundle
import android.os.SystemClock
import android.text.InputType
import android.util.AttributeSet
import android.view.*
import android.widget.*
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.*
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.core.graphics.toColorInt
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.FaceDetection
import com.google.mlkit.vision.face.FaceDetectorOptions
import com.google.mlkit.vision.face.FaceLandmark
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class GuideView(context: Context, attrs: AttributeSet): View(context,attrs) {
    private val pen = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 3 * resources.displayMetrics.density
        color = Color.WHITE
        strokeCap = Paint.Cap.ROUND
    }
    private val bounds = RectF()
    fun tint(color: Int) { pen.color = color; invalidate() }
    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val r = minOf(width*0.34f,height*0.32f)
        bounds.set(width/2f-r,height/2f-r*1.24f,width/2f+r,height/2f+r*1.24f)
        for (a in listOf(18,108,198,288)) canvas.drawArc(bounds,a.toFloat(),54f,false,pen)
    }
}

private fun com.google.mlkit.vision.face.Face.toFace(): Face {
    fun landmark(type: Int) = getLandmark(type)?.position?.let { Point(it.x.toDouble(),it.y.toDouble()) }
    val eyes = listOfNotNull(landmark(FaceLandmark.LEFT_EYE),landmark(FaceLandmark.RIGHT_EYE)).sortedBy { it.x }
    val mouth = listOfNotNull(landmark(FaceLandmark.MOUTH_LEFT),landmark(FaceLandmark.MOUTH_RIGHT)).sortedBy { it.x }
    val marks = eyes + listOfNotNull(landmark(FaceLandmark.NOSE_BASE)) + mouth
    return Face(Point(boundingBox.exactCenterX().toDouble(),boundingBox.exactCenterY().toDouble()),
        boundingBox.width().toDouble(),headEulerAngleY.toDouble(),marks)
}

@SuppressLint("SetTextI18n")
class MainActivity: ComponentActivity() {
    private val worker = Executors.newSingleThreadScheduledExecutor()
    private val detector = FaceDetection.getClient(FaceDetectorOptions.Builder()
        .setLandmarkMode(FaceDetectorOptions.LANDMARK_MODE_ALL)
        .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_FAST).build())
    private lateinit var station: Station
    private lateinit var preview: PreviewView
    private var paired = false
    private var camera: ProcessCameraProvider? = null
    private var lastFrame = 0L
    private var cameraError = false
    @Volatile private var visible = false
    private val permission = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        if (it) startCamera() else cameraFailure()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or WindowManager.LayoutParams.FLAG_SECURE)
        setContentView(R.layout.activity_main)
        preview = findViewById(R.id.preview)
        station = Station(applicationContext) { screen -> runOnUiThread { render(screen) } }
        findViewById<Button>(R.id.setup).setOnClickListener { setup() }
        worker.scheduleWithFixedDelay({ if (visible) station.sync() },45,45,TimeUnit.SECONDS)
    }

    override fun onStart() {
        super.onStart()
        visible = true
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            startCamera()
        } else permission.launch(Manifest.permission.CAMERA)
        worker.execute { station.sync() }
    }

    private fun startCamera() {
        val task = ProcessCameraProvider.getInstance(this)
        task.addListener({
            if (!visible) return@addListener
            try {
                val provider = task.get()
                camera = provider
                provider.unbindAll()
                val feed = Preview.Builder().build().also { it.surfaceProvider = preview.surfaceProvider }
                val analysis = ImageAnalysis.Builder()
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
                analysis.setAnalyzer(worker,::analyze)
                val bound = provider.bindToLifecycle(this,CameraSelector.DEFAULT_FRONT_CAMERA,feed,analysis)
                bound.cameraInfo.cameraState.observe(this) { state ->
                    if (state.error != null) cameraFailure()
                    else if (state.type == CameraState.Type.OPEN) {
                        val recovering = cameraError
                        cameraError = false
                        worker.execute { station.cameraReady = true; if (recovering) station.sync() }
                    }
                }
            } catch (_: Exception) { cameraFailure() }
        },ContextCompat.getMainExecutor(this))
    }

    private fun cameraFailure() {
        cameraError = true
        worker.execute { station.cameraReady = false; station.resetCapture() }
        findViewById<TextView>(R.id.message).text = "카메라를 확인해 주세요"
        findViewById<TextView>(R.id.hint).text = "연결 상태와 카메라 권한을 확인한 뒤 다시 시도해 주세요"
        findViewById<Button>(R.id.setup).text = "다시 시도"
    }

    private fun analyze(proxy: ImageProxy) {
        var source: Bitmap? = null
        var upright: Bitmap? = null
        try {
            val time = SystemClock.elapsedRealtime()
            if (!visible || time-lastFrame < 70 || !station.needsFrame()) return
            lastFrame = time
            source = proxy.toBitmap()
            val rotation = proxy.imageInfo.rotationDegrees
            upright = if (rotation == 0) source else Bitmap.createBitmap(source,0,0,source.width,source.height,
                Matrix().apply { postRotate(rotation.toFloat()) },false)
            val faces = Tasks.await(detector.process(InputImage.fromBitmap(upright,0))).map { it.toFace() }
            if (!visible || SystemClock.elapsedRealtime()-time > 1500) { station.resetCapture(); return }
            val w = upright.width
            val h = upright.height
            val pixels = IntArray(w*h)
            if (faces.size == 1) upright.getPixels(pixels,0,w,0,0,w,h)
            try { station.frame(faces,RgbFrame(w,h,pixels),time) } finally { pixels.fill(0) }
        } catch (_: Exception) {
            if (visible) runOnUiThread { cameraFailure() }
        } finally {
            upright?.recycle()
            if (source !== upright) source?.recycle()
            proxy.close()
        }
    }

    private fun setup() {
        if (cameraError) {
            if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) startCamera()
            else permission.launch(Manifest.permission.CAMERA)
            return
        }
        val input = EditText(this).apply {
            inputType = if (paired) InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
                else InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
            hint = if (paired) "직원 등록 코드 10자리" else "관리자가 발급한 연결 정보"
        }
        val dialog = AlertDialog.Builder(this).setTitle(if (paired) "직원 얼굴 등록" else "단말 연결")
            .setView(input).setNegativeButton("취소",null).setPositiveButton("확인") { _,_ ->
                val raw = input.text.toString().trim()
                input.text.clear()
                worker.execute { station.connect(raw) }
            }.create()
        dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        dialog.show()
    }

    private fun render(screen: Screen) {
        if (isDestroyed) return
        paired = screen.paired
        findViewById<TextView>(R.id.network).text = if (screen.online) "네트워크 연결됨" else "오프라인"
        findViewById<TextView>(R.id.state).text = when (screen.state) {
            "ready" -> "단말 정상"; "blocked" -> "단말 정지"; "pending" -> "검증 대기"
            "sync_error" -> "동기화 오류"; else -> "단말 미등록"
        }
        if (cameraError) return
        findViewById<Button>(R.id.setup).text = if (paired) "얼굴 등록" else "단말 연결"
        val message = when (screen.message) {
            "unpaired" -> "단말을 연결해 주세요"
            "pending" -> "단말 검증을 기다리고 있습니다"
            "blocked" -> "사용이 중지된 단말입니다"
            "wiped" -> "단말 데이터를 폐기했습니다"
            "allow" -> "출입이 승인되었습니다"
            "scanning" -> "확인하고 있습니다"
            "absent", "center" -> "화면 중앙에 얼굴을 맞춰 주세요"
            "closer" -> "조금 더 가까이 와 주세요"
            "farther" -> "한 걸음 물러나 주세요"
            "blur", "landmarks" -> "얼굴이 선명하게 보이도록 해 주세요"
            "multiple" -> "한 분씩 서 주세요"
            "light" -> "얼굴에 빛이 고르게 들도록 해 주세요"
            "left" -> "얼굴을 왼쪽으로 살짝 돌려 주세요"
            "right" -> "얼굴을 오른쪽으로 살짝 돌려 주세요"
            "front" -> "정면을 바라봐 주세요"
            "ticket" -> "등록 코드를 확인해 주세요"
            "enrolled" -> "얼굴 등록이 완료되었습니다"
            "unknown" -> "등록 정보를 찾지 못했습니다"
            "forbidden" -> "출입 권한이 없습니다"
            "thermal" -> "단말을 식히고 있습니다"
            "offline" -> "네트워크 연결을 확인해 주세요"
            "expired" -> "권한 정보를 갱신해야 합니다"
            "sync_error" -> "동기화할 수 없습니다"
            "pair_error" -> "단말을 연결할 수 없습니다"
            else -> "얼굴을 확인하지 못했습니다"
        }
        val color = when (screen.message) {
            "allow", "enrolled" -> "#6EF0CF"
            "forbidden","unknown","spoof","ambiguous","sync_error","expired","blocked" -> "#FFB199"
            else -> "#F6FBFF"
        }
        findViewById<TextView>(R.id.message).apply { text = message; setTextColor(color.toColorInt()) }
        findViewById<GuideView>(R.id.guide).tint(color.toColorInt())
        findViewById<TextView>(R.id.hint).text = when (screen.message) {
            "allow" -> LocalTime.now().format(DateTimeFormatter.ofPattern("HH:mm:ss"))
            "absent","center","scanning","front","left","right" -> getString(R.string.privacy)
            "unknown","ambiguous","spoof","inconsistent" -> "다시 시도하거나 다른 출입 수단을 이용해 주세요"
            else -> "도움이 필요하면 관리자에게 문의해 주세요"
        }
    }

    override fun onStop() {
        visible = false
        camera?.unbindAll()
        worker.execute { station.resetCapture() }
        super.onStop()
    }

    override fun onDestroy() {
        worker.execute { detector.close(); station.close() }
        worker.shutdown()
        super.onDestroy()
    }
}
