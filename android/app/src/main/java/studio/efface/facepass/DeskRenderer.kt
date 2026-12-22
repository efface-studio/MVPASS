package studio.efface.facepass

import android.annotation.SuppressLint
import android.graphics.Color
import android.text.InputFilter
import android.text.InputType
import android.view.View
import android.widget.*

@SuppressLint("SetTextI18n")
internal class QuestionInputs(
    private val context: android.content.Context,
    private val add: (View)->Unit,
    private val titleFor: (String)->TextView,
    private val makeEditor: (String,Boolean)->EditText,
    private val hint: (String)->Unit,
    private val touch: ()->Unit = {}
) {
    fun input(field: DeskField, value: String): () -> String {
        val label = field.label + if(field.required) "" else " (선택)"
        val read: ()->String
        when (field.type) {
            "check" -> {
                val check = CheckBox(context).apply {
                    text = label
                    textSize = 17f
                    setTextColor(Color.BLACK)
                    isSaveEnabled = false
                    isChecked = value == "확인"
                    setOnCheckedChangeListener { _,_ -> touch() }
                }
                add(check)
                read = { if (check.isChecked) "확인" else "" }
            }
            "select" -> {
                val title = titleFor(label)
                val spinner = Spinner(context).apply {
                    id = View.generateViewId()
                    title.labelFor = id
                    isSaveEnabled = false
                    adapter = ArrayAdapter(context,android.R.layout.simple_spinner_dropdown_item,
                        listOf("선택하세요")+field.options)
                    setSelection(field.options.indexOf(value)+1)
                    onItemSelectedListener = object: AdapterView.OnItemSelectedListener {
                        override fun onItemSelected(p:AdapterView<*>?,v:View?,i:Int,id:Long) { touch() }
                        override fun onNothingSelected(p:AdapterView<*>?) {}
                    }
                }
                add(spinner)
                read = { field.options.getOrNull(spinner.selectedItemPosition-1).orEmpty() }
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
        titleFor={ ui.label(it,16f,bold=true,center=false) },
        makeEditor=ui::field,
        hint={ ui.label(it,14f,0xFF52647D.toInt(),center=false,gap=3) },
        touch={ ui.touch() })

    fun show(page:DeskPage, values:Map<String,String>, warning:String) {
        ui.label(page.title,24f,bold=true)
        if (page.detail.isNotEmpty()) ui.label(page.detail,17f,center=page.finished)
        if (page.ticket.isNotEmpty()) {
            ui.label("비회원 접수번호",17f,bold=true)
            ui.label(page.ticket.chunked(4).joinToString(" "),29f,bold=true)
            ui.label("조회와 이용 처리에 필요합니다. 따로 기록하고 다른 사람에게 보여 주지 마세요.",15f)
        }
        if (warning.isNotEmpty()) ui.label(warning,17f,0xFFA52A26.toInt(),true)
            .accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        val fields = page.fields.associate { it.key to controls.input(it,values[it.key].orEmpty()) }
        page.actions.forEach { action ->
            ui.button(action.label + if (action.detail.isEmpty()) "" else "\n"+action.detail,action.submit) {
                val body = if(action.submit) fields.mapValues { it.value() } else emptyMap()
                val missing = if(action.submit) page.missing(body) else null
                if (missing!=null) {
                    ui.touch()
                    Toast.makeText(ui.host,"필수 입력 확인 · "+missing,Toast.LENGTH_SHORT).show()
                } else ui.openDesk(action.command,body)
            }
        }
        if (!page.finished) ui.label("입력이 없으면 60초 후 화면이 초기화됩니다.",14f)
    }
}
