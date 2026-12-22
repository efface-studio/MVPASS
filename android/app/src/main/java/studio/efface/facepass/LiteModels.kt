package studio.efface.facepass

import org.tensorflow.lite.DataType
import org.tensorflow.lite.Interpreter
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest

fun ByteArray.sha256(): String = MessageDigest.getInstance("SHA-256").digest(this)
    .joinToString("") { "%02x".format(it) }

private class TensorModel(
    weights: ByteArray, hash: String, private val shape: IntArray, private val outputs: Int
) : AutoCloseable {
    private val runtime: Interpreter
    private val input = ByteBuffer.allocateDirect(shape.reduce(Int::times) * 4).order(ByteOrder.nativeOrder())
    private val output = ByteBuffer.allocateDirect(outputs * 4).order(ByteOrder.nativeOrder())

    init {
        require(weights.sha256() == hash)
        val model = ByteBuffer.allocateDirect(weights.size).order(ByteOrder.nativeOrder())
        model.put(weights).rewind()
        runtime = Interpreter(model, Interpreter.Options().setNumThreads(2))
        try {
            runtime.allocateTensors()
            require(runtime.inputTensorCount == 1 && runtime.outputTensorCount == 1)
            val x = runtime.getInputTensor(0)
            val y = runtime.getOutputTensor(0)
            require(x.dataType() == DataType.FLOAT32 && x.shape().contentEquals(shape))
            require(y.dataType() == DataType.FLOAT32 && y.shape().contentEquals(intArrayOf(1,outputs)))
        } catch (e: Exception) { runtime.close(); throw e }
    }

    fun run(frames: List<FloatArray>): FloatArray {
        val floats = input.asFloatBuffer()
        try {
            for (rgb in frames) { require(rgb.size == PIXELS); floats.put(rgb) }
            require(!floats.hasRemaining())
            input.rewind()
            output.rewind()
            runtime.run(input,output)
            output.rewind()
            return FloatArray(outputs).also { output.asFloatBuffer().get(it) }
        } finally {
            floats.clear()
            while (floats.hasRemaining()) floats.put(0f)
            input.clear()
            output.clear()
        }
    }

    override fun close() = runtime.close()
}

class LiteModels(profile: Profile, embedding: ByteArray, pad: ByteArray) : Models {
    private val temporal = TensorModel(pad,profile.padHash,intArrayOf(1,profile.frames,SIDE,SIDE,3),1)
    private val encoder = try {
        TensorModel(embedding,profile.embeddingHash,intArrayOf(1,SIDE,SIDE,3),DIM)
    } catch (e: Exception) { temporal.close(); throw e }

    override fun live(frames: List<FloatArray>) = temporal.run(frames).single().toDouble()
    override fun extract(rgb: FloatArray) = Vector.from(encoder.run(listOf(rgb)))
    override fun close() { temporal.close(); encoder.close() }
}
