package studio.efface.facepass

import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import java.io.Closeable

/** Used only on the camera worker. Do not pick a visitor among multiple barcodes. */
internal class MemberScanner : Closeable {
    private val scanner = BarcodeScanning.getClient(BarcodeScannerOptions.Builder()
        .setBarcodeFormats(Barcode.FORMAT_QR_CODE).build())

    fun read(frame: InputImage): String? =
        Tasks.await(scanner.process(frame)).singleOrNull()?.rawValue?.takeIf(AttendanceOptions::isCode)

    override fun close() = scanner.close()
}
