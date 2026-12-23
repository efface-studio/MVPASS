package studio.efface.facepass

import android.annotation.SuppressLint
import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.content.DialogInterface
import android.content.res.ColorStateList
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.text.InputFilter
import android.text.InputType
import android.view.View
import android.view.Gravity
import android.widget.*
import androidx.core.widget.doAfterTextChanged
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId

@SuppressLint("SetTextI18n")
internal class QuestionInputs(
    private val context: android.content.Context,
    private val add: (View)->Unit,
    private val titleFor: (String)->TextView,
    private val makeEditor: (String,Boolean)->EditText,
    private val dock: FormDock,
    private val hint: (String)->Unit,
    private val accent: ()->Int = { 0xFF1647D6.toInt() },
    private val touch: ()->Unit = {},
    private val translate: (String)->String = { it },
    private val scale: (Float)->Float = { it }
) {
    fun input(field: DeskField, value: String): () -> String {
        val label = field.label + if(field.required) "" else " (선택)"
        val read: ()->String
        when (field.type) {
            "check" -> {
                dock.boundary()
                val check = CheckBox(context).apply {
                    text = translate(label)
                    textSize = scale(if (resources.configuration.screenWidthDp >= 620) 22f else 19f)
                    minHeight = (72 * resources.displayMetrics.density).toInt()
                    setTextColor(Color.BLACK)
                    isSaveEnabled = false
                    isChecked = value == "확인"
                    setOnCheckedChangeListener { _,_ -> dock.close(); touch() }
                }
                add(check)
                read = { if (check.isChecked) "확인" else "" }
            }
            "select" -> {
                dock.boundary()
                val wide = context.resources.configuration.screenWidthDp >= 620
                val density = context.resources.displayMetrics.density
                fun dp(value:Int) = (value*density+0.5f).toInt()
                titleFor(label)
                var selected = value.takeIf { it in field.options }.orEmpty()
                val buttons = mutableListOf<RadioButton>()
                val clear = if (field.required) null else Button(context).apply {
                    text = translate("선택 해제")
                    contentDescription = field.label+" 선택 해제"
                    isAllCaps = false
                    textSize = scale(if (wide) 20f else 17f)
                    minHeight = dp(58)
                    setTextColor(0xFF39495D.toInt())
                    background = RippleDrawable(ColorStateList.valueOf(0x16000000),ColorDrawable(Color.WHITE),null)
                    gravity = Gravity.START or Gravity.CENTER_VERTICAL
                }
                fun select(choice:String) {
                    selected = choice
                    clear?.visibility = if (choice.isNotEmpty()) View.VISIBLE else View.GONE
                    buttons.forEachIndexed { index, btn ->
                        val checked = field.options[index] == choice
                        btn.isChecked = checked
                        val tint = if (checked) accent() else 0xFF536175.toInt()
                        btn.buttonTintList = ColorStateList.valueOf(tint)
                        btn.setTextColor(if (checked) tint else 0xFF151D2B.toInt())
                        btn.background = RippleDrawable(ColorStateList.valueOf(0x1A101828),GradientDrawable().apply {
                            setColor(Color.WHITE)
                            setStroke(dp(if (checked) 2 else 1),if (checked) tint else 0xFF939DAB.toInt())
                            cornerRadius = dp(12).toFloat()
                        },null)
                    }
                }
                val count = field.options.size
                val longest = field.options.maxOfOrNull { it.length } ?: 0
                val columns = when {
                    !wide || context.resources.configuration.fontScale > 1.35f || longest > 14 -> 1
                    count >= 3 && count != 4 && longest <= 6 -> 3
                    else -> minOf(2,count.coerceAtLeast(1))
                }
                field.options.chunked(columns).forEach { group ->
                    val row = LinearLayout(context).apply {
                        orientation = LinearLayout.HORIZONTAL
                        isBaselineAligned = false
                    }
                    group.forEach { option ->
                        val button = RadioButton(context).apply {
                            isSaveEnabled = false
                            text = translate(option)
                            contentDescription = translate(field.label) + ", " + translate(option)
                            minHeight = dp(if (wide) 82 else 64)
                            textSize = scale(if (wide) 21f else 18f)
                            setPadding(dp(6),dp(12),dp(10),dp(12))
                            setOnClickListener {
                                dock.close()
                                touch()
                                select(if (!field.required && selected == option) "" else option)
                            }
                        }
                        buttons.add(button)
                        row.addView(button,LinearLayout.LayoutParams(0,LinearLayout.LayoutParams.MATCH_PARENT,1f).apply {
                            if (row.childCount>0) marginStart = dp(12)
                        })
                    }
                    add(row)
                }
                clear?.let { button ->
                    button.setOnClickListener { dock.close(); touch(); select("") }
                    add(button)
                }
                select(selected)
                read = { selected }
            }
            else -> {
                val edit = makeEditor(label,field.type=="secret").apply {
                    filters = arrayOf(InputFilter.LengthFilter(when(field.type){
                        "secret" -> 12
                        "long" -> 500
                        else -> 80
                    }))
                    when(field.type) {
                        "phone" -> inputType = InputType.TYPE_CLASS_PHONE
                        "number" -> inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL or InputType.TYPE_NUMBER_FLAG_SIGNED
                        "secret" -> inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
                        "long" -> { setSingleLine(false); maxLines=6 }
                        "email" -> inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
                    }
                    setText(value)
                }
                val type = if (field.type == "number" && !field.key.startsWith("f_")) "integer" else field.type
                dock.attach(edit,field.label,type)
                read = { edit.text.toString() }
            }
        }
        if(field.hint.isNotEmpty()) hint(field.hint)
        return read
    }
}

@SuppressLint("SetTextI18n")
class DeskRenderer(private val ui: TerminalHome) {
    private val controls=QuestionInputs(ui.host,
        add={ ui.add(it) },
        titleFor={ ui.label(it,if (ui.wide) 22f else 18f,bold=true,center=false,gap=20) },
        makeEditor=ui::field,dock=ui.formDock,
        hint={ ui.label(it,if (ui.wide) 18f else 16f,0xFF52647D.toInt(),center=false,gap=6) },
        accent={ ui.accent },
        touch={ ui.touch() },translate=ui::t,scale=ui::scale)

    private var dialog: android.app.Dialog? = null

    fun dismiss() {
        dialog?.dismiss()
        dialog = null
    }

    fun link(title:String, description:String, icon:Int?, photo:String = "", action:()->Unit) {
        val context = ui.host
        val wide = ui.wide
        val edge = if (wide) 24 else 14
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0,ui.dp(edge),ui.dp(4),ui.dp(edge))
            background = RippleDrawable(ColorStateList.valueOf(0x20121A24),null,ColorDrawable(Color.WHITE))
            isFocusable = true
            contentDescription = listOf(ui.t(title),ui.t(description)).filter { it.isNotEmpty() }.joinToString(", ")
            setOnClickListener { action() }
            minimumHeight = ui.dp(if (wide) 94 else 76)
        }
        if (icon!=null) {
            val image = if (photo.matches(Regex("[a-z][a-z0-9-]{0,48}"))) runCatching {
                context.assets.open("${photo}.jpg").use { BitmapFactory.decodeStream(it) }
            }.getOrNull() else null
            val width = ui.dp(if (image != null) (if (wide) 212 else 100) else (if (wide) 62 else 40))
            val mark = ImageView(context).apply {
                if (image!=null) {
                    setImageBitmap(image)
                    scaleType = ImageView.ScaleType.CENTER_CROP
                    background = GradientDrawable().apply {
                        setColor(Color.WHITE)
                        cornerRadius = ui.dp(12).toFloat()
                    }
                    clipToOutline = true
                } else setImageResource(icon)
            }
            row.addView(mark,LinearLayout.LayoutParams(width,if (image!=null) width*2/3 else width).apply {
                marginEnd=ui.dp(edge)
            })
        }
        val lines = LinearLayout(context).apply { orientation=LinearLayout.VERTICAL }
        lines.addView(TextView(context).apply {
            text=ui.t(title)
            textSize=ui.scale(if (wide) 27f else 19f)
            setTextColor(0xFF151D2B.toInt())
            setTypeface(typeface,Typeface.BOLD)
        })
        if (description.isNotBlank()) lines.addView(TextView(context).apply {
            text=ui.t(description)
            textSize=ui.scale(if (wide) 20f else 16f)
            setTextColor(0xFF536175.toInt())
            setPadding(0,ui.dp(9),ui.dp(5),0)
        })
        row.addView(lines,LinearLayout.LayoutParams(0,LinearLayout.LayoutParams.WRAP_CONTENT,1f))
        row.addView(TextView(context).apply { text="›"; textSize=32f; setTextColor(0xFF526177.toInt()) })
        ui.divider(if (icon==null) 4 else 10)
        ui.add(row,0)
    }

    private fun dateTime(field:DeskField, value:String):()->String {
        var text=value
        val day=field.type=="date"
        ui.label(field.label + if(field.required) "" else " (선택)",if(ui.wide) 20f else 17f,bold=true,center=false)
        val choice=Button(ui.host).apply {
            textSize=ui.scale(21f)
            isAllCaps=false
            setTextColor(Color.BLACK)
            minHeight=ui.dp(if(ui.wide) 72 else 60)
            background=RippleDrawable(ColorStateList.valueOf(0x20000000),GradientDrawable().apply {
                setColor(Color.WHITE)
                setStroke(ui.dp(1),0xFFD3D9E1.toInt())
                cornerRadius=ui.dp(10).toFloat()
            },null)
        }
        fun update(selected:String) {
            text=selected
            choice.text=selected.ifEmpty { ui.t(if(day) "날짜 선택" else "시간 선택") }
            choice.contentDescription=ui.t(field.label)+" "+choice.text
            ui.touch()
        }
        update(value)
        ui.formDock.boundary()
        choice.setOnClickListener {
            ui.formDock.close()
            ui.touch()
            val zone=ZoneId.of("Asia/Seoul")
            val picker = if (day) {
                val d=runCatching { LocalDate.parse(text) }.getOrElse { LocalDate.now(zone) }
                DatePickerDialog(ui.host,{ _,y,m,n -> update(LocalDate.of(y,m+1,n).toString()) },d.year,d.monthValue-1,d.dayOfMonth)
            } else {
                val t=runCatching { LocalTime.parse(text) }.getOrElse { LocalTime.now(zone) }
                TimePickerDialog(ui.host,{ _,h,m -> update(LocalTime.of(h,m).toString()) },t.hour,t.minute,true)
            }
            if (!field.required) picker.setButton(DialogInterface.BUTTON_NEUTRAL,"지우기") { _,_ -> update("") }
            dialog=picker
            picker.show()
        }
        ui.add(choice,4)
        if (!field.required && field.hint.isNotEmpty()) ui.label(field.hint,15f,center=false)
        return { text }
    }

    private fun quantity(field:DeskField, value:String):()->String {
        ui.label(field.label,if (ui.wide) 20f else 17f,bold=true,center=false)
        val row=LinearLayout(ui.host)
        var count=value.toIntOrNull()?.coerceIn(field.minimum,field.maximum) ?: field.minimum
        val display=EditText(ui.host).apply {
            isSaveEnabled=false
            contentDescription=field.label
            inputType=InputType.TYPE_CLASS_NUMBER
            filters=arrayOf(InputFilter.LengthFilter(6))
            textSize=ui.scale(23f)
            setTextColor(Color.BLACK)
            gravity=Gravity.CENTER
            setText(count.toString())
            doAfterTextChanged { ui.touch() }
        }
        ui.formDock.attach(display,field.label,"integer")
        fun button(icon:String,label:String,delta:Int)=Button(ui.host).apply {
            text=icon
            textSize=ui.scale(26f)
            minHeight=ui.dp(68)
            minWidth=ui.dp(68)
            contentDescription=field.label+" "+label
            setTextColor(Color.BLACK)
            background=RippleDrawable(ColorStateList.valueOf(0x20121A24),null,ColorDrawable(Color.WHITE))
            setOnClickListener {
                ui.formDock.close()
                count=(display.text.toString().toIntOrNull() ?: count).coerceIn(field.minimum,field.maximum)
                val next=count.toLong()+delta
                if (next in field.minimum.toLong()..field.maximum.toLong()) display.setText(next.toString())
                ui.touch()
            }
        }
        row.addView(button("−","줄이기",-field.increment))
        row.addView(display,LinearLayout.LayoutParams(0,LinearLayout.LayoutParams.MATCH_PARENT,1f))
        row.addView(button("+","늘리기",field.increment))
        ui.add(row,4)
        if (field.hint.isNotEmpty()) ui.label(field.hint,15f,center=false)
        return { display.text.toString() }
    }

    fun show(page:DeskPage, values:Map<String,String>, warning:String) {
        val stage = when (page.stage) {
            "catalog" -> if (page.kind=="visitor") "행사 선택    ›    참가 정보" else if (page.kind=="item") "물품 선택    ›    대여 조건    ›    신청 정보" else "장소 선택    ›    인원·시간    ›    신청 정보"
            "schedule","slots" -> "이용 조건 선택"
            "apply" -> "신청 정보"
            else -> ""
        }
        if (stage.isNotEmpty()) ui.label(stage,17f,0xFF526177.toInt(),true,false)
        ui.label(page.title,if(ui.wide) 34f else 26f,bold=true,center=page.finished).isAccessibilityHeading=true
        if (page.detail.isNotEmpty()) ui.label(page.detail,if(ui.wide) 21f else 17f,center=page.finished)
        if (page.ticket.isNotEmpty()) {
            ui.label("비회원 접수번호",17f,bold=true)
            ui.label(page.ticket.chunked(4).joinToString(" "),29f,bold=true)
            ui.label("조회와 이용 처리에 필요합니다. 따로 기록하고 다른 사람에게 보여 주지 마세요.",15f)
        }
        if (warning.isNotEmpty()) ui.label(warning,17f,0xFFA52A26.toInt(),true)
            .accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        val fields = page.fields.associate {
            val value=values[it.key].orEmpty()
            it.key to when {
                it.type=="number" && it.increment>0 && it.maximum>=it.minimum -> quantity(it,value)
                it.type=="date" || it.type=="time" -> dateTime(it,value)
                else -> controls.input(it,value)
            }
        }
        page.fields.singleOrNull()?.takeIf { it.type == "secret" }?.let { field ->
            ui.formDock.focus(field.label)
        }
        page.actions.forEach { action ->
            if (!action.submit) {
                val icon = if (action.availability.isEmpty()) null else when (page.kind) {
                    "room" -> R.drawable.menu_room
                    "visitor" -> R.drawable.menu_event
                    else -> R.drawable.menu_item
                }
                link(action.label,action.detail,icon,action.photo) { ui.openDesk(action.command) }
                return@forEach
            }
            ui.button(action.label + if (action.detail.isEmpty()) "" else "\n"+action.detail,action.submit) {
                val body = if(action.submit) fields.mapValues { it.value() } else emptyMap()
                val missing = if(action.submit) page.missing(body) else null
                if (missing!=null) {
                    ui.touch()
                    ui.formDock.focus(missing)
                    Toast.makeText(ui.host,ui.t("필수 입력 확인")+" · "+ui.t(missing),Toast.LENGTH_SHORT).show()
                } else ui.openDesk(action.command,body)
            }
        }
        if (!page.finished) ui.label("입력이 없으면 60초 후 화면이 초기화됩니다.",14f)
    }
}
