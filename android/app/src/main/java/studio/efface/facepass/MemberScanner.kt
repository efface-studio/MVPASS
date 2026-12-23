package studio.efface.facepass

import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import java.io.Closeable
import java.nio.ByteBuffer

/** Used only on the camera worker. Do not pick a visitor among multiple barcodes. */
internal class MemberScanner : Closeable {
    private val scanner = BarcodeScanning.getClient(BarcodeScannerOptions.Builder()
        .setBarcodeFormats(Barcode.FORMAT_QR_CODE).build())

    private val luma = QrLuma()

    private fun unique(codes: List<Barcode>) =
        codes.singleOrNull()?.rawValue?.takeIf(AttendanceOptions::isCode)

    fun read(frame: InputImage, plane: ByteBuffer? = null, stride: Int = 0, gentle: Boolean = false): String? {
        val found = Tasks.await(scanner.process(frame))
        if (found.isNotEmpty() || plane == null) return unique(found)
        return luma.retry(plane,stride,frame.width,frame.height,gentle) { bytes ->
            val retry = InputImage.fromByteArray(bytes,frame.width,frame.height,
                frame.rotationDegrees,InputImage.IMAGE_FORMAT_NV21)
            unique(Tasks.await(scanner.process(retry)))
        }
    }

    override fun close() = scanner.close()
}
