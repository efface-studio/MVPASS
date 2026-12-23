package studio.efface.facepass

import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.NumberPicker
import java.time.LocalDate
import java.time.LocalTime
import java.time.YearMonth
import java.time.ZoneId

// Extra questions (e.g. a birth date) do not use the reservation availability grid.
internal fun dateTimeInput(context:Context, field:DeskField, initial:String, add:(View)->Unit,
                          dock:FormDock, t:(String)->String, scale:(Float)->Float,
                          touch:()->Unit, accent:Int):()->String {
    fun dp(n:Int) = (n*context.resources.displayMetrics.density + 0.5f).toInt()
    val day = field.type == "date"
    val zone = ZoneId.of("Asia/Seoul")
    var selected = initial
    fun button(title:String) = Button(context).apply {
        isAllCaps = false
        isSaveEnabled = false
        text = t(title)
        textSize = scale(20f)
        setTextColor(accent)
        minHeight = dp(66)
        background = RippleDrawable(android.content.res.ColorStateList.valueOf(0x20121A24),
            GradientDrawable().apply {
                setColor(Color.WHITE)
                setStroke(dp(1),0xFFD3D9E1.toInt())
                cornerRadius = dp(12).toFloat()
            }, null)
    }
    val choice = button("").apply { setTextColor(0xFF162133.toInt()) }
    val area = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        visibility = View.GONE
    }
    fun display() {
        choice.text = selected.ifEmpty { t(if (day) "날짜 선택" else "시간 선택") }
        choice.contentDescription = t(field.label)+" "+choice.text
        area.visibility = View.GONE
        area.removeAllViews()
    }
    display()
    add(choice)
    add(area)
    choice.setOnClickListener {
        dock.close()
        touch()
        if (area.visibility == View.VISIBLE) {
            display()
            return@setOnClickListener
        }
        val wheels = LinearLayout(context)
        area.addView(wheels)
        fun wheel(label:String,min:Int,max:Int,current:Int) = NumberPicker(context).apply {
            isSaveEnabled = false
            contentDescription = t(label)
            descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
            minValue = min
            maxValue = max
            value = current
            setOnValueChangedListener { _,_,_ -> touch() }
            wheels.addView(this,LinearLayout.LayoutParams(0,dp(200),1f))
        }
        val result:()->String
        if (day) {
            val now = runCatching { LocalDate.parse(selected) }.getOrElse { LocalDate.now(zone) }
            val year = wheel("연도",1,9999,now.year)
            val month = wheel("월 선택",1,12,now.monthValue)
            val date = wheel("일 선택",1,now.lengthOfMonth(),now.dayOfMonth)
            val update = NumberPicker.OnValueChangeListener { _,_,_ ->
                touch()
                date.maxValue = YearMonth.of(year.value,month.value).lengthOfMonth()
            }
            year.setOnValueChangedListener(update)
            month.setOnValueChangedListener(update)
            result = { LocalDate.of(year.value,month.value,date.value).toString() }
        } else {
            val now = runCatching { LocalTime.parse(selected) }.getOrElse { LocalTime.now(zone) }
            val hour = wheel("시",0,23,now.hour)
            val minute = wheel("분",0,59,now.minute)
            result = { LocalTime.of(hour.value,minute.value).toString() }
        }
        val commands = LinearLayout(context)
        fun command(title:String,read:()->String) {
            commands.addView(button(title).apply {
                setOnClickListener { touch(); selected = read(); display() }
            },LinearLayout.LayoutParams(0,-2,1f))
        }
        if (!field.required) command("지우기") { "" }
        command("확인",result)
        area.addView(commands)
        area.visibility = View.VISIBLE
    }
    return { selected }
}
