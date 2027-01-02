package studio.efface.facepass

import android.annotation.SuppressLint
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

@SuppressLint("SetTextI18n")
internal class MemberKeyboard(
    private val ui: TerminalHome,
    private val service: Boolean,
    private val title: String,
    private val exit: () -> Unit,
    private val kiosk: Boolean = false,
    private val submit: (String, String) -> Unit
) {
    private val host = ui.host
    private val pad = MemberPad(kiosk=kiosk)
    private val wide = ui.wide
    private val compact = host.resources.configuration.screenHeightDp < 830
    private val ink = 0xFF151D2B.toInt()
    private val muted = 0xFF566272.toInt()
    private val surface = 0xFFF2F4F6.toInt()
    private val board = PadKeys(host,pad,wide,compact,false,ui.accent,ui::t,ui::scale,::refresh)
    private val keys = board.keys
    private val details = if (ui.split) LinearLayout(host).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
    } else null
    private val context = ui.label(title,if (wide) 21f else 17f,ui.accent,true,parent=details)
    private val prompt = ui.label("",if (ui.split) 29f else if (wide) 38f else 26f,bold=true,gap=14,parent=details)

    private fun place(view: View, gap: Int, height: Int) {
        if (details == null) ui.add(view,gap,height)
        else details.addView(view,LinearLayout.LayoutParams(-1,height).apply { topMargin = ui.dp(gap) })
    }

    private val entryLabel = TextView(host).apply {
        gravity = Gravity.CENTER
        textSize = ui.scale(if (wide && !ui.split) 40f else 29f)
        setTextColor(ink)
        setTypeface(typeface,Typeface.BOLD)
        includeFontPadding = false
        isSingleLine = true
        ellipsize = TextUtils.TruncateAt.START
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
        if (android.os.Build.VERSION.SDK_INT >= 30) importantForContentCapture = View.IMPORTANT_FOR_CONTENT_CAPTURE_NO
        isSaveEnabled = false
    }
    private val next = board.key("",Color.WHITE,ui.accent) {
        if (pad.secret) pad.consume(submit)
        else if (pad.advance()) render()
    }

    init {
        prompt.isAccessibilityHeading = true
        val input = LinearLayout(host).apply {
            gravity = Gravity.CENTER_VERTICAL
            isBaselineAligned = false
            setPadding(if (ui.split) 0 else ui.dp(50),0,0,0)
            addView(entryLabel,LinearLayout.LayoutParams(0,-1,1f))
            addView(board.key("×",muted,surface) {
                pad.press("지우기")
                refresh()
            }.apply { contentDescription = ui.t("전체 지우기"); textSize = 28f },ui.dp(50),ui.dp(50))
        }
        place(input,if (compact) 12 else 36,ui.dp(if (wide && !compact) 92 else 68))
        place(View(host).apply { setBackgroundColor(ui.accent) },0,ui.dp(2))
        if (details == null) {
            ui.add(keys,if (compact) 17 else 34)
        } else {
            ui.add(LinearLayout(host).apply {
                gravity = Gravity.CENTER_VERTICAL
                isBaselineAligned = false
                addView(details,LinearLayout.LayoutParams(0,-2,0.36f))
                addView(keys,LinearLayout.LayoutParams(0,-2,0.64f).apply { marginStart = ui.dp(32) })
            },0)
        }
        val actions = LinearLayout(host).apply {
            isBaselineAligned = false
            addView(board.key("이전",ink,surface) { back() },LinearLayout.LayoutParams(0,-1,1f))
            addView(next,LinearLayout.LayoutParams(0,-1,2.5f).apply { marginStart = ui.dp(12) })
        }
        if (ui.split) {
            for (i in 0 until actions.childCount) {
                val button = actions.getChildAt(i) as Button
                button.textSize = ui.scale(19f)
                button.minHeight = ui.dp(64)
            }
        }
        place(actions,if (compact) 18 else 34,if (ui.split) -2 else ui.dp(if (wide && !compact) 86 else 64))
        render()
    }

    fun back() {
        if (pad.back()) render() else exit()
    }

    fun close() {
        pad.reset()
        entryLabel.text = ""
        entryLabel.contentDescription = ""
        keys.removeAllViews()
    }

    private fun render() {
        ui.support.password = pad.secret
        context.text = ui.t(title) + if (pad.secret) "   2 / 2" else "   1 / 2"
        prompt.text = ui.t(when {
            pad.secret -> "비밀번호를 입력해 주세요"
            kiosk -> "키오스크 아이디를 입력해 주세요"
            else -> "아이디를 입력해 주세요"
        })
        next.text = ui.t(when {
            !pad.secret -> "다음"
            kiosk -> "키오스크 연결"
            service -> "로그인하고 계속"
            else -> "로그인하고 출석"
        })
        board.buildKeys()
        refresh()
        prompt.sendAccessibilityEvent(android.view.accessibility.AccessibilityEvent.TYPE_VIEW_FOCUSED)
    }

    private fun refresh() {
        ui.touch()
        val field = ui.t(if (pad.secret) "비밀번호" else "아이디")
        entryLabel.text = pad.display.ifEmpty { if (kiosk && !pad.secret) "예) youth.lobby" else field }
        entryLabel.contentDescription = if (pad.secret) field else entryLabel.text
        entryLabel.setTextColor(if (pad.display.isEmpty()) 0xFF97A2B1.toInt() else ink)
        next.isEnabled = pad.ready
        next.backgroundTintList = ColorStateList.valueOf(if (pad.ready) ui.accent else 0xFFE6EAEE.toInt())
        next.setTextColor(if (pad.ready) Color.WHITE else muted)
    }

}

// Login and application forms share the same key shapes, labels and layout.
internal class PadKeys(
    private val host: android.app.Activity,
    private val pad: MemberPad,
    private val wide: Boolean,
    private val compact: Boolean,
    private val docked: Boolean,
    private val accent: Int,
    private val t: (String) -> String,
    private val scale: (Float) -> Float,
    private val refresh: () -> Unit
) {
    private val ink = 0xFF151D2B.toInt()
    private val surface = 0xFFF2F4F6.toInt()
    private fun dp(value:Int) = (host.resources.displayMetrics.density*value + 0.5f).toInt()
    val keys = LinearLayout(host).apply { orientation = LinearLayout.VERTICAL }

    fun key(value: String, color: Int, fill: Int, action: () -> Unit) = Button(host).apply {
        text = t(value)
        setTextColor(color)
        setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL))
        textSize = scale(if (wide) 25f else 19f)
        isAllCaps = false
        isSaveEnabled = false
        includeFontPadding = false
        minWidth = 0
        minHeight = 0
        gravity = Gravity.CENTER
        stateListAnimator = null
        setPadding(0,0,0,0)
        background = RippleDrawable(ColorStateList.valueOf(0x241B2B40),GradientDrawable().apply {
            cornerRadius = dp(if (wide) 13 else 9).toFloat()
            setColor(fill)
        },null)
        setOnClickListener { action() }
    }

    fun buildKeys() {
        keys.removeAllViews()
        val numeric = pad.layout == MemberPad.Layout.DIGITS
        val gap = dp(if (wide && !(compact && host.resources.configuration.screenWidthDp < 1100)) 8 else 4)
        val height = dp(when {
            docked && host.resources.configuration.screenHeightDp < 700 -> 48
            numeric && wide && !compact -> 94
            wide && !compact -> 74
            numeric -> 65
            else -> 54
        })
        for (line in pad.rows) {
            val row = LinearLayout(host).apply {
                isBaselineAligned = false
                val side = if (wide && !numeric && line.size == 9 && line.first() != "⇧") dp(33) else 0
                setPadding(side,0,side,0)
            }
            for (symbol in line) {
                val active = symbol == "⇧" && pad.shifted
                val mode = symbol.length > 1 || symbol in listOf("⇧","⌫")
                val button = key(symbol,if (active) Color.WHITE else ink,
                    if (active) accent else if (mode) 0xFFE6EAEE.toInt() else surface) {
                    val layout = pad.layout
                    val shift = pad.shifted
                    pad.press(symbol)
                    if (layout != pad.layout || shift != pad.shifted) buildKeys()
                    refresh()
                }.apply {
                    if (symbol == "↵") contentDescription = t("줄바꿈")
                    if (mode) textSize = scale(if (wide) 21f else 16f)
                    if (numeric && !mode) textSize = scale(if (wide && !compact) 36f else 28f)
                    if (symbol == "공백") textSize = scale(if (wide) 17f else 13f)
                    if (symbol == "⌫" || symbol == "⇧") {
                        contentDescription = t(if (symbol == "⌫") "한 글자 지우기" else "시프트")
                        textSize = scale(if (wide) 30f else 22f)
                    }
                }
                val weight = when (symbol) {
                    "공백" -> 2.4f
                    "⇧","⌫" -> if (line.size == 9) 1.5f else 1f
                    else -> 1f
                }
                row.addView(button,LinearLayout.LayoutParams(0,-1,weight).apply {
                    if (row.childCount > 0) marginStart = gap
                })
            }
            keys.addView(row,LinearLayout.LayoutParams(-1,height).apply {
                if (keys.childCount > 0) topMargin = gap
            })
        }
    }
}
