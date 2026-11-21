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

    suspend fun read(destination: String): StoryCapture? = withContext(Dispatchers.IO) {
        synchronized(lock) {
            if (!currentGeneration) return@synchronized null
            val input = try { file(destination).openRead() } catch (_: FileNotFoundException) { return@synchronized null }
            DataInputStream(input.buffered()).use { StoryCapture(it.readUTF(), it.readBoolean(), it.readBytes()) }
        }
    }

    suspend fun save(destination: String, bytes: ByteArray, fromFile: Boolean): StoryCapture = withContext(Dispatchers.IO) {
        val capture = StoryCapture(requestKey(), fromFile, bytes)
        synchronized(lock) {
            if (!currentGeneration) throw CancellationException("Signed out")
            check(directory.isDirectory || directory.mkdirs())
            val file = file(destination)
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

/** A stopped take finishes writing even if rotation disposes its original form. */
internal class StoryRecorder(
    private val drafts: StoryCaptureStore,
    private val record: suspend (() -> Boolean) -> ByteArray = StoryWav::capture,
) {
    private val scope = CoroutineScope(Dispatchers.Main.immediate)
    private val stopping = AtomicBoolean(false)
    private var job: Job? = null
    var destination by mutableStateOf<String?>(null)
        private set
    var failedAt by mutableStateOf<String?>(null)
        private set
    var revision by mutableIntStateOf(0)
        private set

    fun start(target: String) {
        if (destination != null) return
        destination = target
        failedAt = null
        stopping.set(false)
        job = scope.launch {
            try {
                val bytes = record(stopping::get)
                stopping.set(true)
                drafts.save(target, bytes, fromFile = false)
                revision++
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { failedAt = target }
            finally { destination = null }
        }
    }

    fun stop() { stopping.set(true) }

    fun leave(target: String) {
        if (destination == target && !stopping.get()) job?.cancel()
    }

    fun clearError() { failedAt = null }
}
