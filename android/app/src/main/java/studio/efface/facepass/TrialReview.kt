package studio.efface.facepass

import android.content.res.ColorStateList
import android.view.Gravity
import android.widget.CheckBox
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

internal fun TerminalHome.trialReview(
    visit: TrialVisit, name: String, qr: Boolean, confirm: (Boolean,Boolean) -> Unit
) {
    val size = if (wide) 21f else 17f
    label(visit.mode.title,if (wide) 32f else 25f,bold=true,center=false).isAccessibilityHeading = true
    label("",size+4,bold=true,center=false).text = name
    if (visit.mode == TrialMode.WITHDRAW) {
        label("이 지점에서 등록한 얼굴 특징값을 삭제합니다. 다른 지점에서 등록한 정보와 기존 출석 기록은 유지됩니다.",size,center=false)
        button("얼굴 등록 철회하기") { confirm(false,false) }
        return
    }
    val end = DateTimeFormatter.ofPattern("yyyy.MM.dd HH:mm").withZone(ZoneId.of("Asia/Seoul"))
        .format(Instant.ofEpochSecond(visit.permit.expires-1)) + " (KST)"
    label("얼굴 출석을 위해 본인의 얼굴을 등록해 주세요.",size,bold=true,center=false)
    label("일반 카메라로 화면 빛에 대한 얼굴 반응과 고개 움직임을 확인합니다. 사진과 영상은 저장하거나 전송하지 않습니다. 얼굴 특징값은 서버에 암호화해 보관하고 기기에서 대조합니다.",size,center=false)
    label(if (visit.permit.sharing == "organization")
        "이 기관에서 이용 권한이 있는 지점의 승인된 키오스크에 얼굴 특징값을 동기화합니다."
        else "이 지점의 승인된 키오스크에 얼굴 특징값을 동기화합니다.",size,center=false)
    label("",size,center=false).text = t("등록은 {date}까지 유효하며 관리자 메뉴에서 철회할 수 있습니다. 서버에 동의 시각과 출석 기록이 남습니다.").replace("{date}",end)
    label(if (qr) "동의하지 않아도 회원 로그인이나 QR로 출석할 수 있습니다."
        else "동의하지 않아도 회원 로그인으로 출석할 수 있습니다.",size,0xFF52647D.toInt(),center=false)
    divider(16)
    fun choice(copy: String) = CheckBox(host).apply {
        text = t(copy)
        textSize = scale(size)
        setTextColor(0xFF182336.toInt())
        buttonTintList = ColorStateList.valueOf(accent)
        minHeight = dp(if (wide) 72 else 60)
        gravity = Gravity.CENTER_VERTICAL
        isSaveEnabled = false
        setPadding(dp(8),dp(6),0,dp(6))
        add(this,8)
    }
    val personal = choice("[필수] 회원 정보와 출석 기록 처리에 동의합니다")
    val biometric = choice("[필수] 얼굴 특징값 수집·보관 및 키오스크 동기화에 동의합니다")
    val next = button("동의하고 촬영 시작",enabled=false) {
        if (personal.isChecked && biometric.isChecked) confirm(true,true)
    }
    for (field in listOf(personal,biometric)) field.setOnCheckedChangeListener { _,_ ->
        touch()
        next.isEnabled = personal.isChecked && biometric.isChecked
        next.alpha = if (next.isEnabled) 1f else 0.4f
    }
}

internal fun trialFailure(reason: String?) = when (reason) {
    "key" -> "관리자 인증 시간이 지났습니다. 다시 인증해 주세요."
    "limited" -> "로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요."
    "credentials" -> "아이디 또는 비밀번호를 확인해 주세요."
    "full" -> "시험 등록 인원을 모두 채웠어요."
    "empty" -> "먼저 얼굴을 등록해 주세요"
    "enrolled" -> "이미 등록된 얼굴입니다."
    "linked" -> "이 계정에는 이미 얼굴이 등록되어 있습니다."
    "absent" -> "이 지점에 등록한 얼굴 정보가 없습니다. 등록하신 지점에서 철회해 주세요."
    "front_timeout" -> "정면 확인이 지연됐어요. 카메라를 눈높이에 맞추고 다시 시작해 주세요."
    "check_timeout" -> "얼굴 확인 시간이 초과됐어요. 다시 시도하거나 다른 출석 방법을 선택해 주세요."
    "reflection" -> "화면 빛이 얼굴에 반사되는 정도를 확인하지 못했어요. 직사광선을 피해 화면을 정면으로 봐 주세요."
    "capture_gap" -> "촬영이 잠시 끊겼어요. 카메라를 바라보고 다시 시도해 주세요."
    "presentation" -> "실제 얼굴인지 확인하지 못했어요. 얼굴 전체가 보이도록 카메라를 바라봐 주세요."
    "model" -> "얼굴 확인 기능을 불러오지 못했어요. 관리자에게 알려 주세요."
    "similar" -> "다른 얼굴과 구분하기 어려워 등록을 멈췄어요. 관리자에게 확인을 요청해 주세요."
    "heat" -> "기기가 뜨겁습니다. 잠시 후 다시 시도해 주세요."
    "camera" -> "카메라를 사용할 수 없습니다. 권한과 연결 상태를 확인해 주세요."
    "inconsistent" -> "촬영 중 얼굴이 일관되게 확인되지 않았어요. 한 분만 화면을 바라봐 주세요."
    "ambiguous","unknown" -> "등록된 한 사람의 얼굴을 확인할 수 없어요. 정면에서 다시 시도해 주세요."
    "timeout" -> "촬영 시간이 지났습니다. 다시 시도해 주세요."
    else -> "연결 상태와 회원의 이용 권한을 확인한 뒤 다시 시도해 주세요."
}
