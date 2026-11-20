package com.airang.app.hosted

import android.content.Context
import android.os.SystemClock
import androidx.compose.runtime.*
import androidx.core.content.edit
import org.json.JSONObject
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal enum class StoryPage { SHELF, BOOK, READING, COMPLETE, VOICES }
internal class HostedStoryFlow(context: Context, val family: FamilyDetails, val user: String,
    val server: StoryServer, val request: (suspend () -> Unit) -> Unit, val close: () -> Unit) {
    private val prefs = context.getSharedPreferences("server-story/$user/${family.family.id}".replace('/', '_'), Context.MODE_PRIVATE)
    val voiceSetting = DeviceVoiceSetting(context, user)
    private val sampleFile = File(context.noBackupFilesDir, "story-upload-$user-${family.family.id}.wav")
    var page by mutableStateOf(StoryPage.SHELF)
    var books by mutableStateOf<List<BookRow>?>(null)
    var next by mutableStateOf<String?>(null)
    var book by mutableStateOf<Book?>(null)
    var casting by mutableStateOf(Cast(0, emptyMap()))
    var choices by mutableStateOf(emptyMap<String, String>())
    var voices by mutableStateOf<List<Voice>?>(null)
    var clips by mutableStateOf(emptyList<Clip>())
    var previousJob by mutableStateOf<String?>(null)
    var sound by mutableStateOf<SoundJob?>(null)
    var statusNotice by mutableStateOf<String?>(null)
        private set
    var child by mutableStateOf(family.children.firstOrNull()?.id)
    var reading by mutableStateOf<Reading?>(null)
    var reaction by mutableStateOf("")
    var memo by mutableStateOf("")
    var target by mutableStateOf(prefs.getString("uploadTarget", null))
        private set
    private var started: Long? = null
    private var extraMs = 0L
    private suspend fun key(slot: String): String = withContext(Dispatchers.IO) {
        prefs.getString(slot, null) ?: requestKey().also { check(prefs.edit().putString(slot, it).commit()) }
    }
    private fun forget(slot: String) = prefs.edit { remove(slot) }
    fun shelf(more: Boolean = false) = request {
        val result = server.shelf(if (more) next ?: return@request else null)
        books = if (more) (books.orEmpty() + result.first).distinctBy { it.id } else result.first
        next = result.second
    }
    private var favoriteDetail = false
    fun open(id: String, fromFavorite: Boolean = false) = request {
        favoriteDetail = fromFavorite
        val detail = server.book(id)
        val assignments = server.casting(id)
        val recordings = if (detail.lines.isEmpty()) emptyList() else server.clips(id)
        book = detail
        clips = recordings
        casting = assignments
        choices = assignments.members
        statusNotice = null
        previousJob = prefs.getString("job/$id", null)
        sound = null
        page = StoryPage.BOOK
    }
    fun reloadCast() = request { casting = server.casting(book!!.row.id); choices = casting.members }
    fun saveCast() = request {
        casting = server.saveCast(book!!.row.id, casting.version, choices)
        choices = casting.members
        statusNotice = null
        sound = null
        previousJob = null
        forget("job/${book!!.row.id}")
    }
    fun showVoices() { statusNotice = null; page = StoryPage.VOICES; refreshVoices() }
    fun refreshVoices() = request { voices = server.voices(); statusNotice = null }
    fun voiceAction(v: Voice, action: String) = request {
        when (action) {
            "retry" -> {
                if (v.errorCode == "SAMPLE_TOO_SHORT") throw ApiError(400, "SAMPLE_TOO_SHORT")
                server.retryVoice(v.id)
            }
            "delete" -> server.deleteVoice(v.id)
            else -> server.voiceStatus(v.id)
        }
        voices = server.voices()
        statusNotice = null
    }
    private val sessionSlot get() = "reading/${book!!.row.id}/$child"
    fun restart() { foreground(false); forget(sessionSlot); start() }
    fun start() = request {
        val r = server.start(book!!.row.id, checkNotNull(child), key(sessionSlot))
        reading = r
        extraMs = 0
        started = null
        reaction = ""
        memo = ""
        page = if (r.completed) StoryPage.COMPLETE else StoryPage.READING
        if (r.completed) forget(sessionSlot)
    }
    fun foreground(active: Boolean) {
        if (active && started == null && page == StoryPage.READING) started = SystemClock.elapsedRealtime()
        if (!active) {
            started?.let { extraMs += SystemClock.elapsedRealtime() - it }
            started = null
        }
    }
    private suspend fun advance(position: Int): Reading {
        var r = checkNotNull(reading)
        val slot = "progress/${r.id}"
        // Re-read on conflict or after a lost response; the server owns both version and elapsed baseline.
        suspend fun sendPending(row: JSONObject): Reading {
            val original = r.copy(version = row.getInt("version"))
            val result = server.progress(original, row.getInt("position"), row.getInt("seconds"), row.getString("key"))
            reading = result
            forget(slot)
            extraMs = 0
            if (started != null) started = SystemClock.elapsedRealtime()
            return result
        }
        return try {
            val pending = prefs.getString(slot, null)?.let(::JSONObject)
            if (pending != null) {
                r = sendPending(pending)
                if (r.position == position) return r
            }
            val additional = extraMs + (started?.let { SystemClock.elapsedRealtime() - it } ?: 0)
            val seconds = (r.seconds + additional / 1000).coerceAtMost(86400).toInt()
            val command = json("key" to requestKey(), "version" to r.version, "position" to position, "seconds" to seconds)
            prefs.edit { putString(slot, command.toString()) }
            sendPending(command).also { extraMs = additional % 1000 }
        } catch (e: ApiError) {
            if (e.code == "VERSION_CONFLICT" || e.code == "SESSION_COMPLETED") {
                forget(slot)
                val current = server.session(r.id)
                reading = current
                extraMs = 0
                if (started != null) started = SystemClock.elapsedRealtime()
                if (current.completed) { page = StoryPage.COMPLETE; forget(sessionSlot) }
            }
            throw e
        }
    }
    fun position(p: Int) = request { advance(p) }
    fun complete() = request {
        val current = server.session(reading!!.id)
        if (!current.completed) {
            val progress = advance(current.position)
            if (progress.seconds == 0) throw ApiError(400, "READ_TOO_SHORT")
            reading = server.complete(current.id, reaction, memo)
        } else reading = current
        foreground(false)
        forget(sessionSlot)
        page = StoryPage.COMPLETE
    }
    fun prepare(retry: Boolean = false) = request {
        if (!voiceSetting.enabled) return@request
        val id = book!!.row.id
        val slot = if (retry) "retry/${sound!!.id}" else "generate/$id"
        sound = if (retry) server.retryJob(sound!!.id, key(slot)) else server.generate(id, key(slot))
        statusNotice = null
        previousJob = sound!!.id
        prefs.edit { putString("job/$id", sound!!.id); remove(slot) }
    }
    private suspend fun readJob() {
        val id = previousJob ?: return
        val bookId = book?.row?.id ?: return
        try {
            val result = server.status(id)
            if (previousJob == id && book?.row?.id == bookId) {
                sound = result
                statusNotice = null
            }
        } catch (e: ApiError) {
            if (e.status != 404) throw e
            if (previousJob == id && book?.row?.id == bookId) {
                previousJob = null
                sound = null
                forget("job/$bookId")
                statusNotice = "이전 음성 작업을 찾을 수 없어요. 가족 목소리 동화를 다시 준비해 주세요."
            }
        }
    }
    fun refreshJob() = request { readJob() }

    private fun Voice.isPending() = state in setOf("registering", "pending", "deletion_pending")
    val needsStatus: Boolean get() = when (page) {
        StoryPage.BOOK, StoryPage.READING -> previousJob != null && sound?.needsRefresh != false
        StoryPage.VOICES -> voices.orEmpty().any { it.isPending() }
        else -> false
    }

    private suspend fun readPendingVoices() {
        var failure: Exception? = null
        for (voice in voices.orEmpty().filter { it.isPending() }) {
            val fresh = try {
                server.voiceStatus(voice.id)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (e is ApiError && e.status == 401) throw e
                if (e !is ApiError || e.status != 404) { failure = e; continue }
                null
            }
            voices = voices?.mapNotNull { current ->
                if (current != voice) current else fresh?.takeUnless { it.state == "deleted" }
            }
        }
        failure?.let { throw it }
        statusNotice = null
    }

    suspend fun watchStatus() {
        var interval = 3000L
        while (needsStatus) {
            try {
                if (page == StoryPage.VOICES) readPendingVoices() else readJob()
                interval = 3000L
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (e is ApiError && e.status == 401) {
                    request { throw e }
                    return
                }
                statusNotice = "상태를 확인하지 못했어요. 잠시 후 자동으로 다시 확인해요."
                interval = (interval * 2).coerceAtMost(30000L)
            }
            if (needsStatus) delay(interval)
        }
    }

    fun recordingTarget(sentence: String) = "${book!!.row.id}/$sentence"
    suspend fun pendingVoiceIsLongEnough() = withContext(Dispatchers.IO) {
        StoryWav.isVoiceLongEnough(sampleFile.length())
    }

    fun publish(destination: String, bytes: ByteArray?, success: () -> Unit) = request {
        check(target == null || target == destination)
        if (destination == "voice") {
            val longEnough = if (target == null) StoryWav.isVoiceLongEnough(checkNotNull(bytes).size.toLong())
                else pendingVoiceIsLongEnough()
            if (!longEnough) throw ApiError(400, "SAMPLE_TOO_SHORT")
        }
        if (target == null) {
            withContext(Dispatchers.IO) { sampleFile.writeBytes(checkNotNull(bytes)) }
            prefs.edit { putString("uploadTarget", destination) }
            target = destination
        }
        val media = obtainMedia(destination)
        if (destination == "voice") server.register(media, key("linkKey"))
        else server.share(destination.substringBefore('/'), destination.substringAfter('/'), media, key("linkKey"))
        clearUpload()
        success()
        if (destination == "voice") voices = server.voices() else clips = server.clips(book!!.row.id)
    }
    private suspend fun obtainMedia(destination: String): String {
        prefs.getString("media", null)?.let { return it }
        val wav = withContext(Dispatchers.IO) { sampleFile.readBytes() }
        val media = server.upload(key("uploadKey"), if (destination == "voice") "voice" else "recording", wav)
        prefs.edit { putString("media", media) }
        return media
    }
    private fun clearUpload() {
        prefs.edit { remove("media"); remove("uploadKey"); remove("linkKey"); remove("uploadTarget") }
        sampleFile.delete()
        target = null
    }
    val knownUpload: Boolean get() = prefs.contains("media")
    fun cancelUpload() = request {
        prefs.getString("media", null)?.let { server.removeMedia(it) }
        clearUpload()
        if (page == StoryPage.VOICES) voices = server.voices()
        if (page == StoryPage.READING) clips = server.clips(book!!.row.id)
    }
    fun removeClip(clip: Clip) = request { server.removeClip(clip); clips = server.clips(book!!.row.id) }
    fun back() {
        when (page) {
            StoryPage.READING -> request {
                try { advance(checkNotNull(reading).position) }
                finally { foreground(false); page = StoryPage.BOOK }
            }
            StoryPage.COMPLETE -> page = StoryPage.BOOK
            StoryPage.BOOK -> { statusNotice = null; if (favoriteDetail) close() else page = StoryPage.SHELF }
            else -> close()
        }
    }
}
