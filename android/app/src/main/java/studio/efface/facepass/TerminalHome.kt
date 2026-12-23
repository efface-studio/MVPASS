package studio.efface.facepass

import android.annotation.SuppressLint
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Handler
import android.os.Looper
import android.text.InputFilter
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.*
import androidx.activity.OnBackPressedCallback
import androidx.core.widget.doAfterTextChanged
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.concurrent.ScheduledExecutorService
import kotlin.math.roundToInt

@SuppressLint("SetTextI18n")
class TerminalHome(
    internal val host: MainActivity,
    private val worker: ScheduledExecutorService,
    private val station: Station,
    private val camera: (Boolean) -> Unit
) {
    private val panel = host.findViewById<ScrollView>(R.id.memberPanel)
    private val heading = host.findViewById<TextView>(R.id.heading)
    private val bottom = host.findViewById<Button>(R.id.home)
    private val setting = host.findViewById<Button>(R.id.setup)
    private val message = host.findViewById<TextView>(R.id.message)
    private val hint = host.findViewById<TextView>(R.id.hint)
    private val frame = host.findViewById<FrameLayout>(R.id.cameraFrame)
    private val guide = host.findViewById<GuideView>(R.id.guide)
    private val animation = host.findViewById<StepView>(R.id.steps)
    private val inner = LinearLayout(host).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        setPadding(dp(20),dp(8),dp(20),dp(8))
    }
    private val handler = Handler(Looper.getMainLooper())
    private val reset = Runnable { if (screen != null) select(CheckIn.HOME) }
    internal var accent = Color.BLUE
        private set
    private var step = CheckIn.HOME
    private var screen: Screen? = null
    private var id = 0L
    private var service = false
    private var shortcut: DeskShortcut? = null
    private var grant: String? = null
    private var page: DeskPage? = null
    private var answers: Map<String,String> = emptyMap()
    private var warning = ""
    private val desk = DeskRenderer(this)
    private val trail = DeskTrail()
    private var entry: DeskShortcut? = null
    @Volatile var scan: Long? = null
        private set
    private val back = object: OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            when {
                step == CheckIn.DESK -> deskBack()
                step == CheckIn.LOGIN && service -> select(CheckIn.SERVICE)
                else -> select(CheckIn.HOME)
            }
        }
    }

    init {
        panel.addView(inner)
        bottom.setOnClickListener { select(CheckIn.HOME) }
        host.onBackPressedDispatcher.addCallback(host,back)
    }

    internal fun dp(value: Int) = (value * host.resources.displayMetrics.density).roundToInt()

    internal val wide get() = host.resources.configuration.screenWidthDp >= 620

    internal fun divider(gap: Int) {
        add(View(host).apply { setBackgroundColor(0xFFDFE3E9.toInt()) },gap,dp(1))
    }

    internal fun add(view: View, gap: Int = 12, height: Int = LinearLayout.LayoutParams.WRAP_CONTENT) {
        val width = minOf(dp(if (step == CheckIn.HOME) 880 else 760),
            (host.resources.displayMetrics.widthPixels-dp(40)).coerceAtLeast(1))
        inner.addView(view,LinearLayout.LayoutParams(width,height).apply {
            topMargin = dp(gap)
        })
    }

    internal fun label(copy: String, size: Float, color: Int = 0xFF182336.toInt(), bold: Boolean = false,
                      center: Boolean = true, gap: Int = 12) = TextView(host).apply {
        text = copy
        textSize = size
        gravity = if (center) Gravity.CENTER else Gravity.START
        if (bold) setTypeface(typeface,Typeface.BOLD)
        setTextColor(color)
        isSaveEnabled = false
        add(this,gap)
    }

    internal fun button(copy: String, main: Boolean = true, enabled: Boolean = true,
                       click: () -> Unit) = Button(host).apply {
        text = copy
        textSize = if (wide) 24f else 20f
        minHeight = dp(if (wide) 78 else 64)
        isAllCaps = false
        isEnabled = enabled
        alpha = if (enabled) 1f else 0.4f
        setTextColor(if (main) Color.WHITE else accent)
        background = RippleDrawable(ColorStateList.valueOf(0x33000000),GradientDrawable().apply {
            setColor(if (main) accent else Color.WHITE)
            if (!main) setStroke(dp(1),0xFFD3D9E1.toInt())
            cornerRadius = dp(10).toFloat()
        },null)
        setOnClickListener { click() }
        add(this,16)
    }

    private data class MenuItem(val title: String, val icon: Int, val available: Boolean, val action: () -> Unit)

    private fun menuRow(entries: List<MenuItem>, attendance: Boolean = false, small: Boolean = false) {
        if (entries.isEmpty()) return
        val size = when {
            small -> if (wide) 32 else 25
            attendance -> if (wide) 70 else 48
            else -> if (wide) 52 else 38
        }
        val row = LinearLayout(host).apply {
            orientation = LinearLayout.HORIZONTAL
            isBaselineAligned = false
        }
        for (entry in entries) {
            val item = Button(host).apply {
                text = entry.title
                textSize = if (wide) (if (attendance) 29f else 23f) else 18f
                isAllCaps = false
                setTypeface(typeface,Typeface.BOLD)
                setTextColor(0xFF151D2B.toInt())
                minHeight = dp(if (small) 76 else if (wide) (if (attendance) 206 else 160) else 134)
                minWidth = 0
                setPadding(dp(4),dp(14),dp(4),dp(14))
                gravity = Gravity.CENTER
                stateListAnimator = null
                background = RippleDrawable(ColorStateList.valueOf(0x1F121923),GradientDrawable().apply {
                    setColor(Color.WHITE)
                    if (!small) setStroke(dp(1).coerceAtLeast(1),0xFFD0D6DF.toInt())
                    cornerRadius = dp(18).toFloat()
                },null)
                val mark = requireNotNull(host.getDrawable(entry.icon)).mutate()
                mark.setBounds(0,0,dp(size),dp(size))
                if (attendance) mark.setTint(accent)
                setCompoundDrawables(null,mark,null,null)
                compoundDrawablePadding = dp(if (wide && !small) 18 else 10)
                isEnabled = entry.available
                alpha = if (entry.available) 1f else 0.4f
                setOnClickListener { entry.action() }
            }
            row.addView(item,LinearLayout.LayoutParams(0,LinearLayout.LayoutParams.MATCH_PARENT,1f).apply {
                if (row.childCount > 0) marginStart = dp(if (wide) 16 else 10)
            })
        }
        add(row,8)
    }

    private fun homeMenu(current: Screen) {
        val opts = current.options
        val muted = 0xFF52647D.toInt()
        label(opts.heading,if (wide) 21f else 17f,muted,center=false)
        label(if (opts.shortcuts.isEmpty()) "출석 방법을 선택하세요" else "이용할 서비스를 선택하세요",
            if (wide) 34f else 25f,bold=true,center=false,gap=8).isAccessibilityHeading = true
        val attendance = buildList {
            if (current.state == "ready" || opts.face)
                add(MenuItem("얼굴인식",R.drawable.menu_face,true) { select(CheckIn.FACE) })
            if (opts.qr) add(MenuItem("QR 출석",R.drawable.menu_qr,current.online) { select(CheckIn.QR) })
            if (opts.login) add(MenuItem("회원 로그인",R.drawable.menu_login,current.online) { select(CheckIn.LOGIN) })
        }
        if (attendance.isNotEmpty() && opts.shortcuts.isNotEmpty()) {
            label("출석 체크",if (wide) 20f else 16f,muted,true,false,24).isAccessibilityHeading = true
        }
        val columns = if (wide || host.resources.configuration.screenWidthDp >= 400) 3 else 2
        attendance.chunked(columns).forEach { menuRow(it,attendance=true) }
        if (opts.shortcuts.isNotEmpty()) {
            label("이용 신청",if (wide) 20f else 16f,muted,true,false,22).isAccessibilityHeading = true
            val shortcuts = opts.shortcuts.map { entry ->
                val icon = when (entry) {
                    DeskShortcut.ROOM -> R.drawable.menu_room
                    DeskShortcut.EVENT -> R.drawable.menu_event
                    DeskShortcut.ITEM -> R.drawable.menu_item
                    DeskShortcut.HISTORY -> R.drawable.menu_history
                }
                MenuItem(entry.title,icon,current.online) { shortcut=entry; select(CheckIn.SERVICE) }
            }
            shortcuts.chunked(if (shortcuts.size > columns) 2 else columns).forEach { menuRow(it) }
            divider(if (wide) 20 else 10)
            menuRow(listOf(
                MenuItem("신청 내역",R.drawable.menu_history,current.online) {
                    shortcut=DeskShortcut.HISTORY
                    select(CheckIn.SERVICE)
                },
                MenuItem("현장 접수",R.drawable.menu_desk,current.online) { select(CheckIn.SERVICE) }
            ),small=true)
        }
        if (!current.online) label("회원 확인과 현장 접수는 인터넷 연결이 필요합니다.",17f)
    }

    internal fun touch(seconds: Long = step.seconds) {
        handler.removeCallbacks(reset)
        if (seconds > 0) handler.postDelayed(reset,seconds*1000)
    }

    private fun clearFields() {
        desk.dismiss()
        host.getSystemService(InputMethodManager::class.java)?.hideSoftInputFromWindow(panel.windowToken,0)
        inner.clearFocus()
        for (idx in 0 until inner.childCount) {
            val child = inner.getChildAt(idx)
            if (child is EditText) child.text.clear()
        }
        inner.removeAllViews()
        panel.scrollTo(0,0)
    }

    private fun clearDesk() {
        val previous = grant
        if (previous!=null && !worker.isShutdown) worker.execute {
            runCatching { station.terminalPost("member-end",JSONObject().put("grant",previous)) }
        }
        grant=null
        service=false
        shortcut=null
        entry=null
        trail.clear()
        page=null
        answers=emptyMap()
        warning=""
    }

    fun leavePrivateStep() {
        // A camera permission sheet pauses the activity before the first scan.
        if (step != CheckIn.HOME && step != CheckIn.FACE && step != CheckIn.QR) select(CheckIn.HOME)
    }

    fun close() {
        clearDesk()
        id++
        screen = null
        step = CheckIn.HOME
        scan = null
        back.isEnabled = false
        clearFields()
        handler.removeCallbacks(reset)
        panel.visibility = View.GONE
        bottom.visibility = View.GONE
        frame.visibility = View.VISIBLE
        guide.visibility = View.VISIBLE
        message.visibility = View.VISIBLE
        hint.visibility = View.VISIBLE
        setting.visibility = View.VISIBLE
        worker.execute { station.choseFace = false }
    }

    fun update(value: Screen, color: Int): Boolean {
        val previous = screen
        if (!value.hasMenu) {
            if (previous != null) close()
            return false
        }
        val refresh = previous == null || previous.options != value.options ||
            (previous.state != value.state && step != CheckIn.FACE) || previous.online != value.online || accent != color
        accent = color
        screen = value.copy(greeting=null)
        if (refresh) select(CheckIn.HOME)
        if (step == CheckIn.FACE && value.message in setOf("attended","already_attended","queued")) {
            touch(5)
        }
        return step != CheckIn.FACE
    }

    fun cameraUnavailable(): Boolean {
        if (screen == null) return false
        if (step == CheckIn.QR || step == CheckIn.FACE) select(CheckIn.ERROR,
            CheckInResult("카메라를 사용할 수 없습니다. 권한과 연결 상태를 확인해 주세요."))
        return true
    }

    private fun select(next: CheckIn, result: CheckInResult? = null) {
        val current = screen ?: return
        if(next==CheckIn.HOME || next==CheckIn.ERROR) clearDesk()
        if(next==CheckIn.SERVICE) { service=true; entry=shortcut }
        id++
        scan = if (next == CheckIn.QR) id else null
        step = next
        back.isEnabled = next != CheckIn.HOME
        clearFields()
        touch()
        val useCamera = next == CheckIn.FACE || next == CheckIn.QR
        worker.execute {
            station.choseFace = next == CheckIn.FACE
            station.resetCapture()
        }
        frame.visibility = if (useCamera) View.VISIBLE else View.GONE
        guide.visibility = if (next == CheckIn.FACE) View.VISIBLE else View.GONE
        animation.visibility = View.GONE
        message.visibility = frame.visibility
        hint.visibility = frame.visibility
        panel.visibility = if (useCamera) View.GONE else View.VISIBLE
        setting.visibility = if (next == CheckIn.HOME) View.VISIBLE else View.GONE
        bottom.visibility = if (next == CheckIn.HOME || next == CheckIn.SENDING) View.GONE else View.VISIBLE
        bottom.setTextColor(accent)
        heading.text = when (next) {
            CheckIn.HOME -> ""
            CheckIn.LOGIN -> if (service) (shortcut?.title ?: "현장 접수") else "출석 체크"
            CheckIn.QR -> if (service) "회원 확인" else "QR 출석"
            CheckIn.SERVICE -> shortcut?.title ?: "현장 접수"
            CheckIn.DESK,CheckIn.RECEIPT,CheckIn.TICKET -> "현장 접수"
            CheckIn.FACE -> "얼굴인식"
            else -> "출석 체크"
        }
        when (next) {
            CheckIn.HOME -> {
                setting.text = "관리자 메뉴"
                homeMenu(current)
            }
            CheckIn.SERVICE -> {
                val history = shortcut == DeskShortcut.HISTORY
                label(if (history) "어떻게 조회할까요?" else "어떻게 신청할까요?",
                    if(wide) 38f else 26f,bold=true,center=false).isAccessibilityHeading = true
                val options = current.options.entryMethods.map { method ->
                    when(method) {
                        EntryMethod.LOGIN -> MenuItem("회원 로그인",R.drawable.menu_login,true) { select(CheckIn.LOGIN) }
                        EntryMethod.QR -> MenuItem("회원 QR",R.drawable.menu_qr,true) { select(CheckIn.QR) }
                        EntryMethod.GUEST -> MenuItem(if (history) "접수번호 조회" else "비회원 신청",
                            if (history) R.drawable.menu_history else R.drawable.menu_desk,true) { openDesk() }
                    }
                }
                options.chunked(if (wide) 3 else if (options.size==2) 2 else 1).forEach { menuRow(it,attendance=true) }
                label(if (history) "비회원은 신청할 때 받은 접수번호를 준비해 주세요." else "출석은 첫 화면에서 따로 해 주세요.",
                    if (wide) 20f else 17f,0xFF52647D.toInt(),gap=24)
            }
            CheckIn.DESK, CheckIn.RECEIPT, CheckIn.TICKET -> {
                page?.let { desk.show(it,answers,warning) }
                if (next == CheckIn.DESK && (trail.available || entry != null)) {
                    button("이전",false) { deskBack() }
                }
            }
            CheckIn.FACE, CheckIn.QR -> {
                message.setTextColor(0xFF182336.toInt())
                message.text = if (next == CheckIn.FACE) "카메라를 바라봐 주세요." else "회원 QR을 카메라에 보여 주세요."
                hint.text = if (next == CheckIn.FACE) host.getString(R.string.privacy)
                    else "회원 웹에 로그인하고 QR 코드 생성을 눌러 주세요."
            }
            CheckIn.LOGIN -> login()
            CheckIn.SENDING -> label("확인하고 있습니다",22f,bold=true)
            CheckIn.DONE, CheckIn.ERROR -> {
                val feedback = checkNotNull(result)
                val color = if (next == CheckIn.DONE) 0xFF08754D.toInt() else 0xFFA52A26.toInt()
                label(feedback.message,24f,color,true).accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
                feedback.name?.let { label(it,23f,bold=true) }
                feedback.moment?.let {
                    val whenSeen = Instant.ofEpochSecond(it).atZone(ZoneId.of("Asia/Seoul"))
                    label(whenSeen.format(DateTimeFormatter.ofPattern("M월 d일 HH:mm:ss")),18f)
                }
            }
        }
        camera(useCamera)
    }

    internal fun field(title: String, secret: Boolean): EditText {
        val titleView = label(title,if (wide) 22f else 18f,bold=true,center=false,gap=if (wide) 28 else 16)
        return EditText(host).apply {
            id = View.generateViewId()
            titleView.labelFor = id
            isSaveEnabled = false
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            if (android.os.Build.VERSION.SDK_INT >= 30) importantForContentCapture = View.IMPORTANT_FOR_CONTENT_CAPTURE_NO
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS or
                if (secret) InputType.TYPE_TEXT_VARIATION_PASSWORD else InputType.TYPE_TEXT_VARIATION_NORMAL
            setSingleLine()
            imeOptions = EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING or
                if (secret) EditorInfo.IME_ACTION_GO else EditorInfo.IME_ACTION_NEXT
            minHeight = dp(if (wide) 84 else 64)
            textSize = if (wide) 25f else 20f
            setTextColor(0xFF151D2B.toInt())
            setHintTextColor(0xFF5A6574.toInt())
            hint = "$title 입력"
            fun outline(focused: Boolean) = GradientDrawable().apply {
                cornerRadius = dp(12).toFloat()
                setColor(Color.WHITE)
                setStroke(dp(if (focused) 2 else 1),if (focused) accent else 0xFF939DAB.toInt())
            }
            background = android.graphics.drawable.StateListDrawable().apply {
                addState(intArrayOf(android.R.attr.state_focused),outline(true))
                addState(intArrayOf(),outline(false))
            }
            setPadding(dp(20),dp(12),dp(20),dp(12))
            filters = arrayOf(InputFilter.LengthFilter(if (secret) 512 else 64))
            doAfterTextChanged { touch() }
            add(this,10)
        }
    }

    private fun login() {
        label("회원 로그인",if (wide) 40f else 28f,bold=true,center=false).isAccessibilityHeading = true
        label(if (service) "회원 웹에서 사용하는 아이디와 비밀번호를 입력해 주세요." else "회원 웹과 같은 아이디와 비밀번호로 출석합니다.",
            if (wide) 21f else 17f,0xFF52647D.toInt(),center=false)
        val username = field("아이디",false)
        val password = field("비밀번호",true)
        val action = button(if(service) "로그인하고 계속" else "로그인하고 출석",enabled=false) {
            submit("member-login",JSONObject().put("login",username.text.toString().trim())
                .put("password",password.text.toString()))
        }
        action.minHeight = dp(if (wide) 86 else 64)
        action.textSize = if (wide) 26f else 20f
        fun validateInput() {
            action.isEnabled = AttendanceOptions.validLogin(username.text.toString().trim()) &&
                Character.codePointCount(password.text,0,password.length()) in 1..256
            action.alpha = 1f
            action.setTextColor(if (action.isEnabled) Color.WHITE else 0xFF4D5C71.toInt())
            action.backgroundTintList = ColorStateList.valueOf(if (action.isEnabled) accent else 0xFFE2E6EC.toInt())
        }
        validateInput()
        username.doAfterTextChanged { validateInput() }
        password.doAfterTextChanged { validateInput() }
        password.setOnEditorActionListener { _,code,_ ->
            if (code == EditorInfo.IME_ACTION_GO && action.isEnabled) action.performClick() else false
        }
        label("입력한 정보는 저장하지 않습니다. 60초 동안 입력이 없으면 처음으로 돌아갑니다.",
            if (wide) 18f else 16f,0xFF52647D.toInt(),gap=18)
        if (service) button("이전",false) { select(CheckIn.SERVICE) }
    }

    fun scanned(token: Long, code: String) {
        if (scan == token && step == CheckIn.QR && AttendanceOptions.isCode(code)) {
            submit("member-qr",JSONObject().put("code",code))
        }
    }

    private fun deskBack() {
        val previous = trail.back()
        if (previous != null) {
            page = previous.first
            answers = previous.first.defaults() + previous.second
            warning = ""
            select(CheckIn.DESK)
        } else {
            val original = entry
            clearDesk()
            shortcut = original
            select(if (original != null) CheckIn.SERVICE else CheckIn.HOME)
        }
    }

    internal fun openDesk(command:String="",values:Map<String,String> = emptyMap()) {
        if (step==CheckIn.SENDING && grant==null) return
        sendDesk(command, values)
    }

    private fun sendDesk(command:String,values:Map<String,String>) {
        answers=values
        val fields=JSONObject().put("request_id",java.util.UUID.randomUUID().toString())
            .put("command",command).put("values",JSONObject(values))
        grant?.let { fields.put("grant",it) }
        submit("desk",fields)
    }

    private fun receiveDesk(data:JSONObject?) {
        val next=DeskPage.read(data)
        if(next!=null) {
            val destination=shortcut
            shortcut=null
            destination?.command(next,grant!=null)?.let {
                sendDesk(it,emptyMap())
                return
            }
            if (next.finished) { trail.clear(); entry=null } else page?.let { trail.push(it,answers) }
            page=next
            answers=next.defaults()
            warning=""
            if (next.finished) grant=null
            select(when {
                !next.finished -> CheckIn.DESK
                next.ticket.isNotEmpty() -> CheckIn.TICKET
                else -> CheckIn.RECEIPT
            })
        } else if(data?.optString("action")=="rejected" && page!=null) {
            answers=answers-"ticket"
            warning=data.optString("reason","입력한 내용을 확인해 주세요.")
            select(CheckIn.DESK)
        } else select(CheckIn.ERROR,CheckInResult("연결 상태와 접수 내역을 확인해 주세요."))
    }

    private fun submit(operation: String, fields: JSONObject) {
        if(service && operation!="desk") fields.put("intent","service")
        select(CheckIn.SENDING)
        val generation = id
        worker.execute {
            fun post()=runCatching { station.terminalPost(operation,fields) }.getOrNull()
            val data=post() ?: if(operation=="desk") post() else null
            host.runOnUiThread {
                if(id!=generation || screen==null) return@runOnUiThread
                if(operation=="desk") receiveDesk(data)
                else if(service && data?.optString("action")=="verified" && data.optString("grant").length==64) {
                    grant=data.getString("grant")
                    openDesk()
                } else {
                    val result=CheckInResult.read(data,operation=="member-qr")
                    select(if(result.name==null) CheckIn.ERROR else CheckIn.DONE,result)
                }
            }
        }
    }
}
