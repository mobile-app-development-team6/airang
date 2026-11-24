package com.airang.app.hosted

import android.content.Context
import android.os.SystemClock
import androidx.compose.runtime.*
import androidx.core.content.edit
import com.airang.app.domain.StoryScreen
import org.json.JSONObject
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

internal enum class StoryPage(val screen: StoryScreen) {
    SHELF(StoryScreen.SHELF), BOOK(StoryScreen.DETAIL), CAST(StoryScreen.CAST), CHOICE(StoryScreen.CHOICE),
    PREPARE(StoryScreen.PREPARE), READING(StoryScreen.PLAYER), SETTINGS(StoryScreen.SETTINGS),
    RECORD(StoryScreen.LINE_RECORD), COMPLETE(StoryScreen.COMPLETE), VOICES(StoryScreen.VOICE)
}
private val detachedWork = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

/** [request] runs one visible action and holds the screen until it ends. */
internal class HostedStoryFlow(context: Context, val family: FamilyDetails, val user: String,
    val server: StoryServer, val request: (suspend () -> Unit) -> Unit, val close: () -> Unit) {
    /**
     * Runs work the reader must never wait for, such as saving the reading position.
     * Its failures stay silent and are retried. The owner may bind it to its own lifetime.
     */
    var background: (suspend () -> Unit) -> Unit = { work -> detachedWork.launch { work() } }
    private val prefs = context.getSharedPreferences("server-story/$user/${family.family.id}".replace('/', '_'), Context.MODE_PRIVATE)
    val voiceSetting = DeviceVoiceSetting(context, user)
    val captures = StoryCaptureStore(context, user, family.family.id)
    /** The microphone. A test replaces it with a take of its own. */
    var capture: suspend (() -> Boolean, (Int) -> Unit) -> ByteArray = StoryWav::capture
    val recorder = StoryRecorder(captures) { stopping, seconds -> capture(stopping, seconds) }
    private val sampleFile = File(context.noBackupFilesDir, "story-upload-$user-${family.family.id}.wav")
    var page by mutableStateOf(StoryPage.SHELF)
    var books by mutableStateOf<List<BookRow>?>(null)
    var next by mutableStateOf<String?>(null)
    var book by mutableStateOf<Book?>(null)
    var casting by mutableStateOf(Cast(0, emptyMap()))
    var choices by mutableStateOf(emptyMap<String, String>())
    var role by mutableStateOf<Role?>(null)
        private set
    var candidate by mutableStateOf<String?>(null)
    private var voiceReturn = StoryPage.SHELF
    var speed by mutableFloatStateOf(prefs.getFloat("speed", 1f))
        private set
    var autoPage by mutableStateOf(prefs.getBoolean("autoPage", true))
        private set
    var highlight by mutableStateOf(prefs.getBoolean("highlight", true))
        private set
    fun setReadingOptions(rate: Float = speed, auto: Boolean = autoPage, emphasis: Boolean = highlight) {
        require(rate in listOf(.8f, 1f, 1.2f))
        prefs.edit { putFloat("speed", rate); putBoolean("autoPage", auto); putBoolean("highlight", emphasis) }
        speed = rate
        autoPage = auto
        highlight = emphasis
    }
    var voices by mutableStateOf<List<Voice>?>(null)
    var clips by mutableStateOf(emptyList<Clip>())
    var previousJob by mutableStateOf<String?>(null)
    var sound by mutableStateOf<SoundJob?>(null)
    var statusNotice by mutableStateOf<String?>(null)
        private set
    var child by mutableStateOf(family.children.firstOrNull()?.id)
    var reading by mutableStateOf<Reading?>(null)
    var reaction by mutableStateOf("")
        private set
    var memo by mutableStateOf("")
        private set

    fun editReflection(newReaction: String = reaction, newMemo: String = memo) {
        val session = reading ?: return
        reaction = newReaction
        memo = newMemo.take(200)
        val slot = "reflection/${session.id}"
        prefs.edit {
            if (reaction.isEmpty() && memo.isEmpty()) remove(slot)
            else putString(slot, json("reaction" to reaction, "memo" to memo).toString())
        }
    }

    var target by mutableStateOf(prefs.getString("uploadTarget", null))
        private set
    private var started: Long? = null
    private var extraMs = 0L
    private suspend fun key(slot: String): String = withContext(Dispatchers.IO) {
        prefs.getString(slot, null) ?: requestKey().also { check(prefs.edit().putString(slot, it).commit()) }
    }
    private fun forget(slot: String) = prefs.edit { remove(slot) }
    var shelfPage by mutableStateOf(0)
        private set
    private val pageCursors = mutableListOf<String?>(null)
    fun shelf(more: Boolean = false) = request {
        val cursor = if (more) next ?: return@request else null
        val result = server.shelf(cursor)
        if (more) pageCursors.add(cursor) else {
            pageCursors.clear()
            pageCursors.add(null)
        }
        shelfPage = pageCursors.lastIndex
        books = result.first
        next = result.second
    }
    fun previousShelf() = request {
        if (shelfPage == 0) return@request
        val result = server.shelf(pageCursors[shelfPage - 1])
        pageCursors.removeAt(shelfPage)
        shelfPage = pageCursors.lastIndex
        books = result.first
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
    fun openCast() = request {
        val id = checkNotNull(book).row.id
        val current = server.casting(id)
        voices = server.voices()
        loadCasting(current)
        page = StoryPage.CAST
    }
    private fun loadCasting(current: Cast) {
        if (current != casting) clearJob()
        casting = current
        choices = current.members.filterValues { id -> family.members.any { it.id == id } }
    }
    fun reloadCast() = request {
        val current = server.casting(checkNotNull(book).row.id)
        voices = server.voices()
        loadCasting(current)
    }
    fun chooseRole(selected: Role) {
        role = selected
        candidate = choices[selected.id]
        page = StoryPage.CHOICE
    }
    fun confirmChoice() {
        val selected = candidate ?: return
        val roleId = role?.id ?: return
        if (family.members.none { it.id == selected }) return
        choices = choices + (roleId to selected)
        page = StoryPage.CAST
    }
    val allCast get() = book?.roles?.let { roles -> roles.isNotEmpty() && roles.all { it.id in choices } } == true
    fun readyVoice(member: String?) = voices.orEmpty().firstOrNull { it.owner == member && it.state == "ready" }
    val canGenerate get() = voiceSetting.enabled && allCast && book?.lines?.isNotEmpty() == true &&
        book!!.lines.all { readyVoice(choices[it.role]) != null }
    val firstPlayable get() = book?.lines?.firstOrNull { it.id in sound?.links.orEmpty() }
    var listenOnEntry by mutableStateOf<String?>(null)
        private set

    fun clearEntryPlayback() { listenOnEntry = null }
    fun prepareCast() = request {
        if (!allCast) return@request
        val id = checkNotNull(book).row.id
        if (choices != casting.members) {
            casting = server.saveCast(id, casting.version, choices)
            clearJob()
        }
        page = StoryPage.PREPARE
        if (canGenerate && (previousJob == null || sound?.state == "invalidated")) submitJob(false)
    }
    private fun clearJob() {
        statusNotice = null
        sound = null
        previousJob = null
        prefs.edit { remove("job/${book!!.row.id}"); remove("generate/${book!!.row.id}") }
    }
    fun showVoices() {
        voiceReturn = page
        statusNotice = null
        page = StoryPage.VOICES
        request { loadVoiceList() }
    }

    private suspend fun loadVoiceList() {
        try {
            voices = server.voices()
        } catch (e: ApiError) {
            if (e.status == 403 || e.status == 404) voices = null
            throw e
        }
        statusNotice = null
    }

    fun refreshVoices() = request {
        loadVoiceList()
        // A ready voice can also disappear at the provider. Recheck it when the family explicitly refreshes.
        readVoiceStatuses(voices.orEmpty().filter { it.state != "failed" })
    }
    fun voiceAction(v: Voice, action: String) = request {
        var cleaningUp = false
        when (action) {
            "retry" -> {
                // The same recording fails the same way. Ask for a new one instead of spending a retry.
                if (StoryWav.needsNewSample(v.errorCode)) throw ApiError(400, checkNotNull(v.errorCode))
                server.retryVoice(v.id)
            }
            "delete" -> {
                val answer = try { server.deleteVoice(v.id) } catch (e: ApiError) {
                    // An older server reports unfinished provider cleanup as a failure although the voice is withdrawn.
                    if (e.code == "VOICE_DELETE_FAILED") runCatching { voices = server.voices() }
                    throw e
                }
                // The server answers with the state it reached. Cleanup still running is not a failure.
                val state = runCatching { JSONObject(answer).optString("state") }.getOrDefault("")
                cleaningUp = state == "deletion_pending" || state == "deletion_failed"
            }
            else -> server.voiceStatus(v.id)
        }
        voices = server.voices()
        statusNotice = if (cleaningUp) "삭제를 요청했어요. 정리가 끝나면 목록에서 사라져요." else null
    }
    private val sessionSlot get() = "reading/${book!!.row.id}/$child"
    fun restart() {
        foreground(false)
        reading?.let { prefs.edit { remove("reflection/${it.id}"); remove("position/${it.id}"); remove("progress/${it.id}") } }
        forget(sessionSlot)
        start()
    }
    fun start() = startReading(prepared = false)
    fun startPrepared() = startReading(prepared = true)

    // [reading] is what the screen shows: the sentence the reader is on right now.
    // [saved] is the last row the server returned; it owns the version and the elapsed baseline.
    private var saved: Reading? = null
    private val progressGate = Mutex()
    private var saving = false
    private var saveAgain = false

    private fun startReading(prepared: Boolean) = request {
        val target = if (prepared) firstPlayable ?: return@request else null
        clearEntryPlayback()
        val r = server.start(book!!.row.id, checkNotNull(child), key(sessionSlot))
        saved = r
        extraMs = 0
        started = null
        if (r.completed) {
            reading = r
            finishReading(r.id)
            return@request
        }
        // A move made while offline was kept on this device. Continue from it, not from the older saved place.
        val kept = prefs.getInt("position/${r.id}", -1).takeIf { p ->
            p >= 0 && (book!!.lines.isEmpty() || book!!.lines.any { it.position == p })
        }
        reading = r.copy(position = target?.position ?: kept ?: r.position)
        val reflection = prefs.getString("reflection/${r.id}", null)?.let(::JSONObject)
        reaction = reflection?.optString("reaction").orEmpty()
        memo = reflection?.optString("memo").orEmpty()
        if (reading!!.position != r.position) prefs.edit { putInt("position/${r.id}", reading!!.position) }
        if (reading!!.position != r.position || prefs.contains("progress/${r.id}")) {
            try { save() }
            catch (_: java.io.IOException) { /* The place is kept on this device and saved when the connection returns. */ }
            if (page == StoryPage.COMPLETE) return@request
        }
        if (target != null && reading?.position == target.position) listenOnEntry = target.id
        page = StoryPage.READING
    }
    fun foreground(active: Boolean) {
        if (active && started == null && page == StoryPage.READING) started = SystemClock.elapsedRealtime()
        if (!active) {
            started?.let { extraMs += SystemClock.elapsedRealtime() - it }
            started = null
        }
    }

    /**
     * Turns the page at once. The server copy follows in the background, so a weak connection
     * never stops the reader; the place survives closing the app and is saved on the next chance.
     */
    fun position(p: Int) {
        val r = reading ?: return
        if (r.completed || r.position == p) return
        reading = r.copy(position = p)
        prefs.edit { putInt("position/${r.id}", p) }
        saveSoon()
    }

    private var flushNext = false

    private fun saveSoon(flush: Boolean = false) {
        if (flush) flushNext = true
        if (saving) { saveAgain = true; return }
        saving = true
        background {
            var wait = 2_000L
            try {
                while (true) {
                    saveAgain = false
                    try {
                        val flushing = flushNext
                        save(flushing)
                        if (flushing) flushNext = false
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: java.io.IOException) {
                        // Offline. Keep trying only while the book is open; reopening it sends the kept place.
                        if (page != StoryPage.READING) break
                        delay(wait)
                        wait = (wait * 2).coerceAtMost(30_000L)
                        continue
                    } catch (_: Exception) {
                        break // An ended session is reported by the next visible request.
                    }
                    if (!saveAgain) break
                }
            } finally { saving = false }
        }
    }

    /** Brings the server to the sentence on screen. [flush] also sends the time read when the place is unchanged. */
    private suspend fun save(flush: Boolean = false): Reading = progressGate.withLock { saveLocked(flush) }

    private suspend fun saveLocked(flush: Boolean): Reading {
        var conflicts = 0
        var sendTime = flush
        while (true) {
            // A session restored without a start request has only the row on screen to go by.
            val base = saved ?: checkNotNull(reading).also { saved = it }
            val shown = reading?.takeIf { it.id == base.id } ?: return base
            val slot = "progress/${base.id}"
            // The frozen command is repeated with its key after a lost response; the server owns version and elapsed time.
            suspend fun send(row: JSONObject): Reading {
                val result = server.progress(base.copy(version = row.getInt("version")), row.getInt("position"),
                    row.getInt("seconds"), row.getString("key"))
                saved = result
                forget(slot)
                extraMs = 0
                if (started != null) started = SystemClock.elapsedRealtime()
                reading?.takeIf { it.id == result.id }?.let { now ->
                    reading = now.copy(seconds = result.seconds, version = result.version, activityId = result.activityId)
                    if (now.position == result.position) forget("position/${result.id}")
                }
                return result
            }
            try {
                val pending = prefs.getString(slot, null)?.let(::JSONObject)
                if (pending != null) {
                    send(pending)
                    continue
                }
                if (base.position == shown.position && !sendTime) {
                    forget("position/${base.id}")
                    return base
                }
                sendTime = false
                val additional = extraMs + (started?.let { SystemClock.elapsedRealtime() - it } ?: 0)
                val seconds = (base.seconds + additional / 1000).coerceAtMost(86400).toInt()
                val command = json("key" to requestKey(), "version" to base.version, "position" to shown.position, "seconds" to seconds)
                prefs.edit { putString(slot, command.toString()) }
                send(command)
                extraMs = additional % 1000
            } catch (e: ApiError) {
                if (e.code != "VERSION_CONFLICT" && e.code != "SESSION_COMPLETED") throw e
                forget(slot)
                val current = server.session(base.id)
                saved = current
                extraMs = 0
                if (started != null) started = SystemClock.elapsedRealtime()
                if (current.completed) {
                    reading = current
                    finishReading(current.id)
                    return current
                }
                // Another device moved the session. Keep the sentence on this screen and send it once more.
                if (++conflicts > 2) throw e
            }
        }
    }

    fun complete() = request {
        val id = reading!!.id
        val current = server.session(id)
        if (current.completed) {
            reading = current
            finishReading(id)
            return@request
        }
        saved = current
        val progress = save(flush = true)
        if (progress.completed) return@request
        if (progress.seconds == 0) throw ApiError(400, "READ_TOO_SHORT")
        reading = server.complete(id, reaction, memo)
        finishReading(id)
    }

    private fun finishReading(id: String) {
        foreground(false)
        prefs.edit { remove(sessionSlot); remove("reflection/$id"); remove("position/$id"); remove("progress/$id") }
        reaction = ""
        memo = ""
        page = StoryPage.COMPLETE
    }
    fun prepare(retry: Boolean = false) = request { submitJob(retry) }
    private suspend fun submitJob(retry: Boolean) {
        if (!voiceSetting.enabled) return
        val id = book!!.row.id
        val failed = sound?.takeIf { retry }
        // A job whose every sentence failed has nothing worth keeping, so it is replaced, not retried.
        val retryable = failed?.takeIf { it.state != "failed" }
        val result = try {
            if (retryable != null) server.retryJob(retryable.id, key("retry/${retryable.id}"))
            else {
                if (failed != null) forget("generate/$id")
                server.generate(id, key("generate/$id"))
            }
        } catch (e: ApiError) {
            if (retryable != null && e.code == "STORY_JOB_INVALIDATED") {
                // The job can no longer be retried. Read it again so the screen offers the right next step.
                forget("retry/${retryable.id}")
                runCatching { readJob() }
                throw e
            }
            if (retryable == null || e.code != "RETRY_LIMIT") throw e
            // The retries are used up. A request with a new key asks the server for a fresh job.
            prefs.edit { remove("retry/${retryable.id}"); remove("generate/$id") }
            server.generate(id, key("generate/$id"))
        }
        val unchanged = failed != null && result.id == failed.id && result.state == "failed"
        sound = result
        statusNotice = if (unchanged) "가족 음성을 지금은 다시 만들 수 없어요. 잠시 뒤 다시 시도하거나 직접 읽기와 문장 녹음으로 이어서 읽어 주세요." else null
        previousJob = result.id
        prefs.edit { putString("job/$id", result.id); remove("generate/$id"); retryable?.let { remove("retry/${it.id}") } }
    }

    /**
     * The same person can record a sentence again; the server keeps every take, oldest first.
     * The newest one is the take that is played, previewed and offered for deletion.
     */
    fun latestClip(owner: String, sentence: String? = null) =
        clips.lastOrNull { it.owner == owner && (sentence == null || it.sentence == sentence) }

    private val repairs = mutableMapOf<String, Long>()

    /**
     * The audio file of [sentence] is gone although the job lists it. Sends the same request as
     * "다시 준비" so the server prepares it again at once. At most once a minute for a sentence,
     * so a file that keeps disappearing cannot turn into a loop. A failure leaves the manual button.
     */
    suspend fun repairAudio(sentence: String) {
        if (!voiceSetting.enabled) return
        val now = SystemClock.elapsedRealtime()
        if (now - (repairs[sentence] ?: Long.MIN_VALUE / 2) < 60_000) return
        repairs[sentence] = now
        try { submitJob(false) }
        catch (e: CancellationException) { throw e }
        catch (_: Exception) { }
    }

    /** Why the server could not make the audio, in words a parent can act on. Null when it gave no usable reason. */
    fun jobFailureHint(errorCode: String?) = when (errorCode) {
        "QUOTA_EXCEEDED" -> "지금은 AI 음성 사용 한도를 다 써서 만들 수 없어요. 직접 읽기와 문장 녹음은 쓸 수 있어요."
        "TIMEOUT", "UNAVAILABLE", "NOT_FOUND" -> "음성 서버가 응답하지 않았어요. 잠시 뒤 다시 만들어 주세요."
        else -> null
    }

    /** The next sentence after [position] that already has family audio. */
    fun nextPlayable(position: Int) = book?.lines?.firstOrNull { it.position > position && it.id in sound?.links.orEmpty() }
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
        StoryPage.BOOK, StoryPage.PREPARE, StoryPage.READING -> previousJob != null && sound?.needsRefresh != false
        StoryPage.CHOICE, StoryPage.VOICES -> voices.orEmpty().any { it.isPending() }
        else -> false
    }

    private suspend fun readVoiceStatuses(candidates: List<Voice>) {
        var failure: Exception? = null
        for (voice in candidates) {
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
        var quiet = 0
        while (needsStatus) {
            try {
                if (page == StoryPage.VOICES || page == StoryPage.CHOICE)
                    readVoiceStatuses(voices.orEmpty().filter { it.isPending() })
                else readJob()
                // Most work finishes within half a minute. After that, ask less often instead of every 3 seconds.
                quiet++
                interval = when {
                    quiet <= 10 -> 3000L
                    quiet <= 20 -> 6000L
                    else -> 15000L
                }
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
            withContext(Dispatchers.IO) {
                sampleFile.writeBytes(checkNotNull(bytes))
                check(prefs.edit().putString("uploadTarget", destination).commit())
                captures.discard(destination)
            }
            target = destination
        }
        val media = obtainMedia(destination)
        try {
            if (destination == "voice") server.register(media, key("linkKey"))
            else server.share(destination.substringBefore('/'), destination.substringAfter('/'), media, key("linkKey"))
        } catch (e: ApiError) {
            // What this request once registered was deleted since. A new key lets the next press register again.
            if (e.code == "ALREADY_DELETED") forget("linkKey")
            throw e
        }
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
        target?.let(captures::discard)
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
            StoryPage.READING -> {
                // Leaving never waits for the network. The place is already kept; the time read follows in the background.
                foreground(false)
                page = StoryPage.BOOK
                if (reading?.completed == false) saveSoon(flush = true)
            }
            StoryPage.CHOICE -> page = StoryPage.CAST
            StoryPage.CAST, StoryPage.PREPARE -> page = StoryPage.BOOK
            StoryPage.SETTINGS -> page = StoryPage.READING
            StoryPage.RECORD -> page = StoryPage.SETTINGS
            StoryPage.VOICES -> if (voiceReturn == StoryPage.CHOICE) page = voiceReturn else close()
            StoryPage.COMPLETE -> page = StoryPage.BOOK
            StoryPage.BOOK -> { statusNotice = null; if (favoriteDetail) close() else page = StoryPage.SHELF }
            else -> close()
        }
    }
}
