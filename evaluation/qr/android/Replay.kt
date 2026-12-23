package studio.efface.facepass

import android.app.Activity
import android.app.Instrumentation
import android.os.Bundle
import com.google.mlkit.vision.common.InputImage
import java.io.File
import java.nio.ByteBuffer
import java.util.zip.GZIPInputStream

/** Included only in the isolated replay build, never in the kiosk APK. */
class Replay : Instrumentation() {
    override fun onCreate(arguments: Bundle?) {
        super.onCreate(arguments)
        start()
    }

    override fun onStart() {
        val directory = File(targetContext.filesDir,"qr")
        val report = File(targetContext.filesDir,"report.tsv")
        val cases = File(directory,"cases.tsv").readLines()
        report.bufferedWriter().use { output ->
            MemberScanner().use { reader ->
                for ((width,height,retry) in listOf(Triple(640,480,false),Triple(640,480,true),
                    Triple(1280,720,true),Triple(1920,1080,true))) {
                    val mode = if (retry) width.toString() else "old"
                    val pixels = width*height
                    val yuv = ByteArray(pixels*3/2) { 128.toByte() }
                    for (line in cases) {
                        val (key,target) = line.split('\t')
                        GZIPInputStream(File(directory,"$key-$width.y.gz").inputStream()).use { input ->
                            var offset = 0
                            while (offset < pixels) {
                                val count = input.read(yuv,offset,pixels-offset)
                                require(count > 0)
                                offset += count
                            }
                            require(input.read() == -1)
                        }
                        val image = InputImage.fromByteArray(yuv,width,height,0,InputImage.IMAGE_FORMAT_NV21)
                        val began = System.nanoTime()
                        val code = reader.read(image, if (retry) ByteBuffer.wrap(yuv) else null, width)
                        val elapsed = (System.nanoTime()-began)/1000
                        val outcome = when (code) {
                            null -> "none"
                            target -> "read"
                            else -> "wrong"
                        }
                        output.appendLine("$key\t$mode\t$outcome\t$elapsed")
                    }
                    output.flush()
                }
            }
        }
        finish(Activity.RESULT_OK,Bundle().apply { putString("result","complete") })
    }
}
