package com.airang.app.hosted

import androidx.compose.runtime.*
import android.annotation.SuppressLint
import android.content.Context
import android.media.*
import android.os.Handler
import android.os.Looper
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext

internal object StoryWav {
    const val rate = 16_000
    const val minVoiceSeconds = 60
    const val voiceLengthHint = "목소리 등록은 ${minVoiceSeconds}초 이상 녹음해 주세요."

    // encode() writes a fixed 44-byte header followed by 16-bit mono PCM.
    fun isVoiceLongEnough(wavBytes: Long) = wavBytes >= 44L + rate * 2 * minVoiceSeconds

    internal fun encode(pcm: ByteArray): ByteArray = ByteBuffer.allocate(44 + pcm.size).order(ByteOrder.LITTLE_ENDIAN).apply {
        put("RIFF".toByteArray()); putInt(36 + pcm.size); put("WAVEfmt ".toByteArray()); putInt(16)
        putShort(1); putShort(1); putInt(rate); putInt(rate * 2); putShort(2); putShort(16)
        put("data".toByteArray()); putInt(pcm.size); put(pcm)
    }.array()

    @SuppressLint("MissingPermission") // The capture button checks RECORD_AUDIO before launching this coroutine.
    suspend fun capture(stopping: () -> Boolean): ByteArray = withContext(Dispatchers.IO) {
        val minimum = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        check(minimum > 0)
        val recorder = AudioRecord(MediaRecorder.AudioSource.MIC, rate, AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT, maxOf(minimum, 8192))
        try {
            recorder.startRecording()
            check(recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING)
            val bytes = ByteArrayOutputStream()
            val block = ByteArray(2048)
            val limit = rate * 2 * 120
            while (!stopping() && bytes.size() < limit) {
                currentCoroutineContext().ensureActive()
                val count = recorder.read(block, 0, minOf(block.size, limit - bytes.size()))
                check(count > 0)
                bytes.write(block, 0, count)
            }
            require(bytes.size() >= rate * 2)
            encode(bytes.toByteArray())
        } finally {
            try { if (recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING) recorder.stop() }
            finally { recorder.release() }
        }
    }
}

internal class StoryPlayer(private val context: Context) {
    private val manager = context.getSystemService(AudioManager::class.java)
    private val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(attributes).setOnAudioFocusChangeListener({ if (it < 0) stop() }, Handler(Looper.getMainLooper())).build()
    private var player: MediaPlayer? = null
    var playing by mutableStateOf(false)
        private set
    var active = false
    private var generation = 0
    fun token() = generation
    fun stop() {
        playing = false
        generation++
        player?.release()
        player = null
        manager.abandonAudioFocusRequest(focus)
    }
    fun play(bytes: ByteArray, token: Int, error: () -> Unit) = play(token, error) { p ->
        val file = File.createTempFile("story-", ".wav", context.cacheDir)
        try { file.writeBytes(bytes); file.inputStream().use { p.setDataSource(it.fd) } }
        finally { file.delete() }
    }
    fun play(url: String, token: Int, error: () -> Unit) = play(token, error) { p ->
        require(android.net.Uri.parse(url).scheme == "https")
        p.setDataSource(url) // Provider-signed URL. Never forward an AIRANG bearer token.
    }
    private fun play(token: Int, error: () -> Unit, source: (MediaPlayer) -> Unit) {
        if (!active || token != generation) return
        stop()
        if (manager.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) { error(); return }
        try {
            val p = MediaPlayer()
            player = p
            p.setAudioAttributes(attributes)
            source(p)
            p.setOnPreparedListener { if (player === it && active) { it.start(); playing = true } }
            p.setOnCompletionListener { if (player === it) stop() }
            p.setOnErrorListener { failed, _, _ ->
                if (player === failed) { stop(); error() }
                true
            }
            p.prepareAsync()
        } catch (_: Exception) { stop(); error() }
    }
}
