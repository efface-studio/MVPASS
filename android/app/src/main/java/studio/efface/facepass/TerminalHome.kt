package studio.efface.facepass

import android.annotation.SuppressLint
import android.content.res.ColorStateList
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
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
    private val surface = host.findViewById<View>(R.id.terminalSurface)
    private val backdrop by lazy { WelcomeBackdrop(host) }
    private var edition=WelcomeEdition()
    internal val idle get() = screen?.hasMenu==true && step==CheckIn.HOME && support.idle
    internal fun applyUpdate() {
        if (idle) select(CheckIn.HOME)
    }
    private val window = host.resources.configuration.let { TerminalLayout(it.screenWidthDp,it.screenHeightDp) }
    private val panel = host.findViewById<ScrollView>(R.id.memberPanel)
    private val formArea: View
    private val welcomeActions = host.findViewById<LinearLayout>(R.id.welcomeActions)
    private val heading = host.findViewById<TextView>(R.id.heading)
    private val bottom = host.findViewById<Button>(R.id.home)
    private val previousButton = host.findViewById<Button>(R.id.goBack)
    private val setting = host.findViewById<View>(R.id.operatorShortcut)
    private val message = host.findViewById<TextView>(R.id.message)
    private val hint = host.findViewById<TextView>(R.id.hint)
    private val capture = host.findViewById<LinearLayout>(R.id.captureArea)
    private val feedbackPanel = host.findViewById<LinearLayout>(R.id.cameraFeedback)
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
    private var loading = LoadingLayout.STARTUP
    private var screen: Screen? = null
    @Volatile private var id = 0L
    private var service = false
    private var shortcut: DeskShortcut? = null
    private var grant: DeskGrant? = null
    private var page: DeskPage? = null
    private var answers: Map<String,String> = emptyMap()
    private var warning = ""
    private var keyboard: MemberKeyboard? = null
    internal val support = VisitorSupport(this,station,worker) { select(CheckIn.HOME,keepPreferences=true) }
    internal fun t(value: String) = support.text(value)
    internal fun scale(value: Float) = support.scale(value)
    internal val formDock = FormDock(host,panel,{ accent },
        { support.language == VisitorLanguage.KOREAN },::t,::scale,{ touch() }) { shown ->
        val footer = host.findViewById<View>(R.id.assistBar).parent as View
        footer.visibility = if (shown && landscape) View.GONE else View.VISIBLE
        if (split) {
            val full = dp(window.contentWidth)
            val oldWidth = if (shown) full else -1
            for (index in 0 until inner.childCount) {
                val child = inner.getChildAt(index)
                if (child.layoutParams.width == oldWidth) {
                    child.layoutParams = child.layoutParams.apply { width = if (shown) -1 else full }
                }
            }
        }
    }
    private val desk = DeskRenderer(this)
    private var confirmation: android.app.Dialog? = null
    private val trail = DeskTrail()
    private var entry: DeskShortcut? = null
    private var visit: TrialVisit? = null
    @Volatile internal var trialScan: TrialVisit? = null
        private set
    @Volatile var scan: Long? = null
        private set
    private val back = object: OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            if (step == CheckIn.SENDING && visit == null) return
            when {
                step == CheckIn.DESK -> if (!formDock.close()) deskBack()
                step == CheckIn.LOGIN -> keyboard?.back()
                else -> select(CheckIn.HOME)
            }
        }
    }

    init {
        panel.addView(inner)
        val root = panel.parent as LinearLayout
        val index = root.indexOfChild(panel)
        if (split) {
            // Mount once, before any EditText can receive focus. Hiding the
            // dock gives the entire row back to the scrollable form.
            val row = LinearLayout(host).apply {
                isBaselineAligned = false
                gravity = Gravity.CENTER
                visibility = panel.visibility
            }
            val original = panel.layoutParams
            root.removeView(panel)
            root.addView(row,index,original)
            row.addView(panel,LinearLayout.LayoutParams(0,-1,1f))
            panel.visibility = View.VISIBLE
            row.addView(formDock.view,LinearLayout.LayoutParams(dp(window.dockWidth),-2))
            formArea = row
        } else {
            root.addView(formDock.view,index+1,LinearLayout.LayoutParams(-1,-2))
            formArea = panel
        }
        previousButton.isAllCaps = false
        previousButton.setOnClickListener { deskBack() }
        bottom.isAllCaps = false
        bottom.setOnClickListener { select(CheckIn.HOME) }
        host.onBackPressedDispatcher.addCallback(host,back)
    }

    internal fun dp(value: Int) = (value * host.resources.displayMetrics.density).roundToInt()

    internal val wide get() = window.wide
    internal val landscape get() = window.landscape
    internal val split get() = window.split
    internal val sideInset get() = window.sideInset

    private var centeredPreview = false

    internal fun showCamera(visible: Boolean, statusOnly: Boolean = false, centered: Boolean = false) {
        capture.visibility = if (visible || statusOnly) View.VISIBLE else View.GONE
        frame.visibility = if (visible) View.VISIBLE else View.GONE
        if (centeredPreview != centered) {
            centeredPreview = centered
            feedbackPanel.setPadding(dp(20),dp(if (centered) 10 else 17),dp(20),0)
            if (centered) {
                // Reserve one line so changing instructions never resize the camera.
                message.minHeight = dp(scale(if (wide) 44f else 36f).roundToInt())
                message.maxLines = 1
                message.setAutoSizeTextTypeUniformWithConfiguration(
                    15,scale(if (wide) 28f else 22f).roundToInt(),1,android.util.TypedValue.COMPLEX_UNIT_SP)
            } else {
                message.setAutoSizeTextTypeWithDefaults(TextView.AUTO_SIZE_TEXT_TYPE_NONE)
                message.minHeight = 0
                message.maxLines = Int.MAX_VALUE
                message.textSize = 22f
            }
        }
        if (!split) return
        val beside = visible && !centered
        val direction = if (beside) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
        val footerDirection = if (visible) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
        // Keep home and help in one row below the live preview.
        val help = host.findViewById<LinearLayout>(R.id.assistBar)
        val nav = bottom.parent as LinearLayout
        val footer = help.parent as LinearLayout
        if (capture.orientation == direction && footer.orientation == footerDirection) return
        capture.orientation = direction
        footer.orientation = footerDirection
        footer.gravity = Gravity.CENTER
        footer.setPadding(dp(20),dp(if (visible) 4 else 17),dp(20),dp(10))
        help.layoutParams = if (visible) LinearLayout.LayoutParams(0,-2,2f) else LinearLayout.LayoutParams(-1,-2)
        nav.layoutParams = if (visible) LinearLayout.LayoutParams(0,-2,1f) else LinearLayout.LayoutParams(-1,-2)
        frame.layoutParams = (frame.layoutParams as LinearLayout.LayoutParams).apply {
            width = if (beside) 0 else -1
            height = if (beside) -1 else 0
            weight = if (beside) window.cameraShare else 1f
        }
        feedbackPanel.layoutParams = if (beside) LinearLayout.LayoutParams(0,-1,1f-window.cameraShare)
            else LinearLayout.LayoutParams(-1,-2)
    }

    internal fun resultMark(success:Boolean) {
        val badge = TextView(host).apply {
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            text = if (success) "✓" else "!"
            gravity = Gravity.CENTER
            setTypeface(null,Typeface.BOLD)
            includeFontPadding = false
            textSize = if (wide) 52f else 40f
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(if (success) 0xFF08754D.toInt() else 0xFFB3342C.toInt())
            }
        }
        val side = dp(if (wide) 96 else 76)
        inner.addView(badge,LinearLayout.LayoutParams(side,side).apply {
            gravity = Gravity.CENTER_HORIZONTAL
            topMargin = dp(24)
            bottomMargin = dp(12)
        })
    }

    internal fun deskTop() { panel.scrollTo(0,0) }

    internal fun divider(gap: Int) {
        add(View(host).apply { setBackgroundColor(0xFFDFE3E9.toInt()) },gap,dp(1))
    }

    internal fun add(view: View, gap: Int = 12, height: Int = LinearLayout.LayoutParams.WRAP_CONTENT,
                     pinned: Boolean = false) {
        // A receipt lookup focuses its only field before adding the submit button.
        val width = if (!pinned && split && formDock.view.visibility == View.VISIBLE) -1 else dp(window.contentWidth)
        val target = if (pinned) welcomeActions else inner
        target.addView(view,LinearLayout.LayoutParams(width,height).apply {
            topMargin = dp(gap)
        })
    }

    internal fun label(copy: String, size: Float, color: Int = 0xFF182336.toInt(), bold: Boolean = false,
                      center: Boolean = true, gap: Int = 12, parent: LinearLayout? = null) = TextView(host).apply {
        text = t(copy)
        includeFontPadding = false
        textSize = scale(size)
        gravity = if (center) Gravity.CENTER else Gravity.START
        if (bold) setTypeface(typeface,Typeface.BOLD)
        setTextColor(color)
        isSaveEnabled = false
        if (parent == null) add(this,gap)
        else parent.addView(this,LinearLayout.LayoutParams(-1,-2).apply { topMargin = dp(gap) })
    }

    internal fun button(copy: String, main: Boolean = true, enabled: Boolean = true,
                       pinned: Boolean = false, click: () -> Unit) =
        actionButton(copy,main,enabled,click).also { add(it,16,pinned=pinned) }

    private fun actionButton(copy: String, main: Boolean, enabled: Boolean, click: () -> Unit) = Button(host).apply {
        text = t(copy)
        textSize = scale(if (wide) 24f else 20f)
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
    }

    private fun confirmMember(content: DeskPage) {
        val modal = android.app.Dialog(host)
        confirmation = modal
        modal.requestWindowFeature(android.view.Window.FEATURE_NO_TITLE)
        modal.window?.apply {
            addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
            setBackgroundDrawable(android.graphics.drawable.ColorDrawable(Color.TRANSPARENT))
        }
        val stack = LinearLayout(host).apply {
            orientation = LinearLayout.VERTICAL
            val edge = dp(if (wide) 32 else 22)
            setPadding(edge,edge,edge,edge)
            background = GradientDrawable().apply { cornerRadius = dp(22).toFloat(); setColor(Color.WHITE) }
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        }
        fun paragraph(copy:String, size:Float, title:Boolean) {
            stack.addView(TextView(host).apply {
                text = t(copy)
                textSize = scale(size)
                setTextColor(if (title) 0xFF151D2B.toInt() else 0xFF435368.toInt())
                gravity = Gravity.CENTER
                isSaveEnabled = false
                if (title) { setTypeface(typeface,Typeface.BOLD); isAccessibilityHeading = true }
                setPadding(0,dp(8),0,dp(10))
            },-1,-2)
        }
        paragraph(content.title,if(wide) 32f else 24f,true)
        paragraph(content.detail,if(wide) 22f else 18f,false)
        content.actions.forEachIndexed { index, item ->
            stack.addView(actionButton(item.label,index == 0,true) {
                if (confirmation === modal) openDesk(item.command)
            },LinearLayout.LayoutParams(-1,-2).apply { topMargin = dp(12) })
        }
        modal.setContentView(ScrollView(host).apply { addView(stack) })
        modal.setCanceledOnTouchOutside(false)
        modal.setOnCancelListener { if (confirmation === modal) select(CheckIn.MENU) }
        modal.show()
        modal.window?.setLayout(dp(minOf(570,host.resources.configuration.screenWidthDp - 32)), -2)
        touch(20)
    }

    private data class MenuItem(val title: String, val icon: Int, val available: Boolean, val note: String? = null, val action: () -> Unit)

    private val illustrations = mutableMapOf<Int,android.graphics.Bitmap>()
    internal fun illustration(resource: Int) = illustrations.getOrPut(resource) {
        val file = when (resource) {
            R.drawable.menu_face -> "face"
            R.drawable.menu_login -> "login"
            R.drawable.menu_qr -> "qr"
            R.drawable.menu_room -> "room"
            R.drawable.menu_event -> "event"
            R.drawable.menu_item -> "item"
            R.drawable.menu_clubs -> "clubs"
            R.drawable.menu_history -> "history"
            else -> "guest"
        }
        host.assets.open("menu/$file.png").use { checkNotNull(BitmapFactory.decodeStream(it)) }
    }

    private fun landscapeMenu(attendance: List<MenuItem>, services: List<List<MenuItem>>) {
        val group = LinearLayout(host).apply { isBaselineAligned = false }
        val available = host.resources.configuration.screenHeightDp - if (support.large) 322 else 306
        fun column(title: String, rows: List<List<MenuItem>>, primary: Boolean) {
            if (rows.isEmpty()) return
            val panel = LinearLayout(host).apply { orientation = LinearLayout.VERTICAL }
            label(title,18f,0xFF52647D.toInt(),true,false,0,panel).isAccessibilityHeading = true
            val height = window.menuRowHeight(rows.size,if (primary) services.size else attendance.size,available)
            rows.forEach { menuRow(it,primary,panel,height) }
            group.addView(panel,LinearLayout.LayoutParams(0,-2,if (primary) 0.36f else 0.64f).apply {
                if (group.childCount > 0) marginStart = dp(32)
            })
        }
        column("출석 체크",attendance.map { listOf(it) },true)
        column("이용 신청",services,false)
        add(group,22)
    }

    private fun menuRow(entries: List<MenuItem>, attendance: Boolean = false,
                        panel: LinearLayout? = null, rowHeight: Int = 0) {
        val grouped = panel != null
        if (entries.isEmpty()) return
        val config = host.resources.configuration
        val space = (config.screenWidthDp - sideInset*2) / entries.size
        val compact = attendance && entries.size == 3 && space < 180
        val inline = grouped || !attendance && space >= (if (support.large) 338 else 272)
        val rowLayout = inline || (entries.size == 1 && space >= 320) || (landscape && attendance && space > 270)
        val tall = wide && config.screenHeightDp >= 930
        val size = when {
            grouped -> if (attendance) 64 else 52
            compact -> 54
            split -> if (attendance) 76 else 54
            landscape -> if (attendance) 56 else 47
            attendance -> if (tall) 110 else if (wide) 86 else 68
            inline -> if (tall) 74 else 58
            else -> if (wide) 72 else 54
        }
        val row = LinearLayout(host).apply {
            orientation = LinearLayout.HORIZONTAL
            isBaselineAligned = false
            gravity = Gravity.CENTER
        }
        for (entry in entries) {
            val item = LinearLayout(host).apply {
                orientation = if (rowLayout) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
                gravity = if (inline) Gravity.CENTER_VERTICAL or Gravity.START else Gravity.CENTER
                minimumHeight = dp(when {
                    grouped -> rowHeight
                    split && attendance -> 122
                    landscape -> if (rowLayout) 82 else 105
                    attendance -> if (tall) 222 else if (wide) 170 else 136
                    inline -> if (tall) 114 else 92
                    else -> if (tall) 150 else if (wide) 118 else 100
                })
                val pad = dp(if (landscape || (!wide && !attendance)) 6 else if (attendance && tall) 18 else 10)
                if (grouped) setPadding(dp(18),pad,dp(18),pad)
                else setPadding(dp(if (inline || compact) 4 else 8),pad,dp(if (compact) 4 else 8),pad)
                isSaveEnabled = false
                contentDescription = t(entry.title) + (entry.note?.let { ", " + t(it) } ?: "")
                isFocusable = true
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
                background = RippleDrawable(ColorStateList.valueOf(0x1F121923),GradientDrawable().apply {
                    if (grouped) {
                        setColor(if (attendance) 0xFFEFF5FF.toInt() else Color.WHITE)
                        if (!attendance) setStroke(dp(1),0xFFDCE3EC.toInt())
                    } else setColor(if (attendance) 0xFFF4F5F7.toInt() else Color.WHITE)
                    cornerRadius = dp(if (grouped) 18 else if (attendance) 26 else 16).toFloat()
                },null)
                addView(ImageView(host).apply {
                    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                    setImageBitmap(illustration(entry.icon))
                },dp(size),dp(size))
                val gap = dp(if (grouped) 14 else if (landscape) 7 else if (wide) 15 else 9)
                addView(TextView(host).apply {
                    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                    text = t(entry.title)
                    includeFontPadding = false
                    textSize = scale(when {
                        compact -> if (space < 125) 16f else 19f
                        split -> if (attendance) 25f else 20f
                        landscape -> if (attendance) 22f else 18f
                        attendance -> if (wide) 28f else 20f
                        else -> if (wide) 23f else 17f
                    })
                    setTypeface(typeface,Typeface.BOLD)
                    setTextColor(0xFF151D2B.toInt())
                    gravity = if (inline) Gravity.START or Gravity.CENTER_VERTICAL else Gravity.CENTER
                },LinearLayout.LayoutParams(if (inline) 0 else LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                    if (inline) weight = 1f
                    if (rowLayout) marginStart = gap else topMargin = gap
                })
                entry.note?.let { notice ->
                    addView(TextView(host).apply {
                        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                        text = t(notice)
                        textSize = scale(if (compact) 13f else 16f)
                        setTextColor(0xFF52647D.toInt())
                        setPadding(if (rowLayout) dp(12) else 0,if (rowLayout) 0 else dp(4),0,0)
                        gravity = Gravity.CENTER
                    })
                }
                if (inline && (!grouped || attendance && entry.note == null)) {
                    addView(TextView(host).apply {
                        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                        text = "›"
                        textSize = 32f
                        setTextColor(if (grouped) accent else 0xFF758296.toInt())
                    })
                }
                setOnClickListener { entry.action() }
                isEnabled = entry.available
                alpha = if (entry.available) 1f else 0.4f
                accessibilityDelegate = object : View.AccessibilityDelegate() {
                    override fun onInitializeAccessibilityNodeInfo(host: View, info: android.view.accessibility.AccessibilityNodeInfo) {
                        super.onInitializeAccessibilityNodeInfo(host,info)
                        info.className = Button::class.java.name
                    }
                }
            }
            row.addView(item,LinearLayout.LayoutParams(0,LinearLayout.LayoutParams.MATCH_PARENT,1f).apply {
                if (row.childCount > 0) marginStart = dp(if (grouped) 12 else if (wide) 16 else 10)
            })
        }
        if (panel != null) panel.addView(row,LinearLayout.LayoutParams(-1,-2).apply { topMargin = dp(12) })
        else add(row,if (inline || landscape) 4 else if (wide) 12 else 8)
    }

    private fun welcome(current: Screen) {
        val config = host.resources.configuration
        val tall = config.screenHeightDp >= 810
        val room = config.screenWidthDp - sideInset*2
        val title = edition.title(support.language.code,t("{기관명}에\n방문하신 것을 환영합니다!"),current.options.welcomeName)
        val points = (room / 11.65f).coerceIn(25f, if(tall) 64f else if (split) 52f else if (landscape) 36f else 48f)
        val top = if (tall) (config.screenHeightDp * .085).roundToInt() else if (landscape) 4 else 16
        label("",points,0xFF151B27.toInt(),true,false,top).apply {
            text = title
            isAccessibilityHeading = true
            letterSpacing = -.038f
            setLineSpacing(0f,1.13f)
        }
        val dedicated = current.purpose != Purpose.ATTENDANCE
        val ready = dedicated || current.options.available || current.state == "ready"
        // Keep the primary action below the scrollable greeting, even for long organization names.
        welcomeActions.visibility = View.VISIBLE
        if (!ready) {
            label("이용 준비 중",26f,bold=true)
            label("기관 담당자에게 문의해 주세요.",19f)
        }
        support.languages()
        if (!ready) return
        button(if (dedicated) current.purpose.title else "시작하기",pinned=true) {
            select(if (dedicated) CheckIn.FACE else CheckIn.MENU)
        }.apply {
            textSize = scale(if (wide) 32f else 25f)
            setTypeface(typeface,Typeface.BOLD)
            minHeight = dp(if (wide && tall) 98 else if (landscape) 64 else 76)
            setCompoundDrawablesRelativeWithIntrinsicBounds(0,0,R.drawable.start_arrow,0)
            compoundDrawablePadding = dp(8)
            setPaddingRelative(dp(48),dp(8),dp(14),dp(8))
            background = RippleDrawable(ColorStateList.valueOf(0x33000000),GradientDrawable().apply {
                cornerRadius = dp(if (wide) 22 else 16).toFloat()
                setColor(accent)
            },null)
            stateListAnimator = null
        }
        if (tall) add(Space(host),10,1,pinned=true)
    }

    internal fun restart() = select(CheckIn.HOME)

    private fun homeMenu(current: Screen) {
        val opts = current.options
        val muted = 0xFF52647D.toInt()
        if ((!landscape || split) && opts.heading.isNotBlank()) label("",if (wide) 20f else 17f,muted,center=false).text = opts.heading
        label(if (opts.shortcuts.isEmpty() && !opts.frontdesk) "출석 방법을 선택하세요" else "이용할 서비스를 선택하세요",
            if (split) 30f else if (wide && !landscape) 34f else 25f,bold=true,center=false,gap=if (landscape) 1 else 8).isAccessibilityHeading = true
        if (support.large && !landscape) label("원하는 메뉴를 누르면 다음 단계가 표시돼요.",if(wide) 19f else 16f,
            muted,center=false,gap=12)
        val permit = current.trial?.takeIf { current.online && epoch() < it.expires }
        val canScan = current.state == "ready" || opts.face || permit != null
        var notice: TextView? = null
        val attendance = buildList {
            if (canScan || opts.showsFace) {
                val status = if (canScan) null else if (opts.faceStatus == "unsupported") "지원 안 됨" else "준비 중"
                add(MenuItem("얼굴 인증",R.drawable.menu_face,true,status) {
                    if (permit != null) startTrial(TrialMode.ATTEND)
                    else if (canScan) select(CheckIn.FACE)
                    else notice?.let { it.visibility = if (it.visibility == View.GONE) View.VISIBLE else View.GONE }
                })
            }
            if (opts.qr) add(MenuItem("QR 출석",R.drawable.menu_qr,current.online) { select(CheckIn.QR) })
            if (opts.login) add(MenuItem("회원 로그인",R.drawable.menu_login,current.online) { select(CheckIn.LOGIN) })
        }
        val shortcuts = opts.shortcuts.map { entry ->
            val icon = when (entry) {
                DeskShortcut.ROOM -> R.drawable.menu_room
                DeskShortcut.EVENT -> R.drawable.menu_event
                DeskShortcut.ITEM -> R.drawable.menu_item
                DeskShortcut.CLUBS -> R.drawable.menu_clubs
                DeskShortcut.HISTORY -> R.drawable.menu_history
                DeskShortcut.JOIN -> R.drawable.menu_login
            }
            MenuItem(opts.display(entry),icon,current.online) {
                shortcut = entry
                if (entry == DeskShortcut.JOIN) {
                    service = true
                    this.entry = entry
                    openDesk()
                } else select(CheckIn.SERVICE)
            }
        }
        val desk = if (opts.guestDesk) listOf(
            MenuItem("신청 내역",R.drawable.menu_history,current.online) {
                shortcut=DeskShortcut.HISTORY
                select(CheckIn.SERVICE)
            },
            MenuItem("현장 접수",R.drawable.menu_desk,current.online) { select(CheckIn.SERVICE) }
        ) else emptyList()
        val grouped = split && (shortcuts.isNotEmpty() || desk.isNotEmpty())
        if (grouped) {
            landscapeMenu(attendance,window.serviceRows(shortcuts,desk))
        } else {
            if (!landscape && attendance.isNotEmpty() && opts.shortcuts.isNotEmpty()) {
                label("출석 체크",if (wide) 20f else 16f,muted,true,false,24).isAccessibilityHeading = true
            }
            val width = host.resources.configuration.screenWidthDp - sideInset * 2
            val methodColumns = when {
                support.large && width < 550 -> 1
                width >= 310 -> 3
                else -> 2
            }
            attendance.chunked(methodColumns).forEach { menuRow(it,attendance=true) }
        }
        if (opts.showsFace && !canScan) {
            val next = if (current.online && (opts.login || opts.qr)) "다른 출석 방법을 선택해 주세요."
                else "기관 담당자에게 문의해 주세요."
            notice = label("",if (wide) 19f else 16f,muted,center=false).apply {
                visibility = View.GONE
                accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
                text = t(opts.faceNotice) + " " + t(next)
            }
        }
        if (!grouped) {
            if (opts.shortcuts.isNotEmpty()) {
                if (!landscape) label("이용 신청",if (wide) 20f else 16f,muted,true,false,if (wide) 22 else 14).isAccessibilityHeading = true
                shortcuts.chunked(window.shortcutColumns(shortcuts.size,support.large)).forEach { menuRow(it) }
            }
            if (opts.guestDesk) {
                divider(if (landscape) 5 else if (wide) 20 else 10)
                menuRow(desk)
            }
        }
        if (!current.online) label("회원 확인과 현장 접수는 인터넷 연결이 필요합니다.",17f)
    }

    internal fun onInteraction() {
        if (step == CheckIn.MENU || (step == CheckIn.HOME && support.customized)) touch()
    }

    internal fun touch(seconds: Long = step.seconds) {
        handler.removeCallbacks(reset)
        val timeout = if (step == CheckIn.HOME && support.customized) 60L else seconds
        if (timeout > 0) handler.postDelayed(reset,minOf(timeout*1000, authorizationLeft()))
    }

    private fun clearFields() {
        confirmation?.dismiss()
        confirmation = null
        formDock.reset()
        keyboard?.close()
        keyboard = null
        host.getSystemService(InputMethodManager::class.java)?.hideSoftInputFromWindow(panel.windowToken,0)
        inner.clearFocus()
        for (idx in 0 until inner.childCount) {
            val child = inner.getChildAt(idx)
            if (child is EditText) child.text.clear()
        }
        inner.removeAllViews()
        welcomeActions.visibility = View.GONE
        welcomeActions.removeAllViews()
        panel.scrollTo(0,0)
    }

    private fun authorizationLeft(): Long {
        val end = visit?.until
        if (end != null) return (end*1000-System.currentTimeMillis()).coerceAtLeast(0)
        return grant?.remaining(SystemClock.elapsedRealtime(),System.currentTimeMillis()) ?: Long.MAX_VALUE
    }

    private fun endGrant(token: String?) {
        if (token!=null && !worker.isShutdown) worker.execute {
            runCatching { station.terminalPost("member-end",JSONObject().put("grant",token)) }
        }
    }

    private fun clearDesk() {
        endGrant(grant?.value)
        grant=null
        service=false
        shortcut=null
        entry=null
        trail.clear()
        page=null
        answers=emptyMap()
        warning=""
    }

    fun leavePrivateStep(requestingCamera: Boolean) {
        // Only the system permission sheet may keep a pending camera step.
        if (requestingCamera && (step == CheckIn.FACE || step == CheckIn.QR)) return
        if (step != CheckIn.HOME || support.customized) select(CheckIn.HOME)
    }

    fun close() {
        finishTrial()
        support.close()
        desk.clearPhotos()
        illustrations.clear()
        surface.background = null
        clearDesk()
        id++
        screen = null
        step = CheckIn.HOME
        scan = null
        back.isEnabled = false
        clearFields()
        handler.removeCallbacks(reset)
        formArea.visibility = View.GONE
        bottom.visibility = View.GONE
        previousButton.visibility = View.GONE
        showCamera(false)
        guide.visibility = View.GONE
        message.visibility = View.GONE
        hint.visibility = View.GONE
        setting.visibility = View.GONE
        heading.visibility = View.GONE
        worker.execute { station.choseFace = false }
    }

    fun update(value: Screen, color: Int): Boolean {
        val previous = screen
        if (!value.paired) {
            finishTrial()
            accent = color
            screen = value
            if (previous?.paired != false || step == CheckIn.SENDING || previous.message != value.message)
                select(CheckIn.HOME)
            return true
        }
        if (!value.hasMenu) {
            if (previous != null) close()
            return false
        }
        val refresh = previous == null || !previous.paired || previous.options != value.options || previous.purpose != value.purpose || previous.trial != value.trial ||
            (previous.state != value.state && step != CheckIn.FACE) || previous.online != value.online || accent != color
        accent = color
        screen = value.copy(greeting=null)
        support.sync(value.assistance)
        if (refresh) select(CheckIn.HOME)
        if (step == CheckIn.FACE && value.message in setOf("attended","already_attended","queued","allow","redeemed","already_used")) {
            touch(5)
        }
        return step != CheckIn.FACE || trialScan != null
    }

    fun cameraUnavailable(): Boolean {
        if (screen == null) return false
        val face = trialScan
        if (face != null) trialFailed(face, Retry("camera"))
        else if (step == CheckIn.QR || step == CheckIn.FACE) select(CheckIn.ERROR,
            CheckInResult("카메라를 사용할 수 없습니다. 권한과 연결 상태를 확인해 주세요."))
        return true
    }

    private fun setupStep(next: CheckIn, current: Screen) {
        id++
        step = next
        scan = null
        camera(false)
        clearFields()
        clearDesk()
        support.close()
        support.reset(WelcomeEdition())
        back.isEnabled = step == CheckIn.LOGIN
        surface.background = null
        inner.gravity = Gravity.CENTER
        formArea.visibility = View.VISIBLE
        showCamera(false)
        listOf(heading,setting,message,hint,guide,animation,bottom,previousButton).forEach {
            it.visibility = View.GONE
        }
        touch()
        when (step) {
            CheckIn.LOGIN -> keyboard = MemberKeyboard(this,false,"키오스크 로그인",{
                select(CheckIn.HOME)
            },kiosk=true) { account, password ->
                select(CheckIn.SENDING)
                worker.execute { station.loginKiosk(account,password) }
            }
            CheckIn.SENDING -> add(KioskSkeleton(host).display(LoadingLayout.STARTUP,::t),0,dp(280))
            else -> {
                label("키오스크를 연결해 주세요",if (wide) 38f else 26f,bold=true)
                    .isAccessibilityHeading = true
                label("기관 관리자가 이 키오스크에 발급한\n아이디와 비밀번호로 로그인하세요.",
                    if (wide) 21f else 17f,0xFF505E73.toInt())
                val reason = when (current.message) {
                    "unpaired" -> null
                    "wiped" -> "이 기기의 연결이 해제됐습니다."
                    "hardware_key" -> "보안 키를 지원하는 기기에서 연결해 주세요."
                    "account_storage" -> "저장된 연결 정보를 확인할 수 없습니다. 기기를 잠금 해제하고 다시 시도해 주세요."
                    "account_invalid" -> "키오스크 아이디와 비밀번호를 확인해 주세요."
                    "account_disabled" -> "관리자에게 키오스크 사용 권한을 확인해 주세요."
                    "account_in_use" -> "연결되었거나 중지된 계정입니다. 새 기기는 관리자 페이지에서 교체해 주세요."
                    "account_platform" -> "이 계정의 운영체제가 Android인지 확인해 주세요."
                    "account_wait" -> "로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요."
                    "account_network" -> "연결을 확인할 수 없습니다. 네트워크를 확인하고 다시 시도해 주세요."
                    else -> "연결 정보를 확인하고 다시 시도해 주세요."
                }
                if (reason != null) label(reason,if (wide) 19f else 16f,0xFFA52A26.toInt())
                    .accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
                button("키오스크 로그인") { select(CheckIn.LOGIN) }
                button("일회용 연결 정보로 연결",main=false) { host.setup() }
            }
        }
    }

    private fun select(next: CheckIn, result: CheckInResult? = null, keepPreferences: Boolean = false,
                       retake: TrialVisit? = null) {
        val current = screen ?: return
        val previousTrial = visit?.mode
        if (next == CheckIn.HOME || next == CheckIn.MENU || next == CheckIn.DONE ||
            (next == CheckIn.ERROR && (retake == null || retake !== visit || retake.mode != TrialMode.ENROLL)))
            finishTrial()
        if (!current.paired) return setupStep(next,current)
        if (next == CheckIn.HOME && !keepPreferences) {
            edition=station.updates.enter()
            support.reset(edition)
        }
        host.findViewById<TextView>(R.id.network).text = t(if (current.online) "온라인" else "오프라인")
        host.findViewById<View>(R.id.headerSettings).contentDescription = t("관리자 메뉴")
        previousButton.visibility = View.GONE
        bottom.text = t(if (visit?.admin == true) "잠그고 나가기" else "처음으로")
        bottom.textSize = scale(if (wide) 20f else 16f)
        val trial = visit
        trialScan = if (next == CheckIn.FACE) trial else null
        // No modal help overlay may hide a live verification.
        support.show(if (trialScan != null) CheckIn.SENDING else next,current.online)
        if(next==CheckIn.HOME || next==CheckIn.MENU || next==CheckIn.ERROR) clearDesk()
        if(next==CheckIn.SERVICE) { service=true; entry=shortcut }
        id++
        scan = if (next == CheckIn.QR) id else null
        step = next
        surface.background = when {
            next != CheckIn.HOME -> null
            edition.background=="white" -> android.graphics.drawable.ColorDrawable(Color.WHITE)
            else -> backdrop.apply { light=edition.background=="light" }
        }
        inner.gravity = if (next == CheckIn.HOME) Gravity.CENTER_HORIZONTAL or Gravity.TOP else Gravity.CENTER
        back.isEnabled = next != CheckIn.HOME
        clearFields()
        if (next == CheckIn.FACE && trial?.mode == TrialMode.ENROLL) {
            // The grant remains a hard limit. A generic one-minute UI timeout
            // must not interrupt an enrolment that is still authorised.
            touch((trial.until - epoch()).coerceAtLeast(1))
        } else touch()
        val useCamera = next == CheckIn.FACE || next == CheckIn.QR
        worker.execute {
            station.choseFace = next == CheckIn.FACE && trial == null
            station.resetCapture()
        }
        val centered = window.centerPreview(next == CheckIn.FACE, trial?.mode == TrialMode.ENROLL)
        showCamera(useCamera,centered=centered)
        guide.showTrial(null)
        guide.visibility = if (next == CheckIn.FACE) View.VISIBLE else View.GONE
        animation.update(emptyList())
        animation.visibility = View.GONE
        message.visibility = frame.visibility
        hint.visibility = if (centered) View.GONE else frame.visibility
        formArea.visibility = if (useCamera) View.GONE else View.VISIBLE
        val root = next == CheckIn.HOME || next == CheckIn.MENU
        setting.visibility = if (root) View.VISIBLE else View.GONE
        heading.visibility = if (root || next in setOf(CheckIn.LOGIN, CheckIn.REVIEW, CheckIn.DESK, CheckIn.TICKET, CheckIn.RECEIPT, CheckIn.SENDING) ||
            (trialScan != null && landscape) || (useCamera && split)) View.GONE else View.VISIBLE
        bottom.visibility = if (root || (next == CheckIn.SENDING && trial == null)) View.GONE else View.VISIBLE
        bottom.setTextColor(accent)
        heading.text = t(when (next) {
            CheckIn.HOME, CheckIn.MENU -> ""
            CheckIn.LOGIN -> if (service) (shortcut?.title ?: "현장 접수") else "출석 체크"
            CheckIn.QR -> if (service) "회원 확인" else "QR 출석"
            CheckIn.SERVICE -> shortcut?.let { current.options.display(it) } ?: "현장 접수"
            CheckIn.DESK,CheckIn.RECEIPT,CheckIn.TICKET -> "현장 접수"
            CheckIn.FACE -> trial?.mode?.title ?: "얼굴인식"
            CheckIn.ERROR, CheckIn.DONE -> previousTrial?.title ?: "출석 체크"
            else -> "출석 체크"
        })
        heading.textSize = scale(if (wide) 30f else 24f)
        when (next) {
            CheckIn.HOME -> welcome(current)
            CheckIn.MENU -> homeMenu(current)
            CheckIn.SERVICE -> {
                val history = shortcut == DeskShortcut.HISTORY
                val clubs = shortcut == DeskShortcut.CLUBS
                val facility = current.options.facilityVisit && shortcut == DeskShortcut.ROOM
                label(if (clubs || facility) "회원 확인 방법을 선택하세요" else if (history) "어떻게 조회할까요?" else "어떻게 신청할까요?",
                    if(wide) 38f else 26f,bold=true,center=false).isAccessibilityHeading = true
                val options = current.options.methodsFor(shortcut).map { method ->
                    when(method) {
                        EntryMethod.LOGIN -> MenuItem("회원 로그인",R.drawable.menu_login,true) { select(CheckIn.LOGIN) }
                        EntryMethod.QR -> MenuItem("회원 QR",R.drawable.menu_qr,true) { select(CheckIn.QR) }
                        EntryMethod.GUEST -> MenuItem(if (history) "접수번호 조회" else if (facility) "회원 정보로 확인" else "비회원 신청",
                            if (history) R.drawable.menu_history else R.drawable.menu_desk,true) { openDesk() }
                    }
                }
                options.chunked(if (wide && !support.large) 3 else if (options.size==2) 2 else 1).forEach { menuRow(it,attendance=true) }
                label(if (facility) "회원 확인 후 공간 이용을 시작하거나 종료할 수 있어요." else if (clubs) "회원 확인 후 가입 신청과 활동 출석을 할 수 있어요." else if (history) "비회원은 신청할 때 받은 접수번호를 준비해 주세요." else "출석은 서비스 메뉴에서 따로 해 주세요.",
                    if (wide) 20f else 17f,0xFF52647D.toInt(),gap=24)
            }
            CheckIn.DESK, CheckIn.RECEIPT, CheckIn.TICKET -> {
                page?.let { if (it.confirmation && warning.isEmpty()) confirmMember(it) else desk.show(it,answers,warning) }
                if (next == CheckIn.DESK && (trail.available || entry != null)) {
                    previousButton.apply {
                        text = t("이전")
                        textSize = scale(if (wide) 20f else 16f)
                        setTextColor(accent)
                        visibility = View.VISIBLE
                    }
                }
            }
            CheckIn.FACE, CheckIn.QR -> {
                message.setTextColor(0xFF182336.toInt())
                message.text = t(if (next == CheckIn.FACE) "카메라를 바라봐 주세요." else "회원 QR을 카메라에 보여 주세요.")
                if (trial != null) {
                    guide.showTrial(emptyList())
                    hint.visibility = if (centered || (landscape && !split)) View.GONE else View.VISIBLE
                    hint.text = t(if (trial.mode == TrialMode.ENROLL) "정면 확인 중" else "카메라를 직접 바라봐 주세요")
                } else {
                    hint.text = if (next == CheckIn.FACE) host.getString(R.string.privacy)
                        else t("회원 웹에 로그인하고 QR 코드 생성을 눌러 주세요.")
                }
            }
            CheckIn.LOGIN -> if (trial == null) login() else {
                if (result != null) label(result.message,18f,0xFFA52A26.toInt())
                    .accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
                keyboard = MemberKeyboard(this,true,trial.mode.title,{ select(CheckIn.HOME) }) { account,password ->
                    trialRequest(trial,{ login(account,password) }) { name ->
                        select(CheckIn.REVIEW,CheckInResult("",name))
                    }
                }
            }
            CheckIn.REVIEW -> trialReview(checkNotNull(trial),checkNotNull(result?.name),current.options.qr) { personal, biometric ->
                if (visit !== trial || step != CheckIn.REVIEW) return@trialReview
                if (trial.mode == TrialMode.WITHDRAW) {
                    trialRequest(trial,{ withdraw() }) { select(CheckIn.DONE,it) }
                } else if (personal && biometric) {
                    trialRequest(trial,{ prepare(personal,biometric) }) { select(CheckIn.FACE) }
                }
            }
            CheckIn.SENDING -> {
                val height = (host.resources.configuration.screenHeightDp-162).coerceIn(200,850)
                add(KioskSkeleton(host).display(loading,::t),0,dp(height))
            }
            CheckIn.DONE, CheckIn.ERROR -> {
                val feedback = checkNotNull(result)
                val color = if (next == CheckIn.DONE) 0xFF08754D.toInt() else 0xFFA52A26.toInt()
                resultMark(next == CheckIn.DONE)
                label(feedback.message,if (wide) 36f else 27f,color,true).accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
                feedback.name?.let { label(it,if (wide) 30f else 24f,bold=true) }
                feedback.moment?.let {
                    val whenSeen = Instant.ofEpochSecond(it).atZone(ZoneId.of("Asia/Seoul"))
                    label(whenSeen.format(DateTimeFormatter.ofPattern("M월 d일 HH:mm:ss")),if (wide) 24f else 19f)
                }
            }
        }
        camera(useCamera)
    }

    internal fun manageTrial(withdraw: Boolean, expires: Long) =
        startTrial(if (withdraw) TrialMode.WITHDRAW else TrialMode.ENROLL,expires)

    private fun startTrial(mode: TrialMode, operatorUntil: Long = 0L): Boolean {
        val current = screen ?: return false
        val permit = current.trial ?: return false
        if (!TrialPermit.enabled || !current.online || !current.hasMenu || visit != null ||
            step !in setOf(CheckIn.HOME,CheckIn.MENU,CheckIn.ERROR)) return false
        val task = TrialVisit(permit,mode,operatorUntil)
        if (task.until <= epoch()) {
            worker.execute { station.refreshView() }
            return false
        }
        visit = task
        if (task.admin) select(CheckIn.LOGIN)
        else trialRequest(task,{ prepare() }) { select(CheckIn.FACE) }
        return true
    }

    private fun finishTrial() {
        val task = visit ?: return
        task.cancelled = true
        visit = null
        trialScan = null
        guide.showTrial(null)
        animation.update(emptyList())
        worker.execute { station.finishTrial(task) }
    }

    private fun <T> trialRequest(task: TrialVisit, action: TrialFlow.() -> T, success: (T) -> Unit) {
        if (visit !== task || task.cancelled) return
        val loggingIn = step == CheckIn.LOGIN
        loading = LoadingLayout.RESULT
        select(CheckIn.SENDING)
        val generation = id
        worker.execute {
            if (task.cancelled || id != generation) return@execute
            val response = runCatching { station.trial(task).action() }
            host.runOnUiThread {
                if (task.cancelled || id != generation || visit !== task) return@runOnUiThread
                response.onSuccess(success).onFailure { trialFailed(task,it,loggingIn) }
            }
        }
    }

    internal fun trialFeedback(task: TrialVisit, feedback: TrialFeedback, boxes: List<TrialBox>) {
        if (trialScan !== task || task.cancelled) return
        guide.showTrial(boxes)
        val stage = feedback.preparation?.let(::t)
        val action = t(feedback.message)
        val instruction = if (task.mode == TrialMode.ENROLL && landscape && !split && stage != null) "$stage · $action" else action
        if (message.text != instruction) message.text = instruction
        if (task.mode == TrialMode.ENROLL && feedback.progress.size == 5) {
            val help = when {
                feedback.rechecking -> t("촬영한 방향은 유지돼요. 안내에 따라 다시 확인해 주세요.")
                stage != null -> stage
                else -> t("남은 방향만 가볍게 움직여 주세요.")
            }
            if (hint.text != help) hint.text = help
            animation.update(feedback.progress,listOf("정면","왼쪽","오른쪽","위","아래").map(::t))
        }
    }

    internal fun trialSending(task: TrialVisit) {
        if (trialScan !== task || task.cancelled) return
        loading = LoadingLayout.RESULT
        select(CheckIn.SENDING)
    }

    internal fun trialComplete(task: TrialVisit, outcome: Result<CheckInResult>) {
        if (visit !== task || task.cancelled || step !in setOf(CheckIn.FACE,CheckIn.SENDING)) return
        outcome.onSuccess { select(CheckIn.DONE,it) }.onFailure { trialFailed(task,it) }
    }

    private fun trialFailed(task: TrialVisit, error: Throwable, loggingIn: Boolean = false) {
        if (visit !== task || task.cancelled) return
        if (error is TrialRetake && task.mode == TrialMode.ENROLL && task.until > epoch()) {
            select(CheckIn.ERROR,CheckInResult(trialFailure(error.reason)),retake=task)
            button("다시하기") {
                if (visit === task && !task.cancelled && step == CheckIn.ERROR)
                    trialRequest(task,{ retake() }) { select(CheckIn.FACE) }
            }
            return
        }
        val reason = (error as? Retry)?.reason
        val result = CheckInResult(trialFailure(reason))
        if (reason == "credentials" && loggingIn && task.admin && task.until > epoch()) {
            select(CheckIn.LOGIN,result)
            return
        }
        select(CheckIn.ERROR,result)
        if (reason == "empty") label("오른쪽 위 설정에서 관리자 키를 입력하고 ‘회원 얼굴 등록’을 선택해 주세요.",18f)
        if (!task.admin) {
            if (reason !in listOf("empty","full","disabled")) button("다시하기") {
                if (!startTrial(TrialMode.ATTEND)) select(CheckIn.MENU)
            }
            button("다른 출석 방법 선택",main=false) { select(CheckIn.MENU) }
        } else if (reason !in listOf("linked","enrolled","full","limited","absent")) {
            button("다시하기") { select(CheckIn.HOME); host.setup() }
        }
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
            textSize = scale(if (wide) 25f else 20f)
            setTextColor(0xFF151D2B.toInt())
            setHintTextColor(0xFF5A6574.toInt())
            hint = t(title) + " · " + t("입력")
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
        val title = if (service) shortcut?.title ?: "현장 접수" else "출석 체크"
        keyboard = MemberKeyboard(this,service,title,{
            select(if (service) CheckIn.SERVICE else CheckIn.MENU)
        }) { account, password ->
            submit("member-login",JSONObject().put("login",account).put("password",password))
        }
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
            select(if (original != null && original != DeskShortcut.JOIN) CheckIn.SERVICE else CheckIn.MENU)
        }
    }

    internal fun openDesk(command:String="",values:Map<String,String> = emptyMap()) {
        if (step==CheckIn.SENDING && grant==null) return
        sendDesk(command, values)
    }

    private fun sendDesk(command:String,values:Map<String,String>) {
        answers=page?.retained(values).orEmpty()
        val fields=JSONObject().put("request_id",java.util.UUID.randomUUID().toString())
            .put("command",command).put("values",JSONObject(values))
        grant?.let { fields.put("grant",it.value) }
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
            if (next.finished) { trail.clear(); entry=null } else page?.let {
                if (it.calendar == null || next.calendar == null) trail.push(it,answers)
            }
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
            warning=data.optString("reason","입력한 내용을 확인해 주세요.")
            select(CheckIn.DESK)
        } else select(CheckIn.ERROR,CheckInResult("연결 상태와 접수 내역을 확인해 주세요."))
    }

    private fun submit(operation: String, fields: JSONObject) {
        if (authorizationLeft() == 0L) { select(CheckIn.HOME); return }
        val current = grant
        if(service && operation!="desk") fields.put("intent","service")
        loading = LoadingLayout.destination(service,shortcut,page,fields.optString("command"))
        select(CheckIn.SENDING)
        val generation = id
        worker.execute {
            val sent = SystemClock.elapsedRealtime()
            fun post(): JSONObject? {
                if (id != generation || current?.remaining(SystemClock.elapsedRealtime(),System.currentTimeMillis()) == 0L) return null
                return runCatching { station.terminalPost(operation,fields) }.getOrNull()
            }
            val data=post() ?: if(operation=="desk") post() else null
            val token = if (operation != "desk") DeskGrant.verified(data) else null
            host.runOnUiThread {
                if(id!=generation || screen==null) {
                    endGrant(token)
                    return@runOnUiThread
                }
                if(authorizationLeft() == 0L) select(CheckIn.HOME)
                else if(operation=="desk") receiveDesk(data)
                else if(token != null) {
                    grant=if (service) DeskGrant.read(data,sent,SystemClock.elapsedRealtime(),System.currentTimeMillis()) else null
                    if (grant == null) {
                        endGrant(token)
                        select(CheckIn.HOME)
                    } else openDesk()
                } else {
                    val result=CheckInResult.read(data,operation=="member-qr")
                    select(if(result.name==null) CheckIn.ERROR else CheckIn.DONE,result)
                }
            }
        }
    }
}
