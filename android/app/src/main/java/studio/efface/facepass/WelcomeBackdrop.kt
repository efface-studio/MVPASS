package studio.efface.facepass

import android.content.Context
import android.graphics.*
import android.graphics.drawable.Drawable

/** The lobby stays behind the entire screen, including the status and accessibility controls. */
internal class WelcomeBackdrop(context: Context) : Drawable() {
    // Decode at reduced resolution for a soft background without a per-frame blur on older tablets.
    private val photo = context.assets.open("lobby.jpg").use {
        BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = 2 })
    }
    var light=false
        set(value) { field=value; invalidateSelf() }
    private val filtered = Paint(Paint.FILTER_BITMAP_FLAG)
    private val wash = Paint()
    private val transform = Matrix()

    override fun onBoundsChange(bounds: Rect) {
        if (bounds.isEmpty) return
        val height = bounds.height().toFloat()
        val width = bounds.width().toFloat()
        photo?.let {
            val scale = maxOf(width / it.width, height / it.height)
            transform.setScale(scale, scale)
            transform.postTranslate(bounds.left+(width-it.width*scale)/2, bounds.top+(height-it.height*scale)/2)
        }
        wash.shader = LinearGradient(0f,0f,0f,height,
            intArrayOf(0xCCFFFFFF.toInt(),0xA8FFFFFF.toInt(),0x08FFFFFF,0x17FFFFFF,0xD4FFFFFF.toInt(),0xFAFFFFFF.toInt()),
            floatArrayOf(0f,.34f,.56f,.70f,.90f,1f),Shader.TileMode.CLAMP)
    }

    override fun draw(canvas: Canvas) {
        photo?.let { canvas.drawBitmap(it,transform,filtered) }
        canvas.drawRect(bounds,wash)
        if (light) canvas.drawColor(0xA8FFFFFF.toInt())
    }

    override fun setAlpha(alpha: Int) { filtered.alpha=alpha; wash.alpha=alpha; invalidateSelf() }
    override fun setColorFilter(colorFilter: ColorFilter?) { filtered.colorFilter=colorFilter; invalidateSelf() }
    @Deprecated("Required by Drawable")
    override fun getOpacity() = PixelFormat.TRANSLUCENT
}
