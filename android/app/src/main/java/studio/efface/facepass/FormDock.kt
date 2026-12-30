package studio.efface.facepass

import android.app.Activity
import android.graphics.Color
import android.graphics.Rect
import android.text.InputFilter
import android.view.Gravity
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.view.doOnPreDraw

/** A single in-process keyboard, scoped to one form and cleared when it leaves the screen. */
internal class FormDock(
    private val host: Activity,
    private val scroll: ScrollView,
    private val accent: () -> Int,
    private val korean: () -> Boolean = { true },
    private val t: (String) -> String = { it },
    private val scale: (Float) -> Float = { it },
    private val touch: () -> Unit = {},
    private val shown: (Boolean) -> Unit = {}
) {
    private data class Entry(val edit: EditText, val label: String, val type: String)
    private val entries = mutableListOf<Entry?>()
    private var current: Entry? = null
    private var pad: MemberPad? = null
    private fun dp(n:Int) = (host.resources.displayMetrics.density * n + .5f).toInt()
    private val wide get() = host.resources.configuration.screenWidthDp >= 620

    val view = LinearLayout(host).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_HORIZONTAL
        visibility = View.GONE
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        isSaveEnabled = false
        setBackgroundColor(Color.WHITE)
        setPadding(dp(if (wide) 22 else 10),dp(5),dp(if (wide) 22 else 10),dp(10))
    }

    fun boundary() { entries.add(null) }

    fun attach(edit: EditText, label: String, type: String = "text") {
        val item = Entry(edit,label,type)
        entries.add(item)
        edit.showSoftInputOnFocus = false
        edit.isLongClickable = false
        edit.isCursorVisible = true
        edit.setTextIsSelectable(false)
        edit.isSaveEnabled = false
        edit.isFocusableInTouchMode = true
        edit.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
        if (type == "phone") edit.filters = arrayOf(InputFilter.LengthFilter(11))
        edit.setOnFocusChangeListener { _, focused -> if (focused) open(item) }
        edit.setOnClickListener { open(item) }
    }

    fun focus(label:String) {
        entries.firstOrNull { it?.label == label }?.let { open(it) }
    }

    fun reset() {
        close()
        for (entry in entries) {
            entry?.edit?.apply {
                onFocusChangeListener = null
                setOnClickListener(null)
                text.clear()
            }
        }
        entries.clear()
    }

    fun close(): Boolean {
        val prior = current ?: return false
        current = null
        pad?.reset()
        pad = null
        view.removeAllViews()
        view.visibility = View.GONE
        prior.edit.clearFocus()
        shown(false)
        return true
    }

    private fun reveal(edit: EditText) {
        edit.setSelection(edit.text.length)
        scroll.doOnPreDraw {
            if (current?.edit == edit && edit.isAttachedToWindow) {
                val rect = Rect()
                edit.getDrawingRect(rect)
                scroll.offsetDescendantRectToMyCoords(edit,rect)
                scroll.scrollTo(0,(rect.centerY()-scroll.height/2).coerceAtLeast(0))
            }
        }
    }

    private fun open(entry:Entry) {
        val edit = entry.edit
        touch()
        if (entry === current) { reveal(edit); return }
        current = entry
        edit.requestFocus()
        pad?.reset()
        val input = MemberPad(entry.type,edit.text.toString(),korean())
        pad = input
        view.removeAllViews()
        val tint = accent()
        val board = PadKeys(host,input,wide,true,true,tint,t,scale) {
            touch()
            val value = input.response.orEmpty()
            if (value != edit.text.toString()) {
                edit.setText(value)
                edit.setSelection(edit.text.length)
                if (value != edit.text.toString()) {
                    // A field may enforce a shorter limit (e.g. quantity).
                    input.press("⌫")
                }
            }
            if (edit.lineCount > 1) reveal(edit)
        }
        val next = entries.getOrNull(entries.indexOf(entry)+1)
        val actions = LinearLayout(host).apply {
            isBaselineAligned = false
            gravity = Gravity.CENTER_VERTICAL
            addView(board.key("닫기",0xFF384554.toInt(),Color.WHITE) { close(); touch() }.apply {
                textSize = scale(17f)
                contentDescription = t("키보드 닫기")
            },dp(if (wide) 90 else 64),-1)
            addView(TextView(host).apply {
                text = t(entry.label)
                textSize = scale(if (wide) 21f else 17f)
                setTextColor(0xFF162236.toInt())
                gravity = Gravity.CENTER_VERTICAL
                maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
            },LinearLayout.LayoutParams(0,-1,1f))
            if (input.layout != MemberPad.Layout.DIGITS) {
                addView(board.key("×",0xFF384554.toInt(),Color.WHITE) {
                    input.press("지우기")
                    edit.text.clear()
                    board.buildKeys()
                    touch()
                }.apply { contentDescription = t("전체 지우기") },dp(54),-1)
            }
            addView(board.key(if (next == null) "완료" else "다음",Color.WHITE,tint) {
                touch()
                if (next == null) close() else open(next)
            }.apply { textSize = scale(18f) },dp(if (wide) 108 else 78),-1)
        }
        val config = host.resources.configuration
        val split = TerminalLayout(config.screenWidthDp,config.screenHeightDp).split
        val width = if (!split && config.screenWidthDp > 810) dp(740) else -1
        view.addView(actions,width,dp(if (wide) 54 else 48))
        board.buildKeys()
        view.addView(board.keys,LinearLayout.LayoutParams(width,-2).apply { topMargin=dp(8) })
        view.visibility = View.VISIBLE
        shown(true)
        reveal(edit)
    }
}
