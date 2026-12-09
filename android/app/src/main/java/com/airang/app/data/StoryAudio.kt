package com.airang.app.data

import android.content.*
import android.media.*
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.airang.app.domain.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID

class StoryFiles(context: Context, familyId: String) {
    val root = File(context.filesDir, "story_audio_${familyId.replace(Regex("[^a-zA-Z0-9_-]"), "_")}").apply { mkdirs() }
    fun file(name: String): File {
        require(name.matches(Regex("[a-zA-Z0-9_-]+\\.(wav|m4a)"))) { "유효하지 않은 음성 파일이에요." }
        return File(root, name)
    }
    fun exists(name: String) = runCatching { file(name).length() > 44 }.getOrDefault(false)
    fun newRecording() = "${UUID.randomUUID()}.m4a"
    suspend fun delete(names: Collection<String>) = withContext(Dispatchers.IO) {
        names.filter(String::isNotBlank).distinct().forEach { name ->
            val f = file(name); check(!f.exists() || f.delete()) { "파일 삭제에 실패했어요. 다시 시도해주세요." }
        }
    }
}

/** Bundled Korean demo narration; never imitates the assigned family member. No network or API key. */
class MockSentenceAudioProvider(private val context: Context, private val files: StoryFiles,
    private val repository: StoryRepository) : SentenceAudioProvider {
    override fun exists(file: String) = files.exists(file)
    override suspend fun prepare(book: StoryBook, sentence: StorySentence, choice: VoiceChoice, speed: Float, cacheKey: String): String {
        delay(180)
        if (choice.kind == VoiceKind.DIRECT) {
            val clip = repository.load().recordings[StoryRules.directKey(choice.ownerId, book.id, sentence.id)]
                ?: error("직접 읽을 문장이 아직 녹음되지 않았어요. 녹음하거나 기본 음성을 선택해주세요.")
            check(files.exists(clip.file)) { "직접 읽기 파일을 찾지 못했어요. 다시 녹음해주세요." }
            return clip.file
        }
        return withContext(Dispatchers.IO) {
            val name = "$cacheKey.wav"
            if (!files.exists(name)) {
                val destination = files.file(name)
                val temporary = File(files.root, "$cacheKey.tmp")
                try {
                    context.assets.open("story_audio/${sentence.id}.wav").use { input -> temporary.outputStream().use { input.copyTo(it) } }
                    check(temporary.renameTo(destination)) { "음원을 기기에 저장하지 못했어요." }
                } finally { temporary.delete() }
            }
            name
        }
    }
}
class MockFamilyVoiceProvider : FamilyVoiceProvider {
    override suspend fun prepare(requestId: String, sample: RecordedClip) {
        check(requestId.isNotBlank()); check(sample.issue(5_000) == null) { sample.issue(5_000)!! }; delay(1_200)
    }
    override suspend fun delete(requestId: String) { delay(150) }
}

data class RecordingMeter(val durationMs: Long = 0, val peak: Int = 0, val waveform: List<Int> = emptyList())
interface StoryAudioEngine {
    var onInterrupted: (() -> Unit)?
    fun startRecording()
    fun meter(): RecordingMeter
    fun stopRecording(): RecordedClip
    fun play(file: String, speed: Float, offsetMs: Int, onStarted: () -> Unit, onEnded: () -> Unit, onError: (String) -> Unit)
    fun pause(): Int
    fun stop()
    fun release()
}

/** Foreground-only audio; losing focus, headphones or activity visibility stops both capture and playback. */
class AndroidStoryAudio(private val context: Context, private val files: StoryFiles) : StoryAudioEngine {
    override var onInterrupted: (() -> Unit)? = null
    private val manager = context.getSystemService(AudioManager::class.java)
    private val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(attributes).setWillPauseWhenDucked(true).setOnAudioFocusChangeListener({ change ->
            if (change < 0) { onInterrupted?.invoke(); stop() }
        }, Handler(Looper.getMainLooper())).build()
    private var player: MediaPlayer? = null
    private var recorder: MediaRecorder? = null
    private var recordFile = ""
    private var since = 0L
    private var peak = 0
    private val wave = ArrayDeque<Int>()
    private var generation = 0
    private val noisy = object : BroadcastReceiver() { override fun onReceive(context: Context?, intent: Intent?) { onInterrupted?.invoke(); stop() } }
    init {
        if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(noisy, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), Context.RECEIVER_NOT_EXPORTED)
        else @Suppress("DEPRECATION") context.registerReceiver(noisy, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY))
    }
    private fun focus() { check(manager.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED) { "다른 앱이 소리를 사용하고 있어요. 잠시 후 다시 시도해주세요." } }
    override fun startRecording() {
        check(recorder == null); stop(); focus()
        recordFile = files.newRecording(); peak = 0; wave.clear()
        val r = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else @Suppress("DEPRECATION") MediaRecorder()
        try {
            r.setAudioSource(MediaRecorder.AudioSource.MIC); r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC); r.setAudioSamplingRate(44100); r.setAudioEncodingBitRate(96000)
            r.setOutputFile(files.file(recordFile).absolutePath)
            r.setOnErrorListener { _, _, _ -> onInterrupted?.invoke() }
            r.prepare(); r.start(); since = SystemClock.elapsedRealtime(); recorder = r
        } catch (e: Exception) { r.release(); files.file(recordFile).delete(); manager.abandonAudioFocusRequest(focus); throw e }
    }
    override fun meter(): RecordingMeter {
        val amplitude = recorder?.maxAmplitude ?: 0
        peak = maxOf(peak, amplitude); if (recorder != null) { wave.addLast(amplitude); if (wave.size > 12) wave.removeFirst() }
        return RecordingMeter(if (recorder != null) SystemClock.elapsedRealtime() - since else 0, peak, wave.toList())
    }
    override fun stopRecording(): RecordedClip {
        val r = recorder ?: error("진행 중인 녹음이 없어요.")
        val meter = meter(); recorder = null
        try { r.stop() } catch (e: RuntimeException) { files.file(recordFile).delete(); throw IllegalStateException("녹음이 너무 짧거나 중단되었어요. 다시 읽어주세요.", e) }
        finally { r.release(); manager.abandonAudioFocusRequest(focus) }
        check(files.exists(recordFile)) { "녹음 파일을 저장하지 못했어요." }
        return RecordedClip(recordFile, meter.durationMs, peak, wave.toList())
    }
    override fun play(file: String, speed: Float, offsetMs: Int, onStarted: () -> Unit, onEnded: () -> Unit, onError: (String) -> Unit) {
        stop(); val token = generation
        try {
            focus(); val p = MediaPlayer(); player = p
            p.setAudioAttributes(attributes); p.setDataSource(files.file(file).absolutePath)
            p.setOnErrorListener { _, _, _ -> if (generation == token) { stop(); onError("음성을 재생하지 못했어요. 파일을 다시 준비해주세요.") }; true }
            p.setOnPreparedListener {
                if (generation == token) {
                    try {
                        p.playbackParams = PlaybackParams().setSpeed(speed)
                        p.seekTo(offsetMs.coerceIn(0, (p.duration - 1).coerceAtLeast(0))); p.start(); onStarted()
                    } catch (e: Exception) { stop(); onError("음성을 시작하지 못했어요.") }
                }
            }
            p.setOnCompletionListener { if (generation == token) { stop(); onEnded() } }
            p.prepareAsync()
        } catch (e: Exception) { stop(); onError(e.message ?: "음성을 열지 못했어요.") }
    }
    override fun pause(): Int = runCatching { player?.currentPosition ?: 0 }.getOrDefault(0).also { stop() }
    override fun stop() { generation++; player?.release(); player = null; if (recorder == null) manager.abandonAudioFocusRequest(focus) }
    override fun release() {
        if (recorder != null) runCatching { stopRecording() }
        stop(); context.unregisterReceiver(noisy); onInterrupted = null
    }
}
