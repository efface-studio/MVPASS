package studio.efface.facepass

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.os.SystemClock
import android.util.AttributeSet
import android.view.View
import androidx.core.graphics.toColorInt
import kotlin.math.cos

class GuideView(context: Context, attrs: AttributeSet): View(context,attrs) {
    private val dp = resources.displayMetrics.density
    private val pen = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 3 * dp
        color = Color.WHITE
        strokeCap = Paint.Cap.ROUND
        setShadowLayer(3*dp,0f,dp,0x66000000)
    }
    private val circle = Paint(Paint.ANTI_ALIAS_FLAG)
    private val bounds = RectF()
    private val starts = floatArrayOf(18f,108f,198f,288f)
    var accent="#2458DD".toColorInt()
        set(value) { field=value; invalidate() }
    private var direction = 0
    private var holding = false
    private var since = 0L
    private var trial: List<TrialBox>? = null

    private var light: TrialLight? = null
    internal fun showTrial(boxes: List<TrialBox>?, illumination: TrialLight? = null) {
        if (trial == boxes && light === illumination) return
        light = illumination
        trial = boxes
        invalidate()
    }

    fun show(screen: Screen) {
        val next = when (screen.message) { "left" -> -1; "right" -> 1; else -> 0 }
        if (direction != next) since = SystemClock.uptimeMillis()
        direction = next
        holding = screen.progress.any { it in 1..99 }
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        trial?.let { boxes ->
            light?.let {
                // Leave the middle of the live preview unobscured. No flash or brightness override.
                circle.color = when (it.channel) {
                    0 -> 0xE8FF8696.toInt()
                    1 -> 0xE87AC68C.toInt()
                    else -> 0xE88B9FFF.toInt()
                }
                val w = width.toFloat()
                val h = height.toFloat()
                val x = w * 0.15f
                val y = h * 0.12f
                canvas.drawRect(0f,0f,w,y,circle)
                canvas.drawRect(0f,h-y,w,h,circle)
                canvas.drawRect(0f,y,x,h-y,circle)
                canvas.drawRect(w-x,y,w,h-y,circle)
                it.displayed(SystemClock.elapsedRealtime())
            }
            for (box in boxes) {
                pen.color = when (box.state) {
                    "green" -> 0xFF45EB94.toInt()
                    "red" -> 0xFFFF675E.toInt()
                    else -> 0xFFDFE3EA.toInt()
                }
                bounds.set(box.left,box.top,box.right,box.bottom)
                canvas.drawRoundRect(bounds,14f*dp,14f*dp,pen)
            }
            return
        }
        val r = minOf(width*0.33f,height*0.32f)
        if (r < 1f) return
        val y = height/2f
        bounds.set(width/2f-r,y-r*1.24f,width/2f+r,y+r*1.24f)
        pen.color = if (holding) "#6DF2C1".toColorInt() else Color.WHITE
        for (a in starts) canvas.drawArc(bounds,a,54f,false,pen)
        if (direction == 0) return
        val size = minOf(25*dp,width*0.072f,r*0.5f)
        val animate = !holding && ValueAnimator.areAnimatorsEnabled() && isShown
        val shift = if (animate) (1-cos((SystemClock.uptimeMillis()-since)*Math.PI/650)).toFloat() else 0f
        val x = width/2f+direction*minOf(width/2f-size-6*dp,r+size*(0.38f+0.18f*shift))
        circle.color = if (holding) "#087D59".toColorInt() else accent
        canvas.drawCircle(x,y,size,circle)
        pen.color = if (!holding && Color.luminance(accent)>0.179f) Color.BLACK else Color.WHITE
        if (holding) {
            canvas.drawLine(x-.42f*size,y,x-.12f*size,y+.28f*size,pen)
            canvas.drawLine(x-.12f*size,y+.28f*size,x+.43f*size,y-.31f*size,pen)
        } else {
            val a = size*direction
            canvas.drawLine(x-.44f*a,y,x+.44f*a,y,pen)
            canvas.drawLine(x+.44f*a,y,x+.07f*a,y+.36f*size,pen)
            canvas.drawLine(x+.44f*a,y,x+.07f*a,y-.36f*size,pen)
            if (animate) postInvalidateDelayed(32)
        }
    }
}

class StepView(context: Context,attrs: AttributeSet): View(context,attrs) {
    private val standardLabels = listOf("정면","왼쪽","오른쪽")
    private var labels = standardLabels
    private val dp = resources.displayMetrics.density
    private val pen = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textAlign = Paint.Align.CENTER
        isFakeBoldText = true
    }
    var accent="#204FCC".toColorInt()
        set(value) { field=value; invalidate() }
    private var items: List<Int> = emptyList()
    private var displayed = IntArray(0)
    private var frameAt = 0L

    fun update(progress: List<Int>, names: List<String> = standardLabels) {
        if (progress == items && labels == names) return
        labels = names
        items = progress
        if (displayed.size != items.size) displayed = IntArray(items.size)
        if (items.size == 5) frameAt = SystemClock.uptimeMillis()
        visibility = if (items.isEmpty()) GONE else VISIBLE
        contentDescription = items.indices.joinToString(", ") { labels[it]+" "+items[it]+"%" }
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (items.isEmpty() || items.size != labels.size) return
        val cell = width/items.size.toFloat()
        val y = height-6f*dp
        pen.textSize = minOf(15*dp*resources.configuration.fontScale,cell/6.2f)
        val now = SystemClock.uptimeMillis()
        val smooth = items.size == 5 && ValueAnimator.areAnimatorsEnabled() && isShown
        val increment = ((now-frameAt) / 6).coerceIn(1L,100L).toInt()
        frameAt = now
        var updating = false
        items.forEachIndexed { i, target ->
            // Count towards observed progress only. A revoked step drops immediately.
            val value = if (smooth) minOf(target,displayed[i]+increment) else target
            displayed[i] = value
            if (value < target) updating = true
            val start = i*cell+5*dp
            val span = cell-10*dp
            pen.color = "#E9EEF6".toColorInt()
            canvas.drawRoundRect(start,y-5*dp,start+span,y,3*dp,3*dp,pen)
            pen.color = if (value == 100) "#047954".toColorInt() else if (value > 0) accent else "#596682".toColorInt()
            if (value > 0) canvas.drawRoundRect(start,y-5*dp,start+span*value/100,y,3*dp,3*dp,pen)
            val caption = labels[i]+"  "+value+"%"
            val compact = if (items.size == 5 && value > 0) "$value%" else labels[i]
            canvas.drawText(if (pen.measureText(caption) > span) compact else caption,cell*(i+0.5f),y-14*dp,pen)
        }
        if (updating) postInvalidateOnAnimation()
    }
}
