package studio.efface.facepass

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import ai.onnxruntime.TensorInfo
import android.content.Context
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import kotlin.math.exp

internal fun verifiedModel(context: Context, asset: String, expected: String): ByteArray {
    val bytes = context.assets.open(asset).use { it.readBytes() }
    val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
    if (digest.joinToString("") { "%02x".format(it) } != expected) throw Retry("model")
    return bytes
}

private class TrialNetwork private constructor(
    private val session: OrtSession, private val tensor: OnnxTensor, private val input: String,
    private val buffer: java.nio.FloatBuffer, private val outputSize: Int
) : AutoCloseable {
    private val inputs = mapOf(input to tensor)
    private val empty = FloatArray(buffer.capacity())

    fun run(data: FloatArray): FloatArray {
        require(data.size == empty.size)
        try {
            buffer.rewind()
            buffer.put(data)
            buffer.rewind()
            session.run(inputs).use { result ->
                val output = result[0] as? OnnxTensor ?: throw Retry("model")
                val values = output.floatBuffer
                if (values.remaining() != outputSize) throw Retry("model")
                return FloatArray(outputSize).also { array ->
                    values.get(array)
                    if (array.any { !it.isFinite() }) throw Retry("model")
                }
            }
        } finally {
            buffer.rewind()
            buffer.put(empty)
            buffer.rewind()
        }
    }

    override fun close() {
        try { tensor.close() } finally { session.close() }
    }

    companion object {
        fun open(context: Context, file: String, digest: String, side: Long,
                 input: String, output: String, count: Int, threads: Int): TrialNetwork {
            val env = OrtEnvironment.getEnvironment()
            val session = OrtSession.SessionOptions().use { options ->
                options.setIntraOpNumThreads(threads)
                options.setInterOpNumThreads(1)
                options.setCPUArenaAllocator(false)
                env.createSession(verifiedModel(context, file, digest), options)
            }
            try {
                val batch = if (side == 80L) -1L else 1L
                val shape = longArrayOf(1, 3, side, side)
                val inShape = session.inputInfo[input]?.info as? TensorInfo ?: throw Retry("model")
                val outShape = session.outputInfo[output]?.info as? TensorInfo ?: throw Retry("model")
                check(session.inputNames.size == 1 && session.outputNames.size == 1 &&
                    inShape.shape.contentEquals(longArrayOf(batch, 3, side, side)) &&
                    outShape.shape.contentEquals(longArrayOf(batch, count.toLong())))
                val buffer = ByteBuffer.allocateDirect((side * side * 12).toInt())
                    .order(ByteOrder.nativeOrder()).asFloatBuffer()
                val tensor = OnnxTensor.createTensor(env, buffer, shape)
                return TrialNetwork(session, tensor, input, buffer, count)
            } catch (failure: Throwable) {
                session.close()
                throw failure
            }
        }
    }
}

internal class TrialModels(context: Context) : AutoCloseable {
    private val identity = TrialNetwork.open(context, "face_recognition_sface_2021dec_int8.onnx",
        BuildConfig.SFACE_SHA256, 112, "data", "fc1", DIM,
        when {
            !android.os.Process.is64Bit() && Runtime.getRuntime().availableProcessors() >= 6 -> 4
            Runtime.getRuntime().availableProcessors() >= 4 -> 2
            else -> 1
        })
    private val pad = try {
        TrialNetwork.open(context, "minifasnet_v2.onnx", BuildConfig.PAD_SHA256, 80, "input", "output", 3, 1)
    } catch (failure: Throwable) {
        identity.close()
        throw failure
    }

    // Original Open Model Zoo ONNX. Its output is already softmax-normalized.
    private val cropPad = try {
        TrialNetwork.open(context, "anti-spoof-mn3.onnx", BuildConfig.CROP_PAD_SHA256,
            128, "actual_input_1", "output1", 2, 2)
    } catch (failure: Throwable) {
        try { pad.close() } finally { identity.close() }
        throw failure
    }

    fun assessCrop(normalized: FloatArray): Float {
        val probabilities = cropPad.run(normalized)
        if (probabilities.any { it !in 0f..1f } || kotlin.math.abs(probabilities.sum() - 1f) > 0.001f)
            throw Retry("model")
        return probabilities[0]
    }

    fun embed(rgb: FloatArray): Vector {
        val features = identity.run(rgb)
        return try { Vector.from(features) } finally { features.fill(0f) }
    }

    fun assess(bgr: FloatArray): Float {
        val logits = pad.run(bgr)
        val high = logits.max()
        val sum = logits.sumOf { exp(it.toDouble() - high) }
        return (exp(logits[1].toDouble() - high) / sum).toFloat()
    }

    override fun close() {
        try { cropPad.close() } finally {
            try { pad.close() } finally { identity.close() }
        }
    }
}
