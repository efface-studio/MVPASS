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
    private var hd = false

    override fun onCreate(arguments: Bundle?) {
        super.onCreate(arguments)
        hd = arguments?.getString("hd") == "true"
        start()
    }

    override fun onStart() {
        val directory = File(targetContext.filesDir,"qr")
        val report = File(targetContext.filesDir,"report.tsv")
        val cases = File(directory,"cases.tsv").readLines()
        val motion = cases.first().count { it == '\t' } == 2
        require(!hd || motion)
        val modes = if (motion) listOf(if (hd) Triple(1280,720,true) else Triple(1920,1080,true))
            else listOf(Triple(640,480,false),Triple(640,480,true),Triple(1280,720,true),Triple(1920,1080,true))
        report.bufferedWriter().use { output ->
            MemberScanner().use { reader ->
                for ((width,height,retry) in modes) {
                    val pixels = width*height
                    val yuv = ByteArray(pixels*3/2) { 128.toByte() }
                    var confirmation = QrConfirmation()
                    for (line in cases) {
                        val fields = line.split('\t')
                        val (key,target) = fields
                        val mode = if (motion) fields[2] else if (retry) width.toString() else "old"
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
                        if (motion && key.endsWith("-0")) confirmation = QrConfirmation()
                        val usePlane = retry && (mode != "raw" || confirmation.retryNext)
                        val began = System.nanoTime()
                        val code = reader.read(
                            image, if (usePlane) ByteBuffer.wrap(yuv) else null, width, confirmation.gentleRetry
                        )
                        val elapsed = (System.nanoTime()-began)/1000
                        val outcome = when (code) {
                            null -> "none"
                            target -> "read"
                            else -> "wrong"
                        }
                        val variant = if (hd) "1280-$mode" else mode
                        output.append("$key\t$variant\t$outcome\t$elapsed")
                        if (motion) {
                            val number = key.substringAfterLast('-').toLong()
                            val decision = confirmation.confirm(code,1,number*400/3,mode == "retry")
                            output.append(when (decision) {
                                null -> "\tnone"
                                target -> "\tread"
                                else -> "\twrong"
                            })
                        }
                        output.appendLine()
                    }
                    output.flush()
                }
            }
        }
        finish(Activity.RESULT_OK,Bundle().apply { putString("result","complete") })
    }
}
