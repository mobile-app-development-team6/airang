package com.airang.app.hosted

import androidx.compose.runtime.*
import android.annotation.SuppressLint
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale
import android.content.Context
import android.net.Uri
import android.media.*
import android.os.Handler
import android.os.Looper
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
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
    const val notSpeechHint = "녹음에서 말소리를 찾지 못했어요. 기존 등록을 삭제한 뒤 조용한 곳에서 또렷하게 다시 녹음해 주세요."

    /** Failures caused by the recording itself. Sending the same sample again fails the same way. */
    private val sampleFailures = setOf("SAMPLE_TOO_SHORT", "SAMPLE_NOT_SPEECH")
    fun needsNewSample(errorCode: String?) = errorCode in sampleFailures
    fun voiceFailureHint(errorCode: String?) = when (errorCode) {
        "SAMPLE_TOO_SHORT" -> "기존 등록을 삭제한 뒤 다시 녹음해 주세요. $voiceLengthHint"
        "SAMPLE_NOT_SPEECH" -> notSpeechHint
        "QUOTA_EXCEEDED" -> "지금은 목소리를 만들 수 없어요. AI 사용 한도를 확인해 주세요."
        else -> "등록에 실패했어요. 상태를 확인하거나 다시 시도해 주세요."
    }

    // Capture uses 16 kHz and a fixed 44-byte header; imported files are validated separately.
    fun isVoiceLongEnough(wavBytes: Long) = wavBytes >= 44L + rate * 2 * minVoiceSeconds

    private const val maxBytes = 12 * 1024 * 1024
    internal class InvalidVoiceFile(message: String) : Exception(message)
    internal fun encode(pcm: ByteArray, sampleRate: Int = rate): ByteArray = ByteBuffer.allocate(44 + pcm.size).order(ByteOrder.LITTLE_ENDIAN).apply {
        put("RIFF".toByteArray()); putInt(36 + pcm.size); put("WAVEfmt ".toByteArray()); putInt(16)
        putShort(1); putShort(1); putInt(sampleRate); putInt(sampleRate * 2); putShort(2); putShort(16)
        put("data".toByteArray()); putInt(pcm.size); put(pcm)
    }.array()

    suspend fun importVoice(context: Context, uri: Uri): ByteArray = withContext(Dispatchers.IO) {
        val stream = context.contentResolver.openInputStream(uri)
            ?: throw InvalidVoiceFile("선택한 파일을 열 수 없어요. 다른 WAV 파일을 선택해주세요.")
        val bytes = ByteArrayOutputStream()
        stream.use { input ->
            val block = ByteArray(8192)
            while (true) {
                val count = input.read(block)
                if (count < 0) break
                if (bytes.size() + count > maxBytes)
                    throw InvalidVoiceFile("WAV 파일은 12MB 이하여야 해요.")
                bytes.write(block, 0, count)
            }
        }
        validateVoice(bytes.toByteArray())
    }

    internal fun validateVoice(bytes: ByteArray): ByteArray {
        fun invalid(): Nothing = throw InvalidVoiceFile("이 파일은 사용할 수 없어요. 모노·16비트로 저장한 WAV 파일을 골라주세요.")
        if (bytes.size < 44 || bytes.size > maxBytes || String(bytes, 0, 4, Charsets.US_ASCII) != "RIFF" ||
            String(bytes, 8, 4, Charsets.US_ASCII) != "WAVE") invalid()
        val wav = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        if ((wav.getInt(4).toLong() and 0xffffffffL) != bytes.size.toLong() - 8) invalid()
        var position = 12
        var format = -1
        var data = -1
        var dataLength = 0
        while (position + 8 <= bytes.size) {
            val name = String(bytes, position, 4, Charsets.US_ASCII)
            val length = wav.getInt(position + 4).toLong() and 0xffffffffL
            val end = position.toLong() + 8 + length
            if (end > bytes.size) invalid()
            when (name) {
                "fmt " -> { if (format != -1 || length < 16) invalid(); format = position + 8 }
                "data" -> { if (data != -1) invalid(); data = position + 8; dataLength = length.toInt() }
            }
            position = (end + length % 2).toInt()
        }
        if (position != bytes.size || format < 0 || data < 0 || wav.getShort(format).toInt() != 1 ||
            wav.getShort(format + 2).toInt() != 1 || wav.getShort(format + 12).toInt() != 2 ||
            wav.getShort(format + 14).toInt() != 16) invalid()
        val sampleRate = wav.getInt(format + 4)
        if (sampleRate !in setOf(16000, 22050, 24000, 44100, 48000) ||
            wav.getInt(format + 8) != sampleRate * 2 || dataLength % 2 != 0) invalid()
        if (dataLength < sampleRate * 2 * 60)
            throw InvalidVoiceFile("목소리 등록용 파일은 60초 이상이어야 해요.")
        if (dataLength > sampleRate * 2 * 120)
            throw InvalidVoiceFile("목소리 등록용 파일은 2분 이하여야 해요.")
        return encode(bytes.copyOfRange(data, data + dataLength), sampleRate)
    }

    fun captureProgress(seconds: Int, isVoice: Boolean): String {
        val minimum = if (isVoice) minVoiceSeconds else 1
        return if (seconds < minimum) "녹음 ${seconds}초 · " + (if (isVoice) "등록" else "공유") + "까지 ${minimum - seconds}초"
        else "녹음 ${seconds}초 · " + (if (isVoice) "등록할 수 있어요" else "공유할 수 있어요")
    }

    fun durationSeconds(wav: ByteArray): Int {
        // Both capture and import normalize to this PCM header, including the source sample rate.
        val byteRate = ByteBuffer.wrap(wav, 28, 4).order(ByteOrder.LITTLE_ENDIAN).int
        return (wav.size - 44) / byteRate
    }

    @SuppressLint("MissingPermission") // The capture button checks RECORD_AUDIO before launching this coroutine.
    suspend fun capture(stopping: () -> Boolean, onSeconds: (Int) -> Unit = {}): ByteArray = withContext(Dispatchers.IO) {
        val minimum = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        check(minimum > 0)
        val recorder = AudioRecord(MediaRecorder.AudioSource.MIC, rate, AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT, maxOf(minimum, 8192))
        try {
            recorder.startRecording()
            check(recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING)
            val bytes = ByteArrayOutputStream()
            val block = ByteArray(2048)
            var reported = 0
            val limit = rate * 2 * 120
            while (!stopping() && bytes.size() < limit) {
                currentCoroutineContext().ensureActive()
                val count = recorder.read(block, 0, minOf(block.size, limit - bytes.size()))
                check(count > 0)
                bytes.write(block, 0, count)
                val seconds = bytes.size() / (rate * 2)
                if (seconds != reported) {
                    reported = seconds
                    withContext(Dispatchers.Main.immediate) { onSeconds(seconds) }
                }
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
    var active by mutableStateOf(false)
    private var generation = 0
    private var speech: TextToSpeech? = null
    private val main = Handler(Looper.getMainLooper())
    var deviceVoiceReady by mutableStateOf(false)
        private set
    var deviceVoiceUnavailable by mutableStateOf(false)
        private set
    private var speechFinished: (() -> Unit)? = null
    private var speechFailed: (() -> Unit)? = null

    fun loadDeviceVoice() {
        if (speech != null) return
        speech = TextToSpeech(context) { status ->
            main.post {
                val engine = speech ?: return@post
                val korean = if (status == TextToSpeech.SUCCESS) engine.voices.orEmpty().firstOrNull {
                    it.locale.language == Locale.KOREAN.language && !it.isNetworkConnectionRequired &&
                        TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features.orEmpty()
                } else null
                deviceVoiceReady = korean != null && engine.setVoice(korean) == TextToSpeech.SUCCESS
                deviceVoiceUnavailable = !deviceVoiceReady
                if (!deviceVoiceReady) return@post
                engine.setAudioAttributes(attributes)
                engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) {}
                    override fun onDone(utteranceId: String?) = finish(utteranceId, true)
                    @Deprecated("Required by UtteranceProgressListener")
                    override fun onError(utteranceId: String?) = finish(utteranceId, false)
                    private fun finish(id: String?, success: Boolean) {
                        main.post {
                            if (active && id == generation.toString()) {
                                val callback = if (success) speechFinished else speechFailed
                                stop()
                                callback?.invoke()
                            }
                        }
                    }
                })
            }
        }
    }
    fun releaseDeviceVoice() {
        stop()
        speech?.shutdown()
        speech = null
        deviceVoiceReady = false
        deviceVoiceUnavailable = false
    }
    fun speak(text: String, speed: Float, error: () -> Unit, finished: () -> Unit) {
        val engine = speech ?: return
        val id = token().toString()
        if (!active || !deviceVoiceReady) return
        if (manager.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) { error(); return }
        speechFinished = finished
        speechFailed = error
        watchOutput()
        if (engine.setSpeechRate(speed) == TextToSpeech.SUCCESS &&
            engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, id) == TextToSpeech.SUCCESS) playing = true
        else { stop(); error() }
    }
    fun isCurrent(token: Int) = token == generation
    fun token(): Int { stop(); return generation }

    // Pulling out earphones must not carry a bedtime story on through the phone speaker.
    private val unplugged = object : android.content.BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: android.content.Intent?) { stop() }
    }
    private var watchingOutput = false
    private fun watchOutput() {
        if (watchingOutput) return
        val filter = android.content.IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
        if (android.os.Build.VERSION.SDK_INT >= 33) context.registerReceiver(unplugged, filter, Context.RECEIVER_NOT_EXPORTED)
        else @Suppress("UnspecifiedRegisterReceiverFlag") context.registerReceiver(unplugged, filter)
        watchingOutput = true
    }

    fun stop() {
        playing = false
        generation++
        speechFinished = null
        speechFailed = null
        speech?.stop()
        player?.release()
        player = null
        manager.abandonAudioFocusRequest(focus)
        if (watchingOutput) {
            watchingOutput = false
            try { context.unregisterReceiver(unplugged) } catch (_: IllegalArgumentException) { /* already removed */ }
        }
    }
    fun play(bytes: ByteArray, token: Int, error: () -> Unit, speed: Float = 1f, finished: () -> Unit = {}) = play(token, error, speed, finished) { p ->
        val file = File.createTempFile("story-", ".wav", context.cacheDir)
        try { file.writeBytes(bytes); file.inputStream().use { p.setDataSource(it.fd) } }
        finally { file.delete() }
    }
    fun play(url: String, token: Int, error: () -> Unit, networkFailure: () -> Unit, speed: Float, finished: () -> Unit) =
        play(token, error, speed, finished, networkFailure) { p ->
            require(Uri.parse(url).scheme == "https")
            p.setDataSource(url) // Provider-signed URL. Never forward an AIRANG bearer token.
        }
    private fun play(token: Int, error: () -> Unit, speed: Float, finished: () -> Unit, networkFailure: (() -> Unit)? = null, source: (MediaPlayer) -> Unit) {
        if (!active || token != generation) return
        stop()
        if (manager.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) { error(); return }
        try {
            watchOutput()
            val p = MediaPlayer()
            player = p
            p.setAudioAttributes(attributes)
            source(p)
            p.setOnPreparedListener {
                if (player === it && active) {
                    try {
                        it.playbackParams = it.playbackParams.setSpeed(speed)
                        it.start()
                        playing = true
                    } catch (_: RuntimeException) { stop(); error() }
                }
            }
            p.setOnCompletionListener { if (player === it && active) { stop(); finished() } }
            p.setOnErrorListener { failed, _, extra ->
                if (player === failed) {
                    stop()
                    if (extra == MediaPlayer.MEDIA_ERROR_IO || extra == MediaPlayer.MEDIA_ERROR_TIMED_OUT)
                        (networkFailure ?: error)()
                    else error()
                }
                true
            }
            p.prepareAsync()
        } catch (_: IOException) { stop(); (networkFailure ?: error)() }
        catch (_: Exception) { stop(); error() }
    }
}
