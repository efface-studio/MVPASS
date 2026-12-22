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

    fun show(screen: Screen) {
        val next = when (screen.message) { "left" -> -1; "right" -> 1; else -> 0 }
        if (direction != next) since = SystemClock.uptimeMillis()
        direction = next
        holding = screen.progress.any { it in 1..99 }
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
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
    private val labels = listOf("정면","왼쪽","오른쪽")
    private val dp = resources.displayMetrics.density
    private val pen = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textAlign = Paint.Align.CENTER
        isFakeBoldText = true
    }
    var accent="#204FCC".toColorInt()
        set(value) { field=value; invalidate() }
    private var items: List<Int> = emptyList()

    fun update(progress: List<Int>) {
        if (progress == items) return
        items = progress
        visibility = if (items.isEmpty()) GONE else VISIBLE
        contentDescription = items.indices.joinToString(", ") { labels[it]+" "+items[it]+"%" }
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (items.size != 3) return
        val cell = width/3f
        val y = height-6f*dp
        pen.textSize = minOf(15*dp*resources.configuration.fontScale,cell/6.2f)
        items.forEachIndexed { i, value ->
            val start = i*cell+5*dp
            val span = cell-10*dp
            pen.color = "#E9EEF6".toColorInt()
            canvas.drawRoundRect(start,y-5*dp,start+span,y,3*dp,3*dp,pen)
            pen.color = if (value == 100) "#047954".toColorInt() else if (value > 0) accent else "#596682".toColorInt()
            if (value > 0) canvas.drawRoundRect(start,y-5*dp,start+span*value/100,y,3*dp,3*dp,pen)
            canvas.drawText(labels[i]+"  "+value+"%",cell*(i+0.5f),y-14*dp,pen)
        }
    }
}
