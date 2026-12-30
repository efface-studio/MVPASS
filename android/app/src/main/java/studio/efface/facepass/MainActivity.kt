package studio.efface.facepass

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.*
import android.os.Bundle
import android.os.SystemClock
import android.util.Range
import android.view.*
import android.widget.*
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.*
import androidx.camera.core.Camera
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
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

// Tracking stays disabled so only the detector weights are shared across visits.
internal fun kioskDetectorOptions(): FaceDetectorOptions = FaceDetectorOptions.Builder()
    .setMinFaceSize(0.02f)
    .setLandmarkMode(FaceDetectorOptions.LANDMARK_MODE_ALL)
    .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_FAST).build()

internal fun com.google.mlkit.vision.face.Face.toFace(): Face {
    fun landmark(type: Int) = getLandmark(type)?.position?.let { Point(it.x.toDouble(),it.y.toDouble()) }
    val eyes = listOfNotNull(landmark(FaceLandmark.LEFT_EYE),landmark(FaceLandmark.RIGHT_EYE)).sortedBy { it.x }
    val mouth = listOfNotNull(landmark(FaceLandmark.MOUTH_LEFT),landmark(FaceLandmark.MOUTH_RIGHT)).sortedBy { it.x }
    val marks = eyes + listOfNotNull(landmark(FaceLandmark.NOSE_BASE)) + mouth
    return Face(Point(boundingBox.exactCenterX().toDouble(),boundingBox.exactCenterY().toDouble()),
        boundingBox.width().toDouble(),subjectYaw(headEulerAngleY.toDouble()),marks,boundingBox.height().toDouble())
}

@SuppressLint("SetTextI18n")
@androidx.annotation.OptIn(androidx.camera.core.ExperimentalGetImage::class)
class MainActivity: ComponentActivity() {
    private val worker = Executors.newSingleThreadScheduledExecutor()
    private val detector = FaceDetection.getClient(kioskDetectorOptions())
    private val scanner = MemberScanner()
    private lateinit var home: TerminalHome
    private var wantsCamera = false
    private var faceMode = false
    @Volatile private var cameraEpoch = 0L
    private lateinit var station: Station
    private var installation: android.app.Dialog?=null
    private var lastTouch=SystemClock.elapsedRealtime()

    override fun onUserInteraction() {
        super.onUserInteraction()
        lastTouch=SystemClock.elapsedRealtime()
        if (::home.isInitialized) home.onInteraction()
    }

    private fun canRefresh() = visible && !isDestroyed && installation==null &&
        panel?.showing!=true && home.idle && hasWindowFocus()

    private fun installationScreen(active:Boolean) {
        installation?.dismiss()
        installation=null
        if (!active || !visible || isDestroyed) return
        installation=android.app.Dialog(this).apply {
            requestWindowFeature(android.view.Window.FEATURE_NO_TITLE)
            setCancelable(false)
            setContentView(KioskSkeleton(this@MainActivity).display(LoadingLayout.STARTUP,home::t))
            show()
            window?.setLayout(-1,-1)
        }
    }
    private lateinit var preview: PreviewView
    private var paired = false
    private var purpose = Purpose.ATTENDANCE
    private var panel: OperatorPanel? = null
    private var brand: KioskBrand?=null
    private var emphasis = "#2458DD".toColorInt()

    private fun applyBrand(value: KioskBrand) {
        if (brand==value) return
        brand=value
        val logo=findViewById<ImageView>(R.id.institutionLogo)
        val bitmap=value.logo?.let {
            val bytes=java.util.Base64.getDecoder().decode(it)
            BitmapFactory.decodeByteArray(bytes,0,bytes.size)
        }
        if (bitmap==null) logo.setImageResource(R.drawable.mvpass) else logo.setImageBitmap(bitmap)
        logo.contentDescription=getString(if (bitmap==null) R.string.app_name else R.string.institution_logo)
        val accent=value.accent?.takeIf { it.matches(Regex("#[0-9A-F]{6}")) }?.toColorInt()
        emphasis=accent ?: "#2458DD".toColorInt()
        while(Color.luminance(emphasis)>0.16f) {
            emphasis=Color.rgb((Color.red(emphasis)*.95).toInt(),(Color.green(emphasis)*.95).toInt(),(Color.blue(emphasis)*.95).toInt())
        }
        findViewById<Button>(R.id.setup).setTextColor(emphasis)
        findViewById<GuideView>(R.id.guide).accent=accent ?: "#2458DD".toColorInt()
        findViewById<StepView>(R.id.steps).accent=if(accent==null) "#204FCC".toColorInt() else emphasis
    }
    private var pixels = IntArray(0)
    private val hideName = Runnable { clearGreeting() }
    private var camera: ProcessCameraProvider? = null
    private var observed: CameraInfo? = null
    private var faceMeter: FaceStreamMeter? = null
    private var lastFrame = 0L
    private var lastQrRetry = 0L
    private var cameraError = false
    @Volatile private var visible = false
    @Volatile private var resumed = false
    private var requestingCamera = false
    private val permission = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        requestingCamera = false
        if (visible && wantsCamera) {
            if (it) startCamera() else cameraFailure()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or WindowManager.LayoutParams.FLAG_SECURE)
        setContentView(R.layout.activity_main)
        findViewById<FrameLayout>(R.id.cameraFrame).clipToOutline = true
        preview = findViewById(R.id.preview)
        preview.implementationMode = PreviewView.ImplementationMode.COMPATIBLE
        station = Station(applicationContext, detector) { screen -> runOnUiThread { render(screen) } }
        home = TerminalHome(this,worker,station,::toggleCamera)
        // Keep the full sensor field in the wide pane. Face boxes use
        // PreviewView.sensorToViewTransform, including the fit offsets.
        if (home.split) preview.scaleType = PreviewView.ScaleType.FIT_CENTER
        station.updates.refresh={ if (canRefresh()) home.applyUpdate() }
        station.updates.idle={ canRefresh() && SystemClock.elapsedRealtime()-lastTouch>=20000 }
        station.updates.block=::installationScreen
        findViewById<Button>(R.id.setup).setOnClickListener { setup() }
        findViewById<ImageButton>(R.id.headerSettings).setOnClickListener { setup() }
        findViewById<View>(R.id.topbar).apply {
            val inset = home.dp(home.sideInset)
            setPadding(inset, paddingTop, (inset - home.dp(12)).coerceAtLeast(0), paddingBottom)
        }
        worker.scheduleWithFixedDelay({ if (visible) station.sync() },45,45,TimeUnit.SECONDS)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // A singleTask launcher tap can reuse this activity without another onStart.
        val launch = intent.action == Intent.ACTION_MAIN && intent.hasCategory(Intent.CATEGORY_LAUNCHER)
        if ((launch || intent.hasCategory(Intent.CATEGORY_HOME)) && visible && installation == null) {
            panel?.close()
            clearGreeting()
            home.restart()
        }
    }

    override fun onStart() {
        super.onStart()
        visible = true
        worker.execute { station.refreshView() }
    }

    override fun onResume() {
        super.onResume()
        resumed = true
    }

    private fun requestCamera() {
        if (requestingCamera) return
        requestingCamera = true
        permission.launch(Manifest.permission.CAMERA)
    }

    private fun toggleCamera(active: Boolean) {
        val face = active && home.scan == null
        if (wantsCamera == active && faceMode == face) return
        if (BuildConfig.DEBUG && faceMode && !face) {
            // Allow time to open the protected dashboard after a trial.
            // Expire even if no one opens it or the next mode is QR.
            faceMeter?.let { previous -> worker.schedule({ previous.forgetScale() },30,TimeUnit.SECONDS) }
        }
        wantsCamera = active
        faceMode = face
        cameraEpoch++
        if (!active) {
            camera?.unbindAll()
            cameraError = false
            return
        }
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            startCamera()
        } else requestCamera()
    }

    private fun startCamera() {
        val epoch = ++cameraEpoch
        val trial = home.trialScan
        val task = ProcessCameraProvider.getInstance(this)
        task.addListener({
            if (!visible || !wantsCamera || epoch != cameraEpoch) return@addListener
            try {
                val provider = task.get()
                camera = provider
                provider.unbindAll()
                val selector = CameraSelector.DEFAULT_FRONT_CAMERA
                val meter = if (home.scan == null) FaceStreamMeter().also { faceMeter = it } else null
                val target = if (meter == null || trial != null) null else selector.filter(provider.availableCameraInfos)
                    .firstOrNull()?.let(FaceCamera::rate)
                fun bind(rate: Range<Int>?, relaxedPreview: Boolean = false): Camera {
                    val view = Preview.Builder()
                    if (trial != null && !relaxedPreview) view.setResolutionSelector(FaceCamera.resolution())
                    val builder = ImageAnalysis.Builder()
                        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    if (meter != null) {
                        FaceCamera.observe(view,meter)
                        rate?.let(view::setTargetFrameRate)
                    }
                    // Prefer full HD analysis for small phone codes. Do not impose
                    // the face camera's 60 fps requirement on a QR-only session.
                    if (trial != null) builder.setResolutionSelector(FaceCamera.trialResolution())
                    else if (!relaxedPreview) builder.setResolutionSelector(FaceCamera.resolution())
                    val feed = view.build().also { it.surfaceProvider = preview.surfaceProvider }
                    val analysis = builder.build()
                    val confirmation = QrConfirmation()
                    analysis.setAnalyzer(worker) { analyze(it,meter,epoch,confirmation) }
                    val camera = provider.bindToLifecycle(this,selector,feed,analysis)
                    val size = analysis.resolutionInfo?.resolution
                    // Some combinations only offer 60 fps on a much smaller
                    // stream. Recover spatial detail before chasing frame rate.
                    if (rate != null && size != null && (maxOf(size.width,size.height) < FaceStream.WIDTH ||
                        minOf(size.width,size.height) < FaceStream.HEIGHT)) {
                        throw IllegalArgumentException("FHD unavailable at requested rate")
                    }
                    return camera
                }
                val bound = try { bind(target) } catch (error: IllegalArgumentException) {
                    if (meter != null && target == null && trial == null) throw error
                    provider.unbindAll()
                    bind(null,relaxedPreview = meter == null || trial != null)
                }
                observed?.cameraState?.removeObservers(this)
                observed = bound.cameraInfo
                bound.cameraInfo.cameraState.observe(this) { state ->
                    if (!wantsCamera || !visible || epoch != cameraEpoch) return@observe
                    if (state.error != null) cameraFailure()
                    else if (state.type == CameraState.Type.OPEN) {
                        val recovering = cameraError
                        cameraError = false
                        worker.execute {
                            val first = station.cameraCheck != CameraCheck.READY
                            station.cameraCheck = CameraCheck.READY
                            if (visible && epoch == cameraEpoch && (recovering || first)) station.sync()
                        }
                    }
                }
            } catch (_: Exception) { cameraFailure() }
        },ContextCompat.getMainExecutor(this))
    }

    private fun cameraFailure() {
        if (!wantsCamera || !visible) return
        clearGreeting()
        cameraError = true
        worker.execute { station.cameraCheck = CameraCheck.FAILED; station.resetCapture() }
        if (home.cameraUnavailable()) return
        findViewById<TextView>(R.id.message).text = "카메라를 확인해 주세요"
        findViewById<TextView>(R.id.hint).text = "연결 상태와 카메라 권한을 확인한 뒤 다시 시도해 주세요"
        findViewById<Button>(R.id.setup).text = "다시 시도"
    }

    private fun analyze(proxy: ImageProxy, meter: FaceStreamMeter?, epoch: Long, confirmation: QrConfirmation) {
        var source: Bitmap? = null
        var used = 0
        try {
            val time = SystemClock.elapsedRealtime()
            if (!resumed || !visible || epoch != cameraEpoch) return
            val visit = home.scan
            if (visit != null) {
                if (time-lastFrame < 120) return
                lastFrame = time
                val image = proxy.image ?: run {
                    confirmation.confirm(null,visit,time)
                    return
                }
                val retry = time-lastQrRetry >= 360 && image.format == ImageFormat.YUV_420_888
                if (retry) lastQrRetry = time
                val y = if (retry || (confirmation.retryNext && image.format == ImageFormat.YUV_420_888)) {
                    image.planes.firstOrNull()?.takeIf { it.pixelStride == 1 }
                } else null
                val plane = y?.buffer?.duplicate()
                val qr = InputImage.fromMediaImage(image,proxy.imageInfo.rotationDegrees)
                val candidate = scanner.read(qr, plane, y?.rowStride ?: 0, confirmation.gentleRetry)
                val code = confirmation.confirm(candidate,visit,time,retry) ?: return
                runOnUiThread {
                    if (resumed && visible && epoch == cameraEpoch) home.scanned(visit,code)
                }
                return
            }
            val pilot = home.trialScan
            if (pilot != null) {
                if (meter == null || time-lastFrame < 40 || station.cameraCheck != CameraCheck.READY) return
                lastFrame = time
                trialFrame(proxy,pilot,time,epoch)
                return
            }
            if (meter == null || time-lastFrame < 1000 / FaceStream.FPS || !station.needsFrame()) return
            lastFrame = time
            val rotation = proxy.imageInfo.rotationDegrees
            // Run ML Kit directly on YUV. Do not allocate, rotate or copy a full
            // color bitmap while the lobby is empty or multiple faces are present.
            val image = proxy.image ?: return
            val input = InputImage.fromMediaImage(image,rotation)
            val primary = Tasks.await(detector.process(input)).map { it.toFace() }
            fun stale() = !resumed || !visible || epoch != cameraEpoch || SystemClock.elapsedRealtime()-time > 1500
            if (stale()) { station.resetCapture(); return }
            // Both the optional detail pass and the final alignment borrow the
            // same buffer. No active geometry or no face means no conversion.
            fun bitmap() = source ?: proxy.toBitmap().also { source = it }
            val rgb = RgbFrame.sensor(proxy.width,proxy.height,rotation) { x,y,w,h ->
                used = w*h
                if (pixels.size < used) pixels = IntArray(used)
                bitmap().getPixels(pixels,0,w,x,y,w,h)
                pixels
            }
            var outcome = DetailOutcome.PRIMARY
            val faces = FaceWindow.refine(primary,rgb,rotation,station.cameraProfile,{ outcome = it }) { window ->
                val raw = bitmap()
                val tile = Bitmap.createBitmap(raw,window.sensorX,window.sensorY,window.side,window.side)
                try {
                    Tasks.await(detector.process(InputImage.fromBitmap(tile,rotation))).map { it.toFace() }
                } finally {
                    if (tile !== raw) tile.recycle()
                }
            }
            if (stale()) { station.resetCapture(); return }
            meter.analyzed(proxy.width,proxy.height,SystemClock.elapsedRealtimeNanos(),
                if (BuildConfig.DEBUG && visible && epoch == cameraEpoch) faces.singleOrNull() else null,outcome)
            if (stale()) { meter.forgetScale(); station.resetCapture(); return }
            station.frame(faces,rgb,time)
        } catch (_: Exception) {
            if (visible) runOnUiThread { if (visible && epoch == cameraEpoch) cameraFailure() }
        } finally {
            if (used > 0) pixels.fill(0,0,used)
            source?.recycle()
            proxy.close()
        }
    }

    private fun trialFrame(proxy: ImageProxy, visit: TrialVisit, started: Long, epoch: Long) {
        fun current() = resumed && visible && epoch == cameraEpoch && !visit.cancelled && home.trialScan === visit
        if (!current()) return
        try {
            station.checkTrialCamera()
            val capture = station.trial(visit)
            val frame = capture.analyze(proxy,started,::current) ?: return
            if (!current()) return
            station.checkTrialCamera()
            val width = proxy.width
            val height = proxy.height
            val rotation = proxy.imageInfo.rotationDegrees
            val inverse = Matrix()
            val mapped = proxy.imageInfo.sensorToBufferTransformMatrix.invert(inverse)
            runOnUiThread {
                if (!current()) return@runOnUiThread
                val transform = preview.sensorToViewTransform
                val boxes = if (transform == null || !mapped) emptyList() else {
                    inverse.postConcat(transform)
                    frame.boxes.mapNotNull { box ->
                        val raw = box.unrotate(rotation) ?: return@mapNotNull null
                        val rect = RectF(raw.left*width,raw.top*height,raw.right*width,raw.bottom*height)
                        inverse.mapRect(rect)
                        TrialBox(rect.left,rect.top,rect.right,rect.bottom,box.state)
                    }
                }
                home.trialFeedback(visit,frame,boxes)
            }
            if (!frame.finished) return
            // The serial executor cannot run this task until analyze's finally
            // block has released the proxy. No camera buffer is held for HTTP.
            val feedbackUntil = SystemClock.elapsedRealtime() + if (visit.admin) 500L else 120L
            worker.execute {
                if (!current()) return@execute
                // Show the outline briefly, then unbind the preview even if
                // the network is slow. Only this visit can display the reply.
                preview.postDelayed({ if (current()) home.trialSending(visit) },650)
                val response = runCatching {
                    if (SystemClock.elapsedRealtime()-started !in 0L..1500L) throw Retry("timeout")
                    station.checkTrialCamera()
                    capture.complete()
                }
                if (!visit.cancelled) preview.postDelayed({
                    if (visible && resumed && !visit.cancelled) home.trialComplete(visit,response)
                },(feedbackUntil-SystemClock.elapsedRealtime()).coerceAtLeast(0))
            }
        } catch (error: Exception) {
            runOnUiThread { if (current()) home.trialComplete(visit,Result.failure(error)) }
        }
    }

    internal fun setup() {
        if (cameraError && paired && wantsCamera) {
            if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) startCamera()
            else requestCamera()
            return
        }
        clearGreeting()
        panel?.close()
        panel=OperatorPanel(this,worker,station,emphasis,home::manageTrial) { biometric ->
            faceMeter?.summary(BuildConfig.DEBUG && biometric,SystemClock.elapsedRealtimeNanos())
        }.also { it.open(paired) }
    }

    private fun clearGreeting() {
        val greeting=findViewById<TextView>(R.id.greeting)
        greeting.removeCallbacks(hideName)
        greeting.text=""
        greeting.visibility=View.GONE
    }

    private fun render(screen: Screen) {
        if (isDestroyed || !visible) return
        findViewById<View>(R.id.starting).visibility = View.GONE
        applyBrand(screen.brand)
        if (screen.closesOperator(paired)) {
            panel?.close()
            faceMeter?.forgetScale()
            faceMeter = null
        }
        paired = screen.paired
        purpose = screen.purpose
        findViewById<TextView>(R.id.network).text = home.t(if (screen.online) "온라인" else "오프라인")
        findViewById<View>(R.id.connectionDot).background = android.graphics.drawable.GradientDrawable().apply {
            shape = android.graphics.drawable.GradientDrawable.OVAL
            setColor(if (screen.online) 0xFF08754D.toInt() else 0xFF7D8998.toInt())
        }
        findViewById<View>(R.id.legacyStatus).visibility = if (screen.hasMenu || !screen.paired) View.GONE else View.VISIBLE
        findViewById<TextView>(R.id.state).text = when (screen.state) {
            "ready" -> "단말 정상"; "blocked" -> "단말 정지"
            "pending" -> if (screen.hasMenu) "이용 가능" else "검증 대기"
            "sync_error" -> "동기화 오류"; else -> "단말 미등록"
        }
        if (screen.message in setOf("registered","enrolled")) {
            worker.schedule({ if (visible) station.sync() },3,TimeUnit.SECONDS)
        }
        if (home.update(screen,emphasis)) {
            clearGreeting()
            return
        }
        if (!screen.hasMenu) {
            toggleCamera(screen.enrolling)
            home.showCamera(screen.enrolling,statusOnly = !screen.enrolling)
            findViewById<View>(R.id.guide).visibility = if (screen.enrolling) View.VISIBLE else View.GONE
            findViewById<View>(R.id.heading).visibility = View.VISIBLE
            findViewById<View>(R.id.message).visibility = View.VISIBLE
            findViewById<View>(R.id.hint).visibility = View.VISIBLE
        }
        if (cameraError) return
        findViewById<Button>(R.id.setup).text = if (paired) "관리자 메뉴" else "단말 연결"
        findViewById<TextView>(R.id.heading).text = if (screen.progress.isEmpty()) purpose.title else "얼굴 등록"
        findViewById<StepView>(R.id.steps).update(if (screen.enrolling) screen.progress else emptyList())
        clearGreeting()
        screen.greeting?.let { value ->
            findViewById<TextView>(R.id.greeting).apply {
                text = value
                visibility = View.VISIBLE
                postDelayed(hideName,5000)
            }
        }
        val message = when (screen.message) {
            "unpaired" -> "단말을 연결해 주세요"
            "pending" -> "단말 검증을 기다리고 있습니다"
            "blocked" -> "사용이 중지된 단말입니다"
            "wiped" -> "단말 데이터를 폐기했습니다"
            "allow" -> "출입이 승인되었습니다"
            "scanning" -> "얼굴을 확인하고 있습니다"
            "attended" -> "출석 완료"
            "queued" -> "출석 기록 전송 대기"
            "redeemed" -> "예약 이용 완료"
            "registered" -> "명단에 등록했습니다"
            "already_attended" -> "오늘 이미 출석했습니다"
            "already_used" -> "이미 사용한 예약입니다"
            "no_reservation" -> "이용할 수 있는 예약을 확인해 주세요"
            "online_required" -> "예약 확인은 인터넷 연결이 필요합니다"
            "inconsistent" -> "처음 촬영한 분이 다시 시도해 주세요"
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
            "forbidden" -> if (purpose == Purpose.ACCESS) "출입 권한이 없습니다" else "이용 기간과 등록 상태를 확인해 주세요"
            "thermal" -> "단말을 식히고 있습니다"
            "offline" -> "네트워크 연결을 확인해 주세요"
            "expired" -> "권한 정보를 갱신해야 합니다"
            "sync_error" -> "동기화할 수 없습니다"
            "pair_error" -> "단말을 연결할 수 없습니다"
            "hardware_key" -> "기기 보안 키를 사용할 수 없습니다"
            else -> "얼굴을 확인하지 못했습니다"
        }
        val color = when (screen.message) {
            "allow", "enrolled", "registered", "redeemed", "attended", "already_attended" -> "#077455"
            "forbidden","unknown","spoof","ambiguous","sync_error","expired","blocked","hardware_key","pair_error" -> "#AA291E"
            else -> "#101D35"
        }
        findViewById<TextView>(R.id.message).apply { text = message; setTextColor(color.toColorInt()) }
        findViewById<GuideView>(R.id.guide).show(screen)
        findViewById<TextView>(R.id.hint).text = when (screen.message) {
            "allow","attended","redeemed" -> LocalTime.now(ZoneId.of("Asia/Seoul")).format(DateTimeFormatter.ofPattern("HH:mm:ss"))
            "queued" -> "서버 연결 후 출석 결과가 확정됩니다"
            "unpaired" -> "단말 연결을 누르고 관리자 웹에서 발급한 연결 정보를 붙여 넣으세요"
            "pair_error" -> "인터넷 연결과 일회용 연결 정보의 유효 시간을 확인해 주세요"
            "hardware_key" -> "하드웨어 지원 Android Keystore를 갖춘 기기에서 연결해 주세요"
            "registered" -> "얼굴 등록은 승인된 단말에서 진행해 주세요"
            "absent","center","scanning","front","left","right" -> getString(R.string.privacy)
            "unknown","ambiguous","spoof","inconsistent" -> "다시 시도하거나 담당자에게 문의해 주세요"
            else -> "도움이 필요하면 관리자에게 문의해 주세요"
        }
    }

    override fun onPause() {
        resumed = false
        // An immediate return or split-screen switch can skip onStop entirely.
        panel?.close()
        panel = null
        faceMeter?.forgetScale()
        faceMeter = null
        clearGreeting()
        home.leavePrivateStep(requestingCamera)
        super.onPause()
    }

    override fun onStop() {
        visible = false
        wantsCamera = false
        faceMode = false
        cameraEpoch++
        home.close()
        findViewById<View>(R.id.starting).visibility = View.VISIBLE
        findViewById<View>(R.id.legacyStatus).visibility = View.GONE
        clearGreeting()
        observed?.cameraState?.removeObservers(this)
        observed = null
        camera?.unbindAll()
        worker.execute {
            station.cameraCheck = station.cameraCheck.onStop()
            station.releaseTrialWeights()
            station.resetCapture()
            pixels = IntArray(0)
        }
        super.onStop()
    }

    override fun onDestroy() {
        installationScreen(false)
        worker.execute { scanner.close(); detector.close(); station.close() }
        worker.shutdown()
        super.onDestroy()
    }
}
