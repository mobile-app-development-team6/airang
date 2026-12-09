package com.airang.app

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.airang.app.data.*
import com.airang.app.domain.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.util.UUID

data class StoryState(val actor: String, val library: StoryLibrary = StoryLibrary(), val books: List<StoryBook> = emptyList(),
    val loading: Boolean = true, val busy: Boolean = false, val error: String? = null, val screen: StoryScreen? = null,
    val role: String = "", val choice: VoiceChoice? = null, val lineId: String = "", val members: List<FamilyMember> = emptyList(),
    val consentSelf: Boolean = false, val consentFamily: Boolean = false, val recording: Boolean = false,
    val meter: RecordingMeter = RecordingMeter(), val playing: Boolean = false, val playLoading: Boolean = false,
    val familyFavorites: Set<String>? = null, val preview: Boolean = false, val dialog: String? = null, val message: String? = null,
    val pendingClip: RecordedClip? = null, val pendingLine: String = "") {
    val reader get() = library.readers[actor] ?: ReaderLibrary()
    val book get() = books.find { it.id == reader.selectedBook }
    val session get() = reader.readings[reader.selectedBook]
    val ownVoice get() = library.voices[actor] ?: VoiceProfile(actor)
    val line get() = book?.sentences?.find { it.id == lineId }
    val clip get() = if (screen == StoryScreen.LINE_RECORD) pendingClip?.takeIf { pendingLine == lineId }
        ?: reader.directDraft?.takeIf { reader.draftSentence == lineId } else pendingClip?.takeIf { pendingLine.isEmpty() } ?: ownVoice.draft
    val favoriteIds get() = familyFavorites ?: reader.favorites
    val visibleBooks get() = books.filter { when (reader.filter) { "찜한 동화" -> it.id in favoriteIds; "4–5세" -> it.minAge <= 5; else -> true } }
    val allCast get() = book?.let { b -> session?.let { StoryRules.allCast(b, it, library, members.map(FamilyMember::userId).toSet()) } } == true
}

class StoryViewModel(private val repository: StoryRepository, private val catalog: StoryCatalogProvider,
    private val sentences: SentenceAudioProvider, private val voices: FamilyVoiceProvider, private val audio: StoryAudioEngine,
    private val files: StoryFiles?, private val records: AirangRepository, private var family: FamilyPlayContext,
    private val now: () -> Long = android.os.SystemClock::elapsedRealtime,
    private val online: () -> Boolean = { true }) : ViewModel() {
    private val mutable = MutableStateFlow(StoryState(family.userId))
    val state = mutable.asStateFlow()
    private var favorites: FamilyFavorites? = null
    private var allowAI: () -> Boolean = { true }
    private var detailFromFavorites = false

    fun connectSettings(store: FamilyFavorites, allow: () -> Boolean) {
        favorites = store
        allowAI = allow
        if (!state.value.loading && state.value.error == null) migrateFavorites(state.value.library)
        viewModelScope.launch { store.entries.collect { items ->
            change { it.copy(familyFavorites = items.filter { item -> item.type == ActivityType.STORY }.map { item -> item.id }.toSet()) }
        } }
    }
    private fun migrateFavorites(library: StoryLibrary) {
        favorites?.importLegacy(ActivityType.STORY, library.readers.values.flatMap { it.favorites }.toSet())
    }
    private val actionLock = Mutex()
    private val preparations = mutableMapOf<String, Job>()
    private var voiceJob: Job? = null
    private var recordingJob: Job? = null
    private var playingSince: Long? = null
    private var audioToken = 0L
    private var voiceReturn: StoryScreen? = null
    private var linesReturn = StoryScreen.DETAIL
    private var retry: (() -> Unit)? = null
    init { audio.onInterrupted = ::background; load() }
    fun syncFamily(context: FamilyPlayContext, members: List<FamilyMember>) {
        family = context; mutable.value = state.value.copy(members = members)
    }
    private fun change(transform: (StoryState) -> StoryState) { mutable.value = transform(state.value) }
    private fun action(retryAction: (() -> Unit)? = null, block: suspend () -> Unit) {
        if (state.value.busy || state.value.loading) return
        change { it.copy(busy = true, error = null) }; retry = retryAction
        viewModelScope.launch {
            try { actionLock.withLock { block() } }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { change { it.copy(error = e.message ?: "처리하지 못했어요. 다시 시도해주세요.") } }
            finally { change { it.copy(busy = false) } }
        }
    }
    private suspend fun publish(value: StoryLibrary) { change { it.copy(library = value) } }
    private suspend fun reader(update: (ReaderLibrary) -> ReaderLibrary) = publish(repository.reader(update))
    private suspend fun session(bookId: String = state.value.reader.selectedBook, update: (ReadingSession) -> ReadingSession) = reader { r ->
        r.copy(readings = r.readings + (bookId to update(r.readings[bookId] ?: ReadingSession(bookId = bookId, childName = family.child.name))))
    }
    fun load() {
        change { it.copy(loading = true, error = null) }
        viewModelScope.launch {
            try {
                val books = catalog.books(); val library = repository.load()
                migrateFavorites(library)
                val saved = library.readers[family.userId]
                voiceReturn = saved?.voiceReturn; linesReturn = saved?.linesReturn ?: StoryScreen.DETAIL
                change { it.copy(books = books, library = library, loading = false, screen = it.screen ?: saved?.screen,
                    role = saved?.selectedRole.orEmpty(), lineId = saved?.selectedLine.orEmpty()) }
                library.readers[family.userId]?.readings?.values?.filter { it.preparing }?.forEach { startPreparation(it.bookId) }
                if (state.value.ownVoice.status in setOf(VoiceJobState.QUEUED, VoiceJobState.PROCESSING)) startVoiceJob()
                if (state.value.ownVoice.status == VoiceJobState.DELETING) deleteVoice()
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { change { it.copy(loading = false, error = "동화 정보를 불러오지 못했어요. ${e.message.orEmpty()}") }; retry = ::load }
        }
    }
    fun retry() { retry?.invoke() ?: load() }
    fun message(value: String) = change { it.copy(message = value) }
    fun dismiss() = change { it.copy(dialog = null) }
    private fun persistNavigation() {
        if (state.value.loading) return
        viewModelScope.launch {
            try { reader { it.copy(screen = state.value.screen, selectedRole = state.value.role, selectedLine = state.value.lineId,
                voiceReturn = voiceReturn, linesReturn = linesReturn) } }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { message("화면 위치를 저장하지 못했어요. 다시 열면 저장된 기록에서 이어갈 수 있어요.") }
        }
    }
    fun show(screen: StoryScreen?) { pause(); change { it.copy(screen = screen, error = null, message = null) }; persistNavigation() }
    fun openShelf(calm: Boolean = false) { show(StoryScreen.SHELF); if (calm) message("짧고 차분한 데모 동화부터 보여드려요.") }
    fun openBook(id: String, fromFavorites: Boolean = false): Unit = action({ openBook(id, fromFavorites) }) { detailFromFavorites = fromFavorites; pause(); reader { it.copy(selectedBook = id) }; session { it }; show(StoryScreen.DETAIL) }
    fun filter(value: String): Unit = action { reader { it.copy(filter = value) } }
    fun favorite(): Unit = action {
        val id = state.value.reader.selectedBook
        val selected = id !in state.value.favoriteIds
        val store = favorites
        if (store != null) store.set(ActivityType.STORY, id, selected)
        else reader { it.copy(favorites = if (selected) it.favorites + id else it.favorites - id) }
    }
    fun chooseRole(id: String) { show(StoryScreen.CHOICE); change { it.copy(role = id, choice = it.session?.casting?.get(id)) }; persistNavigation() }
    fun choose(value: VoiceChoice) = change { it.copy(choice = value) }
    fun confirmChoice(): Unit = action {
        val value = state.value.choice ?: return@action
        check(StoryRules.valid(value, state.value.library, state.value.members.map { it.userId }.toSet())) { "이 목소리는 사용할 수 없어요. 다시 선택해주세요." }
        invalidatePreparation(); session { it.copy(casting = it.casting + (state.value.role to value), prepared = emptyMap(), jobId = "", preparing = false) }
        show(StoryScreen.CAST)
    }
    fun useBasicForAll(): Unit = action {
        invalidatePreparation(); session { it.copy(casting = state.value.book!!.roles.associate { r -> r.id to VoiceChoice() }, prepared = emptyMap(), jobId = "", preparing = false) }
    }
    fun restoreCasting(): Unit = action {
        val library = repository.load(); publish(library)
        val previous = state.value.session?.lastCasting.orEmpty()
        val valid = previous.filterValues { StoryRules.valid(it, library, state.value.members.map { m -> m.userId }.toSet()) }
        invalidatePreparation()
        session { it.copy(casting = valid, prepared = emptyMap(), jobId = "", preparing = false) }
        message(if (valid.isEmpty()) "아직 사용했던 배정이 없어요. 역할마다 목소리를 골라주세요." else "최근 동화 준비에 사용했던 배정을 불러왔어요.")
    }
    private fun invalidatePreparation() { preparations.remove(state.value.reader.selectedBook)?.cancel(); pause() }
    fun prepare(): Unit = action(::prepare) {
        check(state.value.allCast) { "모든 역할의 목소리를 먼저 골라주세요." }
        session { it.copy(jobId = it.jobId.ifEmpty { UUID.randomUUID().toString() }, preparing = true, lastCasting = it.casting) }
        show(StoryScreen.PREPARE); startPreparation(state.value.reader.selectedBook)
    }
    fun retryFailedSentences(): Unit = action(::retryFailedSentences) {
        val current = state.value.session ?: return@action
        if (current.preparing || current.prepared.values.none { it.error != null }) return@action
        session { it.copy(prepared = it.prepared.filterValues { line -> line.error == null }, preparing = true) }
        startPreparation(current.bookId)
    }
    private fun startPreparation(bookId: String) {
        if (preparations[bookId]?.isActive == true) return
        val book = state.value.books.find { it.id == bookId } ?: return
        val snapshot = state.value.reader.readings[bookId] ?: return
        if (!StoryRules.allCast(book, snapshot, state.value.library, state.value.members.map { it.userId }.toSet()) &&
            snapshot.casting.values.any { it.kind != VoiceKind.BASIC }) return
        preparations[bookId] = viewModelScope.launch {
            try {
                StoryPreparation(sentences) { online() && allowAI() }.run(book, snapshot) { line, result ->
                    session(bookId) { current -> if (current.jobId == snapshot.jobId) current.copy(prepared = current.prepared + (line to result)) else current }
                }
                session(bookId) { if (it.jobId == snapshot.jobId) it.copy(preparing = false) else it }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { change { it.copy(error = "동화 준비를 저장하지 못했어요. 다시 시도해주세요.") }; retry = ::prepare }
        }
    }
    fun firstPageReady(): Boolean = state.value.book?.sentences?.filter { it.page == 0 }?.all { ready(it) } == true
    private fun ready(line: StorySentence) = state.value.session?.prepared?.get(line.id)?.let { sentences.exists(it.file) } == true
    fun fallback() = useFallback(listen = false)
    fun fallbackAndListen() = useFallback(listen = true)
    private fun useFallback(listen: Boolean): Unit = action({ useFallback(listen) }) {
        invalidatePreparation()
        val b = state.value.book ?: return@action; val s = state.value.session ?: return@action
        check(!s.preparing) { "준비가 끝난 뒤 다시 시도해주세요." }
        val failed = b.sentences.filterNot(::ready)
        check(failed.isNotEmpty())
        failed.forEach { line ->
            val key = StoryRules.cacheKey(b, line, VoiceChoice(), s.speed)
            val file = sentences.prepare(b, line, VoiceChoice(), s.speed, key)
            session { it.copy(prepared = it.prepared + (line.id to PreparedSentence(key, file, fallback = true))) }
        }
        if (listen) show(StoryScreen.PLAYER)
        message("준비하지 못한 문장은 기본 데모 음성으로 재생해요.")
    }
    fun resume() { show(if (state.value.session?.complete == true) StoryScreen.COMPLETE else if (firstPageReady()) StoryScreen.PLAYER else StoryScreen.CAST) }
    fun replay(): Unit = action {
        pause(); session { ReadingSession(bookId = it.bookId, casting = it.casting, prepared = it.prepared, speed = it.speed,
            autoPage = it.autoPage, highlight = it.highlight, childName = family.child.name) }; show(StoryScreen.PLAYER)
    }
    fun requestSettings() { pause(); change { it.copy(dialog = "caregiver") } }
    fun confirmSettings() { dismiss(); show(StoryScreen.SETTINGS) }
    fun settings(speed: Float? = null, autoPage: Boolean? = null, highlight: Boolean? = null): Unit = action {
        if (speed != null) { require(speed in listOf(.8f, 1f, 1.2f)); invalidatePreparation() }
        session { it.copy(speed = speed ?: it.speed, autoPage = autoPage ?: it.autoPage, highlight = highlight ?: it.highlight,
            prepared = if (speed == null) it.prepared else emptyMap(), jobId = if (speed == null) it.jobId else UUID.randomUUID().toString(), preparing = speed != null || it.preparing) }
        if (speed != null) startPreparation(state.value.reader.selectedBook)
    }
    fun page(delta: Int) {
        val b = state.value.book ?: return; val s = state.value.session ?: return
        val page = (b.sentences[s.position].page + delta).coerceIn(0, b.pages - 1)
        selectLine(b.sentences.indexOfFirst { it.page == page })
    }
    fun selectLine(position: Int): Unit = action {
        val b = state.value.book ?: return@action; require(position in b.sentences.indices)
        pause(); session { it.copy(position = position, offsetMs = 0) }
        if (!ready(b.sentences[position])) message("이 문장을 준비하고 있어요. 앞 페이지를 듣거나 준비 화면에서 확인해주세요.")
    }
    fun togglePlay() {
        if (state.value.playing || state.value.playLoading) { pause(); return }
        val s = state.value.session ?: return; val b = state.value.book ?: return
        val prepared = s.prepared[b.sentences[s.position].id]
        if (prepared == null || !sentences.exists(prepared.file)) { message("아직 재생할 수 없어요. 동화 준비 화면에서 확인해주세요."); return }
        play(prepared.file, s.speed, s.offsetMs, preview = false) { ended(s.id, s.position) }
    }
    private fun play(file: String, speed: Float = 1f, offset: Int = 0, preview: Boolean = true, ended: () -> Unit = {}) {
        pause(); val token = ++audioToken
        change { it.copy(playLoading = true, preview = preview, error = null) }
        val bookId = state.value.reader.selectedBook
        audio.play(file, speed, offset, onStarted = {
            if (audioToken == token) {
                playingSince = if (preview) null else now()
                change { it.copy(playing = true, playLoading = false) }
                if (!preview && bookId != state.value.reader.lastPlayedBook) viewModelScope.launch {
                    try { reader { it.copy(lastPlayedBook = bookId) } }
                    catch (e: CancellationException) { throw e }
                    catch (e: Exception) { message("최근 들은 동화를 저장하지 못했어요.") }
                }
            }
        }, onEnded = {
            if (audioToken == token) { checkpoint(0); change { it.copy(playing = false, playLoading = false, preview = false) }; ended() }
        }, onError = { message -> if (audioToken == token) { checkpoint(0); change { it.copy(playing = false, playLoading = false, preview = false, error = message) } } })
    }
    private fun checkpoint(offset: Int) {
        val started = playingSince; playingSince = null
        if (started == null) return
        val bookId = state.value.reader.selectedBook; val readingId = state.value.session?.id ?: return
        val elapsed = (now() - started).coerceAtLeast(0)
        val position = state.value.session?.position
        viewModelScope.launch {
            try { session(bookId) { if (it.id == readingId) it.copy(elapsedMs = it.elapsedMs + elapsed, offsetMs = if (it.position == position) offset else it.offsetMs) else it } }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { message("읽던 위치를 저장하지 못했어요.") }
        }
    }
    fun pause() { audioToken++; val position = audio.pause(); checkpoint(position); change { it.copy(playing = false, playLoading = false, preview = false) } }
    private fun ended(id: String, position: Int) {
        viewModelScope.launch {
            try {
                val b = state.value.book ?: return@launch
                session { s -> if (s.id == id) StoryRules.complete(s, b, position) else s }
                val s = state.value.session ?: return@launch
                if (s.id != id) return@launch
                if (s.complete) { show(StoryScreen.COMPLETE); return@launch }
                val next = position + 1
                if (next < b.sentences.size && (s.autoPage || b.sentences[next].page == b.sentences[position].page)) {
                    session { it.copy(position = next, offsetMs = 0) }
                    if (ready(b.sentences[next])) togglePlay() else message("다음 문장을 준비하고 있어요. 준비되면 재생을 눌러주세요.")
                }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { change { it.copy(error = "재생 위치를 저장하지 못했어요. ${e.message.orEmpty()}") } }
        }
    }
    fun voiceLabel(v: VoiceChoice?): String = when(v?.kind) {
        null -> "목소리를 골라주세요"
        VoiceKind.BASIC -> "기본 데모 음성"
        VoiceKind.DIRECT -> "${state.value.members.find { it.userId == v.ownerId }?.name ?: "가족"} · 직접 읽기"
        VoiceKind.FAMILY -> "${state.value.members.find { it.userId == v.ownerId }?.name ?: "가족"} · Mock 가족 배정"
    }
    fun castingText() = state.value.book?.roles?.joinToString(" · ") { "${it.name}: ${voiceLabel(state.value.session?.casting?.get(it.id))}" }.orEmpty()
    fun saveCompletion(): Unit = action(::saveCompletion) {
        val s = state.value.session ?: return@action; val b = state.value.book ?: return@action
        records.save(StoryRules.record(s, b, family.userId, family.authorName, castingText()))
        session { it.copy(saved = true) }
    }
    fun previewChoice(choice: VoiceChoice): Unit = action {
        pause()
        val file = if (choice.kind == VoiceKind.FAMILY) state.value.library.voices[choice.ownerId]?.current?.file ?: error("목소리를 찾지 못했어요.")
        else {
            val b = state.value.book ?: state.value.books.first(); val line = b.sentences.first()
            sentences.prepare(b, line, VoiceChoice(), 1f, StoryRules.cacheKey(b, line, VoiceChoice(), 1f))
        }
        play(file)
    }
    fun openLines() { linesReturn = state.value.screen ?: StoryScreen.DETAIL; show(StoryScreen.LINES) }
    fun assignMyRole(role: String): Unit = action {
        invalidatePreparation(); session { it.copy(casting = it.casting + (role to VoiceChoice(VoiceKind.DIRECT, family.userId, "direct-v1")), prepared = emptyMap(), jobId = "", preparing = false) }
    }
    fun ownLines() = state.value.book?.sentences?.filter { line -> state.value.session?.casting?.get(line.role)?.let { it.ownerId == family.userId && it.kind == VoiceKind.DIRECT } == true }.orEmpty()
    fun openLine(id: String) {
        if (ownLines().none { it.id == id }) return
        show(StoryScreen.LINE_RECORD); change { it.copy(lineId = id) }
        persistNavigation()
    }
    fun previewLine(line: StorySentence) {
        state.value.library.recordings[StoryRules.directKey(family.userId, state.value.reader.selectedBook, line.id)]?.let { play(it.file) }
    }
    fun openVoice() { voiceReturn = state.value.screen; show(StoryScreen.VOICE) }
    fun consent() { show(StoryScreen.CONSENT); change { it.copy(consentSelf = false, consentFamily = false) } }
    fun consentSelf(value: Boolean) = change { it.copy(consentSelf = value) }
    fun consentFamily(value: Boolean) = change { it.copy(consentFamily = value) }
    fun acceptConsent(): Unit = action {
        check(state.value.consentSelf && state.value.consentFamily)
        publish(repository.voice { it.copy(consentAt = System.currentTimeMillis(), consentVersion = "mock-local-2026-11-13") })
        show(StoryScreen.VOICE_RECORD)
    }
    fun startRecording() {
        if (state.value.recording || state.value.busy) return
        pause()
        runCatching { audio.startRecording() }.onFailure { change { s -> s.copy(error = "녹음을 시작하지 못했어요. 마이크 권한과 다른 앱 사용 여부를 확인해주세요.") }; return }
        change { it.copy(recording = true, meter = RecordingMeter(), error = null) }
        val maxDurationMs = if (state.value.screen == StoryScreen.VOICE_RECORD) 120_000L else 60_000L
        recordingJob = viewModelScope.launch {
            while (state.value.recording) {
                delay(120)
                try { change { it.copy(meter = audio.meter()) }; if (state.value.meter.durationMs >= maxDurationMs) stopRecording() }
                catch (e: Exception) { stopRecording() }
            }
        }
    }
    fun stopRecording() {
        if (!state.value.recording) return
        recordingJob?.cancel(); recordingJob = null
        val direct = state.value.screen == StoryScreen.LINE_RECORD; val lineId = state.value.lineId
        change { it.copy(recording = false) }
        val clip = runCatching { audio.stopRecording() }.getOrElse { change { s -> s.copy(error = it.message) }; return }
        change { it.copy(pendingClip = clip, pendingLine = if (direct) lineId else "") }
        persistRecording(clip, direct, lineId)
    }
    private fun persistRecording(clip: RecordedClip, direct: Boolean, lineId: String) {
        action({ persistRecording(clip, direct, lineId) }) {
            if (direct) {
                val previousDraft = state.value.reader.directDraft
                reader { it.copy(directDraft = clip, draftSentence = lineId) }
                if (previousDraft != null && previousDraft.file != clip.file) files?.delete(listOf(previousDraft.file))
            }
            else { publish(repository.voice { it.copy(draft = clip) }); show(StoryScreen.REVIEW) }
            change { it.copy(pendingClip = null, pendingLine = "") }
        }
    }
    fun previewDraft() { state.value.clip?.let { play(it.file) } }
    fun previewOwn() { state.value.ownVoice.current?.let { play(it.file) } }
    fun requestUseRecording() {
        if (state.value.recording || state.value.clip?.issue(1_000) != null) return
        val key = StoryRules.directKey(family.userId, state.value.reader.selectedBook, state.value.lineId)
        if (key in state.value.library.recordings) change { it.copy(dialog = "replace") } else useRecording()
    }
    fun useRecording(): Unit = action(::useRecording) {
        val b = state.value.book ?: return@action; val line = state.value.line ?: return@action; val clip = state.value.clip ?: return@action
        check(clip.issue(1_000) == null); pause(); invalidatePreparation()
        val oldClip = state.value.library.recordings[StoryRules.directKey(family.userId, b.id, line.id)]
        publish(repository.recording(b, line, clip)); reader { it.copy(directDraft = null, draftSentence = "") }
        session { it.copy(prepared = emptyMap(), preparing = false, jobId = "") }; dismiss(); show(StoryScreen.LINES)
        if (oldClip != null && oldClip.file != clip.file) files?.delete(listOf(oldClip.file))
    }
    fun requestVoice(): Unit = action(::requestVoice) {
        check(online()) { "연결된 뒤 다시 시도해주세요." }
        check(allowAI()) { "앱 설정에서 AI 가족 음성 사용을 켜주세요." }
        val profile = state.value.ownVoice; val clip = profile.draft ?: error("먼저 녹음해주세요.")
        check(profile.consentAt > 0); check(clip.issue(5_000) == null) { clip.issue(5_000)!! }
        pause()
        publish(repository.voice { it.copy(jobId = if (it.status == VoiceJobState.FAILED) it.jobId else UUID.randomUUID().toString(), status = VoiceJobState.QUEUED, error = null) })
        show(StoryScreen.VOICE_PREPARE); startVoiceJob()
    }
    private fun startVoiceJob() {
        if (voiceJob?.isActive == true) return
        val p = state.value.ownVoice
        voiceJob = viewModelScope.launch {
            try {
                publish(repository.voice { it.copy(status = VoiceJobState.PROCESSING) })
                check(online()) { "연결된 뒤 다시 시도해주세요." }
                check(allowAI()) { "앱 설정에서 AI 가족 음성 사용을 켜주세요." }
                voices.prepare(p.jobId, p.draft ?: error("녹음을 찾지 못했어요."))
                publish(repository.voice { it.copy(current = p.draft, draft = null, version = p.jobId, status = VoiceJobState.READY, registeredAt = System.currentTimeMillis(), error = null) })
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                try { publish(repository.voice { it.copy(status = VoiceJobState.FAILED, error = e.message ?: "목소리 준비에 실패했어요.") }) }
                catch (save: Exception) { change { it.copy(error = "목소리 상태를 저장하지 못했어요.") } }
            }
        }
    }
    fun deleteVoice(): Unit = action(::deleteVoice) {
        check(online()) { "연결된 뒤 다시 시도해주세요." }
        pause(); voiceJob?.cancelAndJoin(); preparations.values.forEach { it.cancelAndJoin() }; preparations.clear()
        publish(repository.voice { it.copy(status = VoiceJobState.DELETING) })
        val p = state.value.ownVoice
        voices.delete(p.jobId)
        val cacheFiles = state.value.library.readers.values.flatMap { it.readings.values }.filter { s -> s.casting.values.any { it.ownerId == family.userId && it.kind == VoiceKind.FAMILY } }
            .flatMap { it.prepared.values }.map { it.file }.filter { it.endsWith(".wav") }
        files?.delete(cacheFiles + p.ownedFiles + listOfNotNull(p.current?.file, p.draft?.file))
        publish(repository.finishVoiceDeletion()); show(StoryScreen.VOICE); message("이 기기의 목소리 샘플과 관련 음원을 삭제했어요. 직접 읽기 녹음과 활동 기록은 남아 있어요.")
    }
    fun back() {
        if (state.value.recording) { stopRecording(); message("녹음을 멈추고 보관했어요. 확인 후 이동해주세요."); return }
        val target = when(state.value.screen) {
            StoryScreen.SHELF -> null
            StoryScreen.DETAIL -> if (detailFromFavorites) null else StoryScreen.SHELF
            StoryScreen.COMPLETE -> StoryScreen.SHELF
            StoryScreen.CAST -> StoryScreen.DETAIL
            StoryScreen.CHOICE -> StoryScreen.CAST
            StoryScreen.PREPARE, StoryScreen.PLAYER -> StoryScreen.DETAIL
            StoryScreen.SETTINGS -> StoryScreen.PLAYER
            StoryScreen.LINES -> linesReturn
            StoryScreen.LINE_RECORD -> StoryScreen.LINES
            StoryScreen.CONSENT, StoryScreen.VOICE_PREPARE, StoryScreen.DELETE -> StoryScreen.VOICE
            StoryScreen.VOICE_RECORD, StoryScreen.REVIEW -> StoryScreen.VOICE
            StoryScreen.VOICE -> voiceReturn
            null -> null
        }
        show(target)
    }
    fun background() { if (state.value.recording) stopRecording(); pause() }
    override fun onCleared() { audio.release() }
}
