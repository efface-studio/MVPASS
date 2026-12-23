package studio.efface.facepass

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.util.AttributeSet
import android.view.View

internal enum class LoadingLayout(val message:String) {
    STARTUP("기기 정보를 확인하고 있습니다"), LIST("화면을 불러오고 있습니다"),
    FORM("화면을 불러오고 있습니다"), CALENDAR("예약 시간을 확인하고 있습니다"),
    RESULT("확인하고 있습니다"), MANAGEMENT("관리자 정보를 확인하고 있습니다"), CALL("호출 중");

    companion object {
        fun destination(service:Boolean, shortcut:DeskShortcut?, page:DeskPage?, command:String):LoadingLayout {
            if (!service) return RESULT
            if (page == null) return if (shortcut == DeskShortcut.HISTORY) FORM else LIST
            page.calendar?.let { return if (it.confirm == command) FORM else CALENDAR }
            val action = page.actions.firstOrNull { it.command == command }
            if (page.stage == "schedule" && action?.label == "날짜와 시간 선택") return CALENDAR
            return when (page.stage) {
                "intake" -> if (action?.graphic == "history") FORM else LIST
                "catalog","clubs","club","schedule","summary","history" -> FORM
                else -> RESULT
            }
        }
    }
}

/** Static shapes only. Never paint cached content, field lengths or personal data. */
internal class KioskSkeleton @JvmOverloads constructor(context:Context, attrs:AttributeSet?=null) : View(context,attrs) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFEBEEF3.toInt() }
    private val density = resources.displayMetrics.density
    private var target = LoadingLayout.STARTUP

    init {
        isSaveEnabled = false
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        accessibilityLiveRegion = ACCESSIBILITY_LIVE_REGION_POLITE
        contentDescription = target.message
    }

    fun display(kind:LoadingLayout, translate:(String)->String = { it }): KioskSkeleton {
        target = kind
        contentDescription = translate(target.message)
        invalidate()
        return this
    }

    override fun onDraw(canvas:Canvas) {
        super.onDraw(canvas)
        val w = minOf(width.toFloat(),760f*density)
        val h = minOf(height.toFloat(),850f*density)
        if (w <= 0 || h <= 0) return
        val x0 = (width-w)/2
        val y0 = (height-h)/2
        fun block(x:Float,y:Float,width:Float,height:Float,radius:Float=12f) {
            val r = minOf(radius*density,height/2)
            canvas.drawRoundRect(x0+x,y0+y,x0+x+width,y0+y+height,r,r,paint)
        }
        val heading = minOf(h*.063f,38f*density)
        if (target == LoadingLayout.CALL) {
            block(w*.17f,h*.36f,w*.66f,h*.28f,16f)
            return
        }
        if (target == LoadingLayout.RESULT) {
            val size = minOf(h*.15f,w*.27f,112*density)
            block((w-size)/2,h*.22f,size,size,100f)
            block(w*.29f,h*.45f,w*.42f,heading)
            block(w*.16f,h*.57f,w*.68f,heading*.60f)
            return
        }
        block(0f,h*.04f,w*.42f,heading)
        block(0f,h*.04f+heading*1.42f,w*.62f,heading*.56f)
        when (target) {
            LoadingLayout.STARTUP -> {
                block(0f,h*.20f,w*.72f,heading)
                repeat(3) { block(it*w*.31f,h*.71f,w*.28f,h*.07f,32f) }
                block(0f,h*.83f,w,h*.11f,20f)
            }
            LoadingLayout.CALENDAR -> repeat(35) {
                block((it%7)*w*.146f,(it/7)*h*.14f+h*.24f,w*.124f,h*.115f)
            }
            LoadingLayout.LIST -> {
                val row = minOf(w*.20f,h*.14f)
                repeat(if (h > 670f*density) 4 else 3) {
                    val y = it*h*.184f+h*.22f
                    block(0f,y,w*.27f,row)
                    block(w*.31f,y+row*.09f,w*.33f,row*.22f)
                    block(w*.31f,y+row*.45f,w*.52f,row*.14f)
                    block(w*.31f,y+row*.75f,w*.27f,row*.13f)
                }
            }
            LoadingLayout.FORM,LoadingLayout.MANAGEMENT -> {
                repeat(3) {
                    val y = it*h*.187f+h*.23f
                    block(0f,y,w*.22f,heading*.54f)
                    block(0f,y+h*.053f,w,h*.094f)
                }
                block(0f,h*.83f,w,h*.11f)
            }
            else -> Unit
        }
    }
}
