package com.airang.app.hosted

import android.content.Context
import android.util.AtomicFile
import androidx.compose.runtime.*
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.io.FileNotFoundException
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

internal data class StoryCapture(val id: String, val fromFile: Boolean, val bytes: ByteArray)

/** Completed audio that the user has not submitted yet. Upload retries have their own durable copy. */
internal class StoryCaptureStore(context: Context, private val user: String, family: String) {
    private val generation = synchronized(lock) { generations[user] ?: 0L }
    private val directory = File(userDirectory(context, user), fileKey(family))
    private val currentGeneration get() = (generations[user] ?: 0L) == generation
    private fun file(destination: String) = AtomicFile(File(directory, fileKey(destination)))

    private fun readCapture(file: AtomicFile): StoryCapture? {
        val input = try { file.openRead() } catch (_: FileNotFoundException) { return null }
        return DataInputStream(input.buffered()).use { StoryCapture(it.readUTF(), it.readBoolean(), it.readBytes()) }
    }

    suspend fun read(destination: String): StoryCapture? = withContext(Dispatchers.IO) {
        synchronized(lock) { if (currentGeneration) readCapture(file(destination)) else null }
    }

    suspend fun save(destination: String, bytes: ByteArray, fromFile: Boolean): StoryCapture = withContext(Dispatchers.IO) {
        val capture = StoryCapture(requestKey(), fromFile, bytes)
        synchronized(lock) {
            if (!currentGeneration) throw CancellationException("Signed out")
            check(directory.isDirectory || directory.mkdirs())
            val file = file(destination)
            if (destination == "voice" && !fromFile && !StoryWav.isVoiceLongEnough(bytes.size.toLong())) {
                val selected = readCapture(file)
                if (selected != null && StoryWav.durationSeconds(selected.bytes) >= StoryWav.minVoiceSeconds) {
                    throw StoryWav.InvalidVoiceFile("새 녹음이 너무 짧아요. ${StoryWav.voiceLengthHint}")
                }
            }
            val output = file.startWrite()
            try {
                val data = DataOutputStream(output)
                data.writeUTF(capture.id)
                data.writeBoolean(fromFile)
                data.write(bytes)
                file.finishWrite(output)
            } catch (e: Exception) {
                file.failWrite(output)
                throw e
            }
        }
        capture
    }

    fun discard(destination: String) {
        synchronized(lock) { if (currentGeneration) file(destination).delete() }
    }

    companion object {
        private val lock = Any()
        private val generations = mutableMapOf<String, Long>()
        private fun fileKey(value: String) = UUID.nameUUIDFromBytes(value.toByteArray(Charsets.UTF_8)).toString()
        private fun userDirectory(context: Context, user: String) =
            File(File(context.noBackupFilesDir, "story-captures"), fileKey(user))

        fun clearUser(context: Context, user: String) {
            synchronized(lock) {
                generations[user] = (generations[user] ?: 0L) + 1
                userDirectory(context, user).deleteRecursively()
            }
        }
    }
}

/**
 * Owned by the story flow, so a take keeps running while a rotation rebuilds its form.
 * A stopped take finishes writing even if its form has gone by then.
 */
internal class StoryRecorder(
    private val drafts: StoryCaptureStore,
    private val record: suspend (() -> Boolean, (Int) -> Unit) -> ByteArray = StoryWav::capture,
) {
    private val scope = CoroutineScope(Dispatchers.Main.immediate)
    private val stopping = AtomicBoolean(false)
    private var job: Job? = null
    var destination by mutableStateOf<String?>(null)
        private set
    private var failure by mutableStateOf<Pair<String, String>?>(null)
    var seconds by mutableIntStateOf(0)
        private set
    var revision by mutableIntStateOf(0)
        private set

    fun start(target: String) {
        if (destination != null) return
        destination = target
        clearError()
        seconds = 0
        stopping.set(false)
        job = scope.launch {
            try {
                val bytes = record(stopping::get) { seconds = it }
                stopping.set(true)
                drafts.save(target, bytes, fromFile = false)
                revision++
            } catch (e: CancellationException) { throw e }
            catch (e: StoryWav.InvalidVoiceFile) { failure = target to e.message.orEmpty() }
            catch (_: Exception) {
                failure = target to if (target == "voice") "마이크를 확인해 주세요. ${StoryWav.voiceLengthHint}"
                    else "마이크를 확인하고 1초 이상 다시 녹음해주세요."
            }
            finally { destination = null }
        }
    }

    fun stop() { stopping.set(true) }

    /** The form went away for good or the app left the foreground: the microphone stops and the take is not kept. */
    fun leave(target: String) {
        if (destination != target || stopping.get()) return
        job?.cancel()
        failure = target to droppedTake
    }

    fun errorFor(target: String) = failure?.takeIf { it.first == target }?.second

    fun clearError() { failure = null }

    companion object {
        const val droppedTake = "다른 화면으로 나가서 녹음이 멈췄어요. 이번 녹음은 저장되지 않았어요. 다시 녹음해 주세요."
    }
}
