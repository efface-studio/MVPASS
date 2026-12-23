package studio.efface.facepass

import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.Space
import android.widget.TextView
import java.util.Locale

internal class DeskCalendar(private val ui: TerminalHome, private val value: ReservationCalendar) {
    private val area = LinearLayout(ui.host).apply { orientation = LinearLayout.VERTICAL }
    private val week = listOf("일","월","화","수","목","금","토")
    private val periods = listOf("오전","오후","저녁")
    private val month = "%04d. %02d".format(Locale.ROOT,value.year,value.month)
    private val size = if (ui.wide) 66 else 54
    private val gap = if (ui.wide) 8 else 4
    private val ink = 0xFF182336.toInt()
    private val muted = 0xFF64748B.toInt()
    private val faded = 0xFF89929E.toInt()

    private fun row(): LinearLayout = LinearLayout(ui.host).apply {
        isBaselineAligned = false
        area.addView(this,LinearLayout.LayoutParams(-1,-2).apply { topMargin = ui.dp(gap) })
    }

    private fun LinearLayout.cell(view:View, weight:Float=1f) {
        addView(view,LinearLayout.LayoutParams(0,-1,weight).apply {
            if (childCount > 0) marginStart = ui.dp(gap)
        })
    }

    private fun label(text:String, heading:Boolean) = TextView(ui.host).apply {
        this.text = text
        gravity = Gravity.CENTER
        setTextColor(if (heading) ink else muted)
        setTypeface(null,Typeface.BOLD)
        textSize = ui.scale(if (heading) (if (ui.wide) 27f else 20f) else 16f)
        isAccessibilityHeading = heading
        minHeight = ui.dp(if (heading) size else 42)
    }

    private fun key(text:String, enabled:Boolean, active:Boolean=false, small:Boolean=false,
                    action:()->Unit) = Button(ui.host).apply {
        this.text = text
        isAllCaps = false
        isEnabled = enabled
        isSelected = active
        textSize = ui.scale(if (small) 16f else if (ui.wide) 22f else 18f)
        setTypeface(null,Typeface.BOLD)
        minHeight = ui.dp(size)
        minWidth = 0
        setPadding(0,ui.dp(5),0,ui.dp(5))
        stateListAnimator = null
        setTextColor(if (!enabled) faded else if (active) ui.accent else ink)
        background = RippleDrawable(android.content.res.ColorStateList.valueOf(0x18101828),
            GradientDrawable().apply {
                cornerRadius = ui.dp(12).toFloat()
                setColor(if (enabled) Color.WHITE else 0xFFF4F6F8.toInt())
                if (enabled) setStroke(ui.dp(if (active) 2 else 1),if (active) ui.accent else 0xFFDAE0E7.toInt())
            },null)
        if (enabled) setOnClickListener { ui.touch(); action() }
    }

    fun show() {
        ui.add(area)
        dates()
        val none = value.slots.none { '1' in it }
        ui.label(if (none) "이번 달에는 예약할 수 있는 날짜가 없어요." else "회색으로 표시된 날짜와 시간은 예약할 수 없어요.",
            if (ui.wide) 18f else 16f, muted, center=false)
        ui.add(key(ui.t("다시 조회"),true,small=true) { ui.openDesk(value.refresh) })
    }

    private fun dates() {
        area.removeAllViews()
        row().apply {
            cell(key("‹",value.previous.isNotEmpty()) { ui.openDesk(value.previous) }.apply {
                contentDescription = ui.t("이전 달")
            })
            cell(label(month,true),4f)
            cell(key("›",value.next.isNotEmpty()) { ui.openDesk(value.next) }.apply {
                contentDescription = ui.t("다음 달")
            })
        }
        row().apply { week.forEach { cell(label(ui.t(it),false)) } }
        var index = -value.weekday
        while (index < value.slots.size) {
            val line = row()
            repeat(7) {
                val i = index++
                if (i !in value.slots.indices) line.cell(Space(ui.host)) else {
                    val day = i+1
                    val today = value.today == day
                    val available = '1' in value.slots[i]
                    val caption = if (today) "$day\n"+ui.t("오늘") else day.toString()
                    line.cell(key(caption,available,today && available,today) {
                        val period = value.times(day).first { it.enabled }.period
                        times(day,period)
                    }.apply { contentDescription = "$month. $caption " + ui.t(week[(i+value.weekday)%7]) })
                }
            }
        }
        ui.deskTop()
    }

    private fun times(day:Int, period:Int) {
        val rows = value.times(day)
        area.removeAllViews()
        row().apply {
            cell(label("%s. %02d".format(Locale.ROOT,month,day),true),1.8f)
            cell(key(ui.t("날짜 변경"),true,small=true) { dates() })
        }
        row().apply {
            periods.forEachIndexed { i, name ->
                cell(key(ui.t(name),rows.any { it.period == i && it.enabled },i == period,small=true) {
                    times(day,i)
                })
            }
        }
        val width = ui.host.resources.configuration.screenWidthDp-2*ui.sideInset
        val cols = (width / (if (ui.support.large) 135 else 106)).coerceIn(2,6)
        rows.filter { it.period == period }.chunked(cols).forEach { items ->
            row().apply {
                items.forEach { time ->
                    cell(key(time.title,time.enabled) {
                        ui.openDesk(value.confirm,mapOf("day" to day.toString(),"minute" to time.minute.toString()))
                    }.apply { if (!time.enabled) paintFlags = paintFlags or Paint.STRIKE_THRU_TEXT_FLAG })
                }
                repeat(cols-items.size) { cell(Space(ui.host)) }
            }
        }
        ui.deskTop()
    }
}
