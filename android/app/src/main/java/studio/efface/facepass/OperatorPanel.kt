package studio.efface.facepass

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import androidx.core.graphics.drawable.toDrawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.text.InputFilter
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.FrameLayout
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.graphics.toColorInt
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.concurrent.Executor

/** Credentials live only in this protected window and in the serial station. */
@SuppressLint("SetTextI18n")
class OperatorPanel(
    private val owner: Activity,
    private val worker: Executor,
    private val station: Station,
    private val blue: Int,
    private val manageFace: (withdraw: Boolean, expires: Long) -> Boolean,
    private val cameraSummary: (Boolean) -> String?,
) {
    private val dp = owner.resources.displayMetrics.density
    private val ink = "#101D35".toColorInt()
    private val muted = "#52647D".toColorInt()
    private val dialog = Dialog(owner)
    private val scroll = ScrollView(owner)
    private val body = LinearLayout(owner)
    private val layout = owner.resources.configuration.let { TerminalLayout(it.screenWidthDp,it.screenHeightDp) }
    private val dock = FormDock(owner,scroll,{blue}) { editing ->
        if (layout.split && dialog.isShowing) sizePanel(editing)
    }

    private fun sizePanel(editing: Boolean) {
        val available = owner.resources.configuration.screenWidthDp - 32
        val width = if (layout.split && editing) minOf(available,1200) else minOf(available,560)
        dialog.window?.setLayout(dp(width),ViewGroup.LayoutParams.WRAP_CONTENT)
    }
    private val code = StringBuilder()
    private var generation = 0
    private var handedOff = false
    private val skeleton = KioskSkeleton(owner).apply {
        visibility = View.GONE
        isClickable = true
        isFocusable = true
    }
    private var busy = false
        set(value) {
            field = value
            if (value) dock.close()
            scroll.visibility = if (value) View.INVISIBLE else View.VISIBLE
            skeleton.visibility = if (value) View.VISIBLE else View.GONE
            if (value) skeleton.requestFocus()
        }
    private val expire = Runnable { close() }
    private fun dp(value: Int) = (dp*value).toInt()
    private fun shape(color: Int, radius: Int) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = dp(radius).toFloat()
    }
    private fun align(height: Int = ViewGroup.LayoutParams.WRAP_CONTENT) =
        LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,height).apply { topMargin=dp(10) }

    fun open(paired: Boolean) {
        if (dialog.isShowing) return
        worker.execute { station.edit() }
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        dialog.window?.apply {
            addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            setBackgroundDrawable(Color.TRANSPARENT.toDrawable())
        }
        body.orientation = LinearLayout.VERTICAL
        body.setPadding(dp(22),dp(13),dp(22),dp(16))
        body.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        if (Build.VERSION.SDK_INT >= 30) {
            body.importantForContentCapture = View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS
        }
        scroll.background = shape(Color.WHITE,24)
        scroll.addView(body)
        val container = LinearLayout(owner).apply {
            orientation = if (layout.split) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            isBaselineAligned = false
            background = shape(Color.WHITE,24)
            if (layout.split) {
                val width = minOf(owner.resources.configuration.screenWidthDp - 32,1200)
                addView(scroll,LinearLayout.LayoutParams(0,-2,1f))
                addView(dock.view,dp(width * 59 / 100),-2)
            } else {
                addView(scroll,LinearLayout.LayoutParams(-1,-2,1f))
                addView(dock.view,-1,-2)
            }
        }
        dialog.setContentView(FrameLayout(owner).apply {
            background = shape(Color.WHITE,24)
            addView(container,FrameLayout.LayoutParams(-1,-2))
            addView(skeleton,FrameLayout.LayoutParams(-1,-1).apply {
                setMargins(dp(24),dp(12),dp(24),dp(12))
            })
        })
        dialog.setCanceledOnTouchOutside(false)
        dialog.setOnDismissListener {
            clear()
            if (!handedOff) worker.execute { station.closeOperator() }
        }
        if (paired) unlock() else setup()
        dialog.show()
        sizePanel(dock.view.visibility == View.VISIBLE)
    }

    val showing get() = dialog.isShowing
    fun close() { if (dialog.isShowing) dialog.dismiss() }

    private fun clear() {
        dock.reset()
        generation++
        busy = false
        body.removeCallbacks(expire)
        for (i in 0 until body.childCount) (body.getChildAt(i) as? EditText)?.text?.clear()
        body.removeAllViews()
        code.clear()
    }

    private fun section(title: String,seconds: Long = 90) {
        clear()
        body.postDelayed(expire,seconds.coerceIn(1,180)*1000)
        scroll.scrollTo(0,0)
        text(title,32,ink).setTypeface(null,Typeface.BOLD)
    }

    private fun text(value: String, size: Int = 17, tint: Int = muted) = TextView(owner).apply {
        text=value
        textSize=size.toFloat()
        setTextColor(tint)
        setLineSpacing(dp(3).toFloat(),1f)
        isSaveEnabled=false
        body.addView(this,align())
    }

    private fun field(label: String, kind: Int, limit: Int): EditText {
        val title=text(label,19,ink)
        return EditText(owner).apply {
            id=View.generateViewId()
            title.labelFor=id
            isSaveEnabled=false
            setSingleLine()
            inputType=kind
            imeOptions=EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING or EditorInfo.IME_ACTION_DONE
            filters=arrayOf(InputFilter.LengthFilter(limit))
            setPadding(dp(14),dp(6),dp(14),dp(6))
            background=shape(Color.WHITE,12).apply { setStroke(dp(1),0xFFB9C2CE.toInt()) }
            setTextColor(ink)
            textSize=21f
            minHeight=dp(68)
            body.addView(this,align())
        }
    }

    private fun key(label: String, primary: Boolean = false, digit: Boolean = false, action: ()->Unit) =
        Button(owner).apply {
            isAllCaps=false
            text=label
            textSize=if (digit) 31f else 21f
            setTextColor(if(primary) Color.WHITE else if(digit) ink else blue)
            background=RippleDrawable(ColorStateList.valueOf(0x243568DA),
                shape(if(primary) blue else if(digit) 0xFFF2F4F6.toInt() else Color.WHITE,if(digit) 42 else 13).apply {
                    if (!digit && !primary) setStroke(dp(1),0xFFD8DFE9.toInt())
                },null)
            minHeight=dp(if (digit) 66 else 72)
            minWidth=0
            setPadding(0,0,0,0)
            setOnClickListener { if (!busy) action() }
        }

    private fun link(title: String, primary: Boolean = false, action: ()->Unit) {
        body.addView(key(title,primary,action=action),align())
    }

    private fun errorLabel() = text("",14,"#AF3029".toColorInt()).apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }

    private fun connect(raw:String) {
        skeleton.display(LoadingLayout.STARTUP)
        busy=true
        val expected = generation
        worker.execute {
            try { station.connect(raw) } finally {
                owner.runOnUiThread { if (expected == generation) close() }
            }
        }
    }

    private fun setup() {
        section("단말 연결")
        val input = field("일회용 연결 정보",InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD,16384)
        dock.attach(input,"일회용 연결 정보","invite")
        link("연결 정보 붙여넣기") {
            dock.close()
            input.onTextContextMenuItem(android.R.id.selectAll)
            input.onTextContextMenuItem(android.R.id.pasteAsPlainText)
        }
        val note = errorLabel()
        link("확인",true) {
            val raw = input.text.toString().trim()
            if (raw.isEmpty()) {
                note.text="입력 내용을 확인해 주세요."
            } else {
                connect(raw)
            }
        }
        link("취소",action=::close)
    }

    private fun unlock(ticketFor: RegistrationGrant? = null) {
        val length = if (ticketFor != null) 10 else 6
        if (ticketFor == null) section("관리자 키 입력")
        else section("얼굴 등록 코드 입력",ticketFor.expires-epoch())
        text(if (ticketFor == null) "관리자 웹에서 발급한 이 기기의 6자리 키를 입력해 주세요."
            else "본인 확인과 별도 동의를 마친 사용자의 10자리 코드를 입력해 주세요.",16)
        val config = owner.resources.configuration
        val keyDiameter = minOf(config.screenWidthDp / 6,(config.screenHeightDp - 372) / 4).coerceIn(56,82)
        val dots=text("",if (length == 6) 26 else 20,ink).apply { gravity = Gravity.CENTER; letterSpacing = 0.12f }
        val note=errorLabel().apply { gravity=Gravity.CENTER }
        fun update() {
            dots.text="●".repeat(code.length)+"○".repeat(length-code.length)
            dots.contentDescription="${length}자리 중 "+code.length+"자리 입력"
        }
        update()
        val expected=generation
        for (row in 0..3) {
            val keys=LinearLayout(owner).apply { gravity=Gravity.CENTER }
            body.addView(keys,align())
            for (i in 0..2) {
                val label = if (row == 3) listOf("","0","⌫")[i] else (row*3+i+1).toString()
                val button=key(label,digit=true) {
                    note.text=""
                    if (label=="⌫") {
                        if(code.isNotEmpty()) code.deleteCharAt(code.lastIndex)
                    } else if (code.length < length) code.append(label)
                    update()
                    if (code.length==length) {
                        skeleton.display(LoadingLayout.MANAGEMENT)
                        busy=true
                        val digits = code.toString()
                        code.clear()
                        if (ticketFor != null) {
                            connect(digits)
                        } else worker.execute {
                            val response=runCatching { station.verifyOperator(digits) }
                            owner.runOnUiThread {
                                if (!dialog.isShowing || expected!=generation) return@runOnUiThread
                                busy=false
                                response.onSuccess(::dashboard).onFailure {
                                    update()
                                    note.text=if (it is Retry) "키를 확인해 주세요. 5회 틀리면 잠깁니다."
                                        else "네트워크와 단말 상태를 확인해 주세요."
                                }
                            }
                        }
                    }
                }
                if(label.isEmpty()) button.visibility=View.INVISIBLE
                if(label=="⌫") button.contentDescription="마지막 숫자 지우기"
                keys.addView(button,LinearLayout.LayoutParams(dp(keyDiameter),dp(keyDiameter)).apply {
                    marginStart=dp(7); marginEnd=dp(7)
                })
            }
        }
        if (ticketFor == null) link("취소",action=::close)
        else link("관리자 메뉴로") { dashboard(ticketFor) }
    }

    private fun dashboard(session: RegistrationGrant) {
        if (session.expires <= epoch()) { close(); return }
        section("관리자 메뉴",session.expires-epoch())
        val state = session.panel
        text("MVPASS "+BuildConfig.VERSION_NAME+" · 빌드 "+BuildConfig.VERSION_CODE,15)
        cameraSummary(session.biometric)?.let { text(it,15) }
        station.updates.summary?.let { summary ->
            val note=text("설치 권한을 변경한 뒤 관리자 메뉴를 다시 열어 주세요. 전용 홈으로 설정하지 않은 기기는 업데이트 후 앱을 다시 열어 주세요.",15)
            link(summary) {
                val expected=generation
                fun valid() = dialog.isShowing && generation==expected && session.expires>epoch()
                if (!valid() || busy) return@link
                busy=true
                station.updates.authorize(owner,::valid) { result ->
                    if (valid()) {
                        busy=false
                        note.text=result
                        note.announceForAccessibility(result)
                    }
                }
            }
        }
        val launcher=station.updates.launcher
        if (launcher.supported) {
            val note=text(if (launcher.dedicated)
                "기본 홈이 MVPASS입니다. 일반 태블릿으로 돌아가려면 기존 홈 앱을 선택하세요."
                else "전용 기기에서만 설정하세요. 기본 홈을 MVPASS로 바꾸면 홈 버튼을 누르거나 업데이트가 끝날 때 키오스크가 열립니다.",15)
            link(if (launcher.dedicated) "기본 홈 앱 변경" else "전용 키오스크 홈 설정") {
                if (!dialog.isShowing || session.expires<=epoch() || busy) return@link
                runCatching { launcher.configure(owner) }.onFailure {
                    note.text="Android 설정에서 기본 홈 앱을 확인해 주세요."
                    note.announceForAccessibility(note.text)
                }
            }
        }
        text(listOfNotNull(session.site,state?.name).joinToString("  ·  "),19,ink)
        val counts = listOfNotNull(state?.checks?.let { "출석 ${it}건" },state?.requests?.let { "현장 접수 ${it}건" })
        if (counts.isNotEmpty()) text("오늘   "+counts.joinToString("   ·   "),20,ink)
        if (state != null) {
            val expected = generation
            val status = text("관리자 키는 최대 3분간 유효합니다.",15)
            fun refresh(action: String) {
                skeleton.display(LoadingLayout.MANAGEMENT)
                busy=true
                worker.execute {
                    val result=runCatching { station.manage(session,action) }
                    owner.runOnUiThread {
                        if (!dialog.isShowing || expected != generation) return@runOnUiThread
                        result.onSuccess {
                            dashboard(it)
                            if (dialog.isShowing) status.announceForAccessibility("기기 정보가 업데이트되었습니다.")
                        }.onFailure {
                            worker.execute { station.edit() }
                            unlock()
                            errorLabel().text="연결 상태를 확인하고 다시 인증해 주세요."
                        }
                    }
                }
            }
            link("기기 동기화") { refresh("inspect") }
            if (state.requests != null) {
                if (state.siteEnabled) {
                    text(if (state.paused) "이 기기의 현장 접수를 멈췄습니다. 출석은 이용할 수 있습니다."
                        else "현장 접수를 중지해도 출석과 다른 기기의 접수는 유지됩니다.",16)
                    link(if (state.paused) "이 기기 현장 접수 재개" else "이 기기 현장 접수 중지") {
                        refresh(if (state.paused) "resume" else "pause")
                    }
                } else text("사업장에서 현장 접수가 꺼져 있습니다.",16)
            }
        }
        if (session.purpose != Purpose.ACCESS) link("사용자 등록") { register(session) }
        if (BuildConfig.RGB_PILOT && state?.face == true && session.purpose == Purpose.ATTENDANCE &&
            station.trialPermit != null) {
            text("일반 카메라 · 동작 확인 시험",19,ink)
            text("회원 아이디와 비밀번호로 본인을 확인합니다. 등록이나 철회로 출석이 처리되지는 않습니다.",16)
            fun transfer(withdraw: Boolean) {
                if (session.expires <= epoch() || !dialog.isShowing) return close()
                handedOff = manageFace(withdraw,session.expires)
                close()
            }
            link("회원 얼굴 등록") { transfer(false) }
            link("얼굴 등록 철회") { transfer(true) }
        } else if (session.biometric) link("기존 사용자 얼굴 등록") { unlock(session) }
        else if (state?.face == true) text(when (station.faceSetup) {
            "model" -> if (BuildConfig.RGB_PILOT) "기기를 동기화한 뒤 서비스 운영자에게 이 기기의 일반 카메라 시험 승인을 요청해 주세요."
                else "이 지점에 승인된 얼굴 인식 모델이 필요합니다. 모델을 설정한 뒤 단말 승인을 확인해 주세요."
            "device" -> "단말의 얼굴 인증 승인이 필요합니다. 앱 버전과 기기 승인 상태를 확인해 주세요."
            else -> "기기와 얼굴 인식 모델 검증이 끝나면 얼굴 등록을 이용할 수 있습니다."
        },16)
        link("잠그고 나가기",true,::close)
    }

    private fun passwordField(label: String, kind: Int): EditText {
        val edit = field(label,kind or InputType.TYPE_TEXT_VARIATION_PASSWORD,256)
        body.removeView(edit)
        val row = FrameLayout(owner)
        edit.setPadding(dp(14),dp(6),dp(76),dp(6))
        edit.isLongClickable = false
        edit.setTextIsSelectable(false)
        row.addView(edit,-1,-2)
        val mask = android.text.method.PasswordTransformationMethod.getInstance()
        val eye = android.widget.ImageButton(owner).apply {
            setImageResource(android.R.drawable.ic_menu_view)
            background = RippleDrawable(ColorStateList.valueOf(0x241B2B40),null,null)
            isSaveEnabled = false
        }
        fun reveal(visible: Boolean) {
            edit.transformationMethod = if (visible) null else mask
            edit.setSelection(edit.text.length)
            eye.contentDescription = label + if (visible) " 숨기기" else " 보기"
            eye.setColorFilter(if (visible) blue else muted)
        }
        row.addView(eye,FrameLayout.LayoutParams(dp(64),dp(60),Gravity.END or Gravity.CENTER_VERTICAL))
        body.addView(row,align())
        dock.attach(edit,label,"password")
        val activate = edit.onFocusChangeListener
        edit.setOnFocusChangeListener { view, active ->
            if (!active) reveal(false)
            activate?.onFocusChange(view,active)
        }
        eye.setOnClickListener {
            edit.requestFocus()
            reveal(edit.transformationMethod != null)
        }
        reveal(false)
        return edit
    }

    private fun register(grant: RegistrationGrant) {
        section("사용자 등록",grant.expires-epoch())
        val end=DateTimeFormatter.ofPattern("yyyy.MM.dd HH:mm").withZone(ZoneId.of("Asia/Seoul"))
            .format(Instant.ofEpochSecond(grant.validUntil))
        text(grant.site+" · "+end+"까지 이용")
        val kind=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        val name=field("이름",kind,80)
        val affiliation=field("소속",kind,80)
        dock.attach(name,"이름")
        dock.attach(affiliation,"소속")
        val member = if (grant.canIssueMember) {
            text("회원 로그인 계정",22,ink).setTypeface(null,Typeface.BOLD)
            text("로그인 계정을 만들지 않으려면 세 칸 모두 비워 두세요.",16)
            val login = field("회원 아이디 (선택)",kind,64)
            dock.attach(login,"회원 아이디","login")
            val password = passwordField("회원 비밀번호",kind)
            val confirmation = passwordField("회원 비밀번호 확인",kind)
            val read = { AssistedMember(login.text.toString().trim(),password.text.toString(),confirmation.text.toString()) }
            read
        } else null
        if(grant.form.instructions.isNotEmpty()) text(grant.form.instructions)
        val controls=QuestionInputs(owner,dock=dock,add={ body.addView(it,align()) },
            titleFor={ text(it,18,ink) },makeEditor={ label,_ -> field(label,kind,80) },hint={ text(it,16) })
        val inputs=grant.form.fields.associate { it.key to controls.input(it,"") }
        dock.boundary()
        val personal=CheckBox(owner).apply {
            setOnCheckedChangeListener { _,_ -> dock.close() }
            text="본인의 이름·소속·이용 이력 처리 동의 확인"
            setTextColor(ink); minHeight=dp(48); isSaveEnabled=false
            body.addView(this,align())
        }
        val consent=if(grant.biometric) field("얼굴 등록 시 별도 동의 증빙 번호",kind,80) else null
        if (consent != null) dock.attach(consent,"별도 동의 증빙 번호")
        text(if (grant.biometric) "얼굴 특징값은 기기에서 추출합니다. 증빙 번호를 입력하면 등록을 시작합니다. 비워 두면 명단만 저장합니다."
            else if (BuildConfig.RGB_PILOT && station.trialPermit != null) "얼굴 등록은 명단 저장 후 관리자 메뉴의 회원 얼굴 등록에서 진행하세요."
            else "승인된 모델과 단말이 필요합니다. 지금은 명단만 등록할 수 있습니다.")
        val note=errorLabel()
        val expected=generation
        link("등록",true) {
            val who=name.text.toString().trim()
            val team=affiliation.text.toString().trim()
            val evidence=consent?.text?.toString()?.trim()?.takeIf { it.isNotEmpty() }
            val answers=inputs.mapValues { it.value() }
            val account = member?.invoke()
            val problem = account?.problem ?: grant.form.problem(answers)
            if (!personal.isChecked || !validField(who) || !validField(team) ||
                evidence!=null && !validField(evidence)) {
                note.text="이름, 소속과 동의 내용을 확인하세요."
            } else if (problem != null) {
                note.text=problem
            } else {
                val credentials = account?.credentials()
                dock.reset()
                skeleton.display(LoadingLayout.RESULT)
                busy=true
                worker.execute {
                    val result=runCatching { station.createProfile(who,team,evidence,grant.form.submission(answers),credentials) }
                    owner.runOnUiThread {
                        if (!dialog.isShowing || expected!=generation) return@runOnUiThread
                        if(result.isSuccess) close()
                        else {
                            worker.execute { station.edit() }
                            unlock()
                            errorLabel().text=when((result.exceptionOrNull() as? Retry)?.reason) {
                                "exists" -> "같은 이름과 소속으로 등록된 사용자가 있습니다."
                                "member_login_taken" -> "이미 사용 중인 회원 아이디입니다. 새로 인증하고 다른 아이디를 입력해 주세요."
                                "member_unavailable" -> "회원 계정을 발급할 권한이 없습니다. 기관 관리자에게 문의해 주세요."
                                "form" -> "가입 양식이 변경됐거나 응답을 확인할 수 없습니다. 새로 인증해 주세요."
                                else -> "등록 결과를 관리자에서 확인한 뒤 다시 시도하세요."
                            }
                        }
                    }
                }
            }
        }
        link("관리자 메뉴로") { dashboard(grant) }
    }
}
