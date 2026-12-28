package studio.efface.facepass

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.res.ColorStateList
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.speech.tts.TextToSpeech
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.*
import org.json.JSONObject
import java.util.Locale
import java.util.concurrent.ScheduledExecutorService

internal enum class VisitorLanguage(val code: String, val label: String, val country: String, val locale: Locale) {
    KOREAN("ko","한국어","kr",Locale.KOREA),
    ENGLISH("en","English","us",Locale.US),
    CHINESE("zh","中文","cn",Locale.SIMPLIFIED_CHINESE),
    JAPANESE("ja","日本語","jp",Locale.JAPAN)
}

internal class VisitorCopy(private val strings: JSONObject) {
    private val counts = Regex("""^(잔여 |대기 |정원 |보유 |지금 대여 가능 )([0-9]{1,9})(명|개)$""")
    private val date = Regex("""^([0-9]{2})월 ([0-9]{2})일 ([0-9]{2})시 ([0-9]{2})분$""")
    var language = VisitorLanguage.KOREAN
    fun text(value: String): String {
        if (language == VisitorLanguage.KOREAN || value.isEmpty()) return value
        strings.optJSONArray(value)?.optString(language.ordinal-1)?.takeIf { it.isNotBlank() }?.let { return it }
        if ("    ›    " in value) return value.split("    ›    ").joinToString("  ›  ") { text(it) }
        if ('\n' in value) return value.lines().joinToString("\n") { text(it) }
        if (" · " in value) return value.split(" · ").joinToString(" · ") { text(it) }
        counts.matchEntire(value)?.let {
            val (label,n,unit) = it.destructured
            return text("${label}{n}$unit").replace("{n}",n)
        }
        date.matchEntire(value)?.let {
            val (month,day,hour,minute) = it.destructured
            return "$month/$day $hour:$minute"
        }
        if (value.endsWith(" (선택)")) return text(value.dropLast(5)) + " (" + text("선택") + ")"
        return value
    }
}

/** Visitor settings live only for this visit. Never read out entered text or server-supplied names. */
@SuppressLint("SetTextI18n")
internal class VisitorSupport(
    private val ui: TerminalHome,
    private val station: Station,
    private val worker: ScheduledExecutorService,
    private val redraw: () -> Unit
) {
    private val host = ui.host
    private val copy = VisitorCopy(host.assets.open("copy.json").bufferedReader().use { JSONObject(it.readText()) })
    private val bar = host.findViewById<LinearLayout>(R.id.assistBar)
    private val flags = VisitorLanguage.entries.associateWith { option ->
        host.assets.open("flags/${option.country}.png").use { BitmapFactory.decodeStream(it) }
    }
    private var dialog: AlertDialog? = null
    private var voice: TextToSpeech? = null
    private var ready = false
    private var call = "idle"
    private var phase = CheckIn.HOME
    private var serial = 0
    private var online = false
    private var callButton: TextView? = null
    private var waiting: KioskSkeleton? = null
    var password = false
    var large = false
        private set
    val language get() = copy.language
    private var defaults=WelcomeEdition()
    val customized get() = large != defaults.large || language.code != defaults.language || dialog?.isShowing == true
    val idle get() = !customized && call!="sending"
    private val ink = 0xFF171D26.toInt()
    private val size get() = if (ui.wide) 20f else 16f
    private fun dp(value: Int) = ui.dp(value)
    fun text(value: String) = copy.text(value)
    fun scale(size: Float): Float = if (large) size * 1.25f else size

    private fun surface(selected: Boolean = false, pill: Boolean = false) =
        RippleDrawable(ColorStateList.valueOf(0x19141B23),GradientDrawable().apply {
            cornerRadius = dp(if (pill) 48 else 16).toFloat()
            setColor(Color.WHITE)
            if (pill) setStroke(maxOf(1,dp(if (selected) 2 else 1)),if (selected) ui.accent else 0xFFD8DFE7.toInt())
        },null)

    private fun row() = LinearLayout(host).apply {
        gravity = Gravity.CENTER
        isBaselineAligned = false
    }
    private fun weight(gap: Int = 0) = LinearLayout.LayoutParams(0,ViewGroup.LayoutParams.WRAP_CONTENT,1f).apply {
        marginStart = dp(gap)
    }
    private fun control(name: String, onTap: () -> Unit) = Button(host).apply {
        setTextColor(ink)
        text = text(name)
        textSize = scale(size)
        setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL))
        isAllCaps = false
        minWidth = 0
        minHeight = dp(if (ui.wide && !ui.landscape) 72 else 56)
        setPadding(dp(4),dp(8),dp(4),dp(8))
        background = if (phase == CheckIn.HOME) RippleDrawable(ColorStateList.valueOf(0x19141B23),null,android.graphics.drawable.ColorDrawable(Color.WHITE)) else surface()
        gravity = Gravity.CENTER
        stateListAnimator = null
        setOnClickListener { ui.touch(); onTap() }
    }

    private fun tool(name: String, icon: Int, onTap: () -> Unit) = control(name,onTap).apply {
        if (phase == CheckIn.HOME && !ui.landscape) {
            setCompoundDrawablesRelativeWithIntrinsicBounds(0,icon,0,0)
            compoundDrawablePadding = dp(5)
            compoundDrawableTintList = textColors
        }
    }

    fun languages() {
        val config = host.resources.configuration
        val room = config.screenWidthDp - 2 * ui.sideInset
        val columns = when {
            room >= 640 * config.fontScale * (if (large) 1.21f else 1f) -> 4
            room >= 270 * config.fontScale -> 2
            else -> 1
        }
        val rows = VisitorLanguage.entries.size / columns
        val pinLanguages = config.screenHeightDp >= 370 + rows * 78
        for (options in VisitorLanguage.entries.chunked(columns)) {
            val row = row()
            for (option in options) {
                val selected = copy.language == option
                val item = row().apply {
                    contentDescription = option.label
                    isFocusable = true
                    isSelected = selected
                    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
                    minimumHeight = dp(if (ui.wide && !ui.landscape) 64 else 54)
                    background = surface(selected,true)
                    addView(ImageView(host).apply {
                        setImageBitmap(flags.getValue(option))
                        scaleType = ImageView.ScaleType.FIT_XY
                        background = GradientDrawable().apply { setColor(Color.WHITE); cornerRadius = dp(3).toFloat() }
                        clipToOutline = true
                    },dp(if (ui.wide) 34 else 27),dp(if (ui.wide) 23 else 18))
                    addView(TextView(host).apply {
                        text = option.label
                        textLocale = option.locale
                        textSize = scale(if (room < 335) 15f else size)
                        setTextColor(if (selected) ui.accent else ink)
                        setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL))
                        setPadding(dp(9),0,0,0)
                    })
                    setOnClickListener {
                        ui.touch()
                        if (!selected) { copy.language = option; redraw() }
                    }
                }
                row.addView(item,weight(if (row.childCount > 0) 10 else 0))
            }
            ui.add(row,9,pinned=pinLanguages)
        }
    }

    private fun instruction() = when (phase) {
        CheckIn.HOME -> "언어와 글자 크기를 선택하고 시작하기를 누르세요."
        CheckIn.MENU -> "화면에서 원하는 서비스를 누르세요."
        CheckIn.SERVICE -> "본인 확인 방법을 하나 선택하세요."
        CheckIn.QR -> "회원 QR을 카메라에 보여 주세요."
        CheckIn.FACE -> "카메라를 바라봐 주세요."
        CheckIn.LOGIN -> if (password) "비밀번호를 입력한 뒤 로그인 버튼을 누르세요."
            else "화면의 키보드로 아이디를 입력한 뒤 다음을 누르세요."
        CheckIn.DESK, CheckIn.REVIEW -> "표시된 항목을 확인하고 화면 아래의 버튼을 누르세요."
        else -> "이용을 마쳤다면 처음으로를 누르세요."
    }
    private fun present(title: String, body: String, action: String, run: () -> Unit) {
        dialog?.dismiss()
        val content = LinearLayout(host).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24),dp(24),dp(24),dp(16))
            addView(TextView(host).apply {
                text = text(title)
                textSize = scale(size+7)
                setTypeface(typeface,Typeface.BOLD)
                setTextColor(ink)
                isAccessibilityHeading = true
            })
            addView(TextView(host).apply {
                text = body
                textSize = scale(size+1)
                setPadding(0,dp(14),0,dp(22))
                setLineSpacing(0f,1.18f)
                setTextColor(ink)
            })
            addView(control(action,run).apply { background = surface(true,true); setTextColor(ui.accent) })
            addView(control("닫기") { dialog?.dismiss() })
        }
        dialog = AlertDialog.Builder(host).setView(ScrollView(host).apply { addView(content) }).create().apply {
            setOnDismissListener { voice?.stop() }
            show()
        }
        // The button is pressed before the dialog exists. Start an idle timeout now.
        ui.touch()
    }

    private fun guide() {
        if (voice == null) voice = TextToSpeech(host.applicationContext) { ready = it == TextToSpeech.SUCCESS }
        val instructions = text(instruction()) + "\n\n" + text("필요할 때 직원 호출을 누르면 이 기기에서 도움을 요청할 수 있어요.")
        present("이용 안내",instructions,"안내 듣기") {
            val player = voice
            val locale = copy.language.locale
            if (ready && player != null && player.setLanguage(locale) >= 0 &&
                player.voice?.isNetworkConnectionRequired == false) {
                player.setSpeechRate(0.88f)
                if (player.speak(instructions,TextToSpeech.QUEUE_FLUSH,null,"guide") == TextToSpeech.SUCCESS) return@present
            }
            Toast.makeText(host,text("이 기기에서는 선택한 언어를 읽을 수 없어요."),Toast.LENGTH_LONG).show()
        }
    }
    private fun callStaff() {
        if (call != "idle") return
        present("직원을 부를까요?",text("직원에게 기기 위치와 선택한 언어를 알립니다."),"호출하기") {
            dialog?.dismiss()
            if (call != "idle" || worker.isShutdown) return@present
            call = "sending"
            refreshButton()
            val code = copy.language.code
            val current = serial
            worker.execute {
                val result = runCatching {
                    val reply = station.terminalPost("help",JSONObject().put("language",code))
                    check(reply.optString("action") == "assistance")
                    reply.getString("status").takeIf { it in setOf("requested","accepted") }
                }.getOrNull()
                host.runOnUiThread {
                    if (current == serial) {
                        call = result ?: "idle"
                        refreshButton()
                        if (result == null) Toast.makeText(host,text("호출할 수 없어요. 안내 데스크에 문의해 주세요."),Toast.LENGTH_LONG).show()
                    }
                }
            }
        }
    }
    fun sync(status: String) {
        if (call != "sending" && call != status) { call = status; refreshButton() }
    }
    private fun refreshButton() {
        waiting?.visibility = if (call == "sending") View.VISIBLE else View.GONE
        callButton?.apply {
            visibility = if (call == "sending") View.GONE else View.VISIBLE
            text = text(when (call) {
                "sending" -> "호출 중"
                "requested" -> "호출 완료"
                "accepted" -> "직원 확인"
                else -> "직원 호출"
            })
            isEnabled = online && call == "idle"
            setTextColor(if (!online) 0xFF697382.toInt() else if (call == "idle") ink else ui.accent)
            compoundDrawableTintList = textColors
        }
    }
    fun show(step: CheckIn, connected: Boolean) {
        phase = step
        online = connected
        dialog?.dismiss()
        dialog = null
        voice?.stop()
        bar.removeAllViews()
        bar.visibility = if (step in listOf(CheckIn.SENDING, CheckIn.RECEIPT, CheckIn.TICKET, CheckIn.DONE)) View.GONE else View.VISIBLE
        val inset = dp((ui.sideInset-20).coerceAtLeast(0))
        bar.setPadding(inset,0,inset,0)
        if (phase == CheckIn.HOME) bar.addView(tool(if (large) "기본 크기" else "크게 보기",R.drawable.welcome_size) {
            large = !large
            redraw()
        },weight())
        if (phase == CheckIn.MENU) bar.addView(control("처음으로",ui::restart),weight())
        bar.addView(tool("이용 안내",R.drawable.welcome_help,::guide),weight())
        waiting = KioskSkeleton(host).display(LoadingLayout.CALL,::text).also {
            it.minimumHeight = dp(62)
            bar.addView(it,weight())
        }
        callButton = tool("직원 호출",R.drawable.welcome_bell,::callStaff).also {
            it.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
            bar.addView(it,weight())
        }
        refreshButton()
    }
    fun reset(settings:WelcomeEdition=defaults) {
        defaults=settings
        dialog?.dismiss()
        voice?.stop()
        copy.language = VisitorLanguage.entries.first { it.code==settings.language }
        large = settings.large
        password = false
    }
    fun close() {
        reset()
        serial++
        call = "idle"
        bar.visibility = View.GONE
        bar.removeAllViews()
        callButton = null
        waiting = null
        voice?.shutdown()
        voice = null
        ready = false
    }
}
