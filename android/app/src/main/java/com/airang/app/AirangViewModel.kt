package com.airang.app

import android.app.Application
import android.os.SystemClock
import android.provider.Settings
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.airang.app.data.*
import com.airang.app.domain.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

data class AppState(
    val screen: Screen = Screen.HOME,
    val childName: String = "지우", val authorId: String = "mock-parent",
    val conditions: PlayConditions = PlayConditions(),
    val recommendations: List<Play> = emptyList(), val loadingRecommendations: Boolean = false,
    val recommendationError: String? = null, val recommendationsLoaded: Boolean = false,
    val favoriteTab: ActivityType = ActivityType.PLAY,
    val selectedPlayId: String = "cups", val draft: PlayDraft? = null,
    val records: List<ActivityRecord> = emptyList(), val recordsLoading: Boolean = true,
    val recordsError: String? = null, val selectedRecordId: String? = null,
    val saving: Boolean = false, val saveError: String? = null,
    val recordFilter: String = "전체", val dialog: String? = null,
    val message: String? = null, val tick: Long = SystemClock.elapsedRealtime()
) {
    val play: Play? get() = PlayCatalog.find(selectedPlayId)
    val record: ActivityRecord? get() = records.find { it.id == selectedRecordId }
}

val RootScreens = setOf(Screen.HOME, Screen.TOGETHER, Screen.RECORDS, Screen.MY)

class AirangViewModel @JvmOverloads constructor(
    application: Application,
    internal val repository: AirangRepository = if (BuildConfig.MOCK_MODE) MockRepository(LocalRecordStorage(application)) else UnconfiguredRealRepository(),
    private val session: SessionStorage = SessionStorage(application),
    private val elapsedRealtime: () -> Long = SystemClock::elapsedRealtime,
    private val boot: Int = Settings.Global.getInt(application.contentResolver, Settings.Global.BOOT_COUNT, 0),
    private var familyContext: FamilyPlayContext? = null,
    val connection: MockConnection? = null,
) : AndroidViewModel(application) {
    val favorites = FamilyFavorites(application, familyContext?.familyId ?: "demo-family")
    val preferences = application.getSharedPreferences("airang_settings_${familyContext?.userId ?: "mock-parent"}", 0)
    val authorName get() = familyContext?.authorName ?: "아빠"
    private var connectionOrigin = Screen.SETTINGS
    private var reportOrigin = Screen.RECORDS
    private var favoriteOrigin = Screen.MY
    private var fromFavorites = false
    private val restored = if (BuildConfig.MOCK_MODE) session.load(boot) else RestoredSession()
    private val _state = MutableStateFlow(AppState(screen = restored.screen,
        childName = familyContext?.child?.name ?: "지우", authorId = familyContext?.userId ?: "mock-parent",
        conditions = familyContext?.let { restored.conditions.copy(age = it.child.age(), materials = if (session.exists()) restored.conditions.materials else it.supplies) } ?: restored.conditions,
        draft = restored.draft, selectedPlayId = restored.selectedPlay, selectedRecordId = restored.recordId,
        recordFilter = restored.recordFilter, tick = elapsedRealtime()))
    val state = _state.asStateFlow()
    private var recommendationJob: Job? = null
    private var recordsJob: Job? = null
    private var variation = 0
    private var conditionOrigin = restored.conditionOrigin
    private var recordsVersion = 0L
    private var recommendationVersion = 0L

    init {
        if (BuildConfig.MOCK_MODE) {
            loadRecords()
            if (_state.value.screen == Screen.RECOMMENDATIONS) recommend()
            viewModelScope.launch {
                var ticks = 0
                while (true) {
                    delay(250)
                    val current = _state.value
                    val timer = current.draft?.timer
                    val now = elapsedRealtime()
                    // Only a visible, running timer needs a new displayed second.
                    // Idle home/records screens must not recompose four times a second.
                    if (current.screen == Screen.TIMER && timer?.running == true &&
                        timer.elapsed(current.tick) / 1000 != timer.elapsed(now) / 1000) {
                        _state.value = current.copy(tick = now)
                    }
                    if (++ticks % 40 == 0 && _state.value.draft?.timer?.running == true) checkpoint()
                }
            }
        }
    }

    private fun change(persist: Boolean = true, transform: (AppState) -> AppState) {
        if (!BuildConfig.MOCK_MODE) return
        val next = transform(_state.value)
        _state.value = if (next.screen == Screen.TIMER) next.copy(tick = elapsedRealtime()) else next
        if (persist) persist()
    }
    private fun persist() { val s = _state.value; session.save(RestoredSession(s.conditions, s.draft, s.screen, s.selectedPlayId, s.selectedRecordId, conditionOrigin, s.recordFilter)) }
    fun syncFamily(value: FamilyPlayContext) {
        val previous = familyContext
        familyContext = value
        if (previous != value) {
            conditions(state.value.conditions.copy(age = value.child.age(), materials = if (previous?.supplies != value.supplies) value.supplies else state.value.conditions.materials))
            change(false) { it.copy(childName = value.child.name, authorId = value.userId) }
        }
    }
    fun checkpoint() { change { s -> s.copy(draft = s.draft?.let { it.copy(timer = it.timer.checkpoint(elapsedRealtime())) }) } }
    fun showMessage(message: String) = change(false) { it.copy(message = message) }
    fun clearMessage(message: String) = change(false) { if (it.message == message) it.copy(message = null) else it }
    fun dialog(value: String?) = change(false) { it.copy(dialog = value) }
    fun comingSoon(feature: String) = showMessage("$feature 기능을 준비하고 있어요.")

    private fun navigate(screen: Screen) {
        if (_state.value.saving) { showMessage("저장 중이에요. 잠시만 기다려 주세요."); return }
        change { it.copy(screen = screen, dialog = null, message = null) }
        if ((screen == Screen.RECORDS || screen == Screen.HOME) && recordsJob?.isActive != true) loadRecords()
    }
    fun tab(screen: Screen) {
        if (screen in RootScreens) navigate(screen)
    }
    fun openConditions() {
        if (_state.value.saving) return
        if (_state.value.screen != Screen.CONDITIONS) conditionOrigin = _state.value.screen
        navigate(Screen.CONDITIONS)
    }
    fun conditions(value: PlayConditions) {
        if (value == _state.value.conditions) return
        recommendationJob?.cancel()
        recommendationVersion++
        change { it.copy(conditions = value, recommendations = emptyList(),
            loadingRecommendations = false, recommendationsLoaded = false, recommendationError = null) }
    }
    fun filter(value: String) = change { it.copy(recordFilter = value) }
    fun selectFavoriteTab(type: ActivityType) = change(persist = false) { it.copy(favoriteTab = type) }
    fun toggleBookmark() = openExtra(Screen.FAVORITES)
    fun openExtra(screen: Screen) {
        val current = state.value.screen
        if (screen == Screen.CONNECTION) connectionOrigin = current
        if (screen == Screen.REPORT) reportOrigin = current
        if (screen == Screen.FAVORITES) {
            favoriteOrigin = current
            selectFavoriteTab(ActivityType.PLAY)
        }
        if (screen == Screen.MEMORY) change { it.copy(selectedRecordId = if (current == Screen.RECORD_DETAIL) it.selectedRecordId else null, saveError = null) }
        navigate(screen)
        if (screen == Screen.REPORT) loadRecords()
    }

    fun saveMemory(id: String, title: String, day: java.time.LocalDate, memo: String, photo: String) {
        val s = state.value
        if (s.saving || s.screen != Screen.MEMORY || title.isBlank() || memo.length > 200 || day > java.time.LocalDate.now()) return
        val existing = s.record
        if (s.selectedRecordId != null && (existing?.id != id || existing.authorId != s.authorId || existing.kind != "기억")) return
        val date = day.atStartOfDay(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli()
        val record = (existing ?: ActivityRecord(id, "", "", date, 0, "", "", authorId = s.authorId, authorName = authorName, childName = s.childName, kind = "기억"))
            .copy(title = title.trim(), memo = memo.trim(), createdAt = date, photoUri = photo)
        invalidateRecordRead()
        change(false) { it.copy(saving = true, saveError = null, recordsLoading = false) }
        viewModelScope.launch {
            try {
                val saved = repository.save(record, editing = existing != null)
                change { it.copy(saving = false, screen = Screen.RECORD_DETAIL, selectedRecordId = saved.id, recordsError = null,
                    records = (it.records.filterNot { item -> item.id == saved.id } + saved).sortedByDescending { item -> item.createdAt }) }
                loadRecords()
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { change(false) { it.copy(saving = false, saveError = e.message ?: "기억을 저장하지 못했어요.") } }
        }
    }

    /** [refresh] keeps the list on screen while loading. [reroll] asks for a different set instead of the same one again. */
    fun recommend(refresh: Boolean = false, reroll: Boolean = refresh) {
        if (!BuildConfig.MOCK_MODE || _state.value.saving) return
        if (state.value.screen == Screen.RECOMMENDATIONS && recommendationJob?.isActive == true) return
        recommendationJob?.cancel()
        val version = ++recommendationVersion
        val s = _state.value
        val keep = if (refresh) s.recommendations else emptyList()
        if (reroll) variation++
        change { it.copy(screen = Screen.RECOMMENDATIONS, loadingRecommendations = true,
            recommendations = keep, recommendationError = null, recommendationsLoaded = false) }
        recommendationJob = viewModelScope.launch {
            try {
                val result = repository.recommend(s.conditions, variation)
                if (version == recommendationVersion) change(false) { it.copy(recommendations = result, loadingRecommendations = false, recommendationsLoaded = true) }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { if (version == recommendationVersion) change(false) { it.copy(loadingRecommendations = false, recommendationError = e.message ?: "다시 시도해 주세요.") } }
        }
    }
    fun openPlay(id: String) {
        fromFavorites = state.value.screen == Screen.FAVORITES
        change { it.copy(selectedPlayId = id, screen = Screen.PLAY_DETAIL) }
    }
    fun startPlay() {
        if (_state.value.play == null) return
        if (_state.value.draft != null) { dialog("existing"); return }
        startFresh()
    }
    fun startFresh() = change {
        if (it.saving || it.play == null) return@change it
        it.copy(screen = Screen.TIMER, draft = PlayDraft(playId = it.selectedPlayId,
            timer = PlayTimer(bootCount = boot).resume(elapsedRealtime())), dialog = null, saveError = null)
    }
    fun resumeDraft() = change { s ->
        val draft = s.draft ?: return@change s
        s.copy(selectedPlayId = draft.playId, selectedRecordId = if (draft.editing) draft.id else s.selectedRecordId,
            screen = if (draft.finished || draft.editing || draft.minutesInput.isNotBlank()) Screen.REFLECTION else Screen.TIMER,
            dialog = null, message = null)
    }
    fun step(delta: Int) = change { s ->
        val draft = s.draft ?: return@change s
        val steps = PlayCatalog.find(draft.playId)?.steps.orEmpty()
        if (steps.isEmpty()) return@change s
        val current = draft.step.coerceIn(steps.indices)
        s.copy(draft = draft.copy(step = (current + delta).coerceIn(steps.indices)))
    }
    fun toggleTimer() = change { s -> s.copy(draft = s.draft?.let { d ->
        d.copy(timer = if (d.timer.running) d.timer.pause(elapsedRealtime()) else d.timer.resume(elapsedRealtime()))
    }) }
    fun finishPlay() = change { s -> s.copy(screen = Screen.REFLECTION, draft = s.draft?.let {
        val timer = it.timer.pause(elapsedRealtime())
        it.copy(timer = timer, finished = true, minutesInput = ((timer.accumulatedMs + 59_999) / 60_000).coerceAtLeast(1).toString())
    }) }
    fun reaction(value: String) = editDraft { it.copy(reaction = value) }
    fun minutes(value: String) = editDraft { it.copy(minutesInput = value.filter(Char::isDigit).take(4)) }
    fun memo(value: String) = editDraft { it.copy(memo = value.take(200)) }
    fun photo(value: String) = editDraft { it.copy(photoUri = value) }
    private fun editDraft(transform: (PlayDraft) -> PlayDraft) {
        if (!_state.value.saving) change { it.copy(draft = it.draft?.let(transform), saveError = null) }
    }

    fun save() {
        val s = _state.value; val d = s.draft ?: return; val p = PlayCatalog.find(d.playId) ?: return
        if (!BuildConfig.MOCK_MODE || s.saving || !d.valid) return
        invalidateRecordRead()
        // Capture once before launching so rapid taps share a single immutable id/payload.
        change(false) { it.copy(saving = true, saveError = null, recordsLoading = false) }
        viewModelScope.launch {
            try {
                val recordedSeconds = d.timer.accumulatedMs / 1000
                val defaultMinutes = ((d.timer.accumulatedMs + 59_999) / 60_000).coerceAtLeast(1)
                val previous = s.records.find { it.id == d.id }
                    ?: if (d.editing) repository.records().find { it.id == d.id } else null
                val seconds = when {
                    d.editing && previous != null && d.minutesInput.toLong() == previous.minutes -> previous.durationSeconds
                    !d.editing && d.minutesInput.toLong() == defaultMinutes -> recordedSeconds
                    else -> d.minutesInput.toLong() * 60
                }
                // Keep the original activity identity, title and family metadata when editing.
                val payload = if (d.editing && previous != null) previous.copy(durationSeconds = seconds.coerceAtLeast(1),
                    reaction = d.reaction, memo = d.memo.trim(), photoUri = d.photoUri)
                else ActivityRecord(d.id, d.playId, p.title, d.createdAt,
                    seconds.coerceAtLeast(1), d.reaction, d.memo.trim(), d.photoUri,
                    authorId = s.authorId, childName = s.childName, authorName = familyContext?.authorName ?: "아빠")
                val record = repository.save(payload, d.editing)
                invalidateRecordRead()
                change { current -> current.copy(saving = false, draft = null, selectedRecordId = record.id,
                    records = (current.records.filterNot { it.id == record.id } + record).sortedByDescending { it.createdAt },
                    recordsError = null, recordsLoading = false, dialog = null, message = null, screen = if (d.editing) Screen.RECORD_DETAIL else Screen.COMPLETE) }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { change(false) { it.copy(saving = false, saveError = e.message ?: "저장하지 못했어요. 다시 시도해 주세요.") } }
        }
    }
    private fun invalidateRecordRead() {
        recordsVersion++
        recordsJob?.cancel()
    }
    fun loadRecords() {
        if (!BuildConfig.MOCK_MODE || _state.value.saving) return
        invalidateRecordRead()
        val version = recordsVersion
        change(false) { it.copy(recordsLoading = true, recordsError = null) }
        recordsJob = viewModelScope.launch {
            try {
                val list = repository.records()
                if (version == recordsVersion) change(false) { it.copy(records = list, recordsLoading = false) }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                if (version == recordsVersion) change(false) {
                    it.copy(recordsLoading = false, recordsError = e.message ?: "기록을 불러오지 못했어요.")
                }
            }
        }
    }
    fun openRecord(id: String) = change { it.copy(selectedRecordId = id, screen = Screen.RECORD_DETAIL) }
    fun editRecord() {
        if (_state.value.draft != null) { dialog("existing_edit"); return }
        replaceDraftWithRecord()
    }
    fun replaceDraftWithRecord() {
        val r = _state.value.record ?: return
        if (r.authorId != _state.value.authorId || r.kind != "놀이" || PlayCatalog.find(r.playId) == null || _state.value.saving) return
        change { it.copy(screen = Screen.REFLECTION, selectedPlayId = r.playId, saveError = null, dialog = null, message = null,
            draft = PlayDraft(r.id, r.playId, r.createdAt, PlayTimer(r.durationSeconds * 1000, bootCount = boot),
                reaction = r.reaction, minutesInput = r.minutes.toString(), memo = r.memo, photoUri = r.photoUri, editing = true, finished = true)) }
    }
    fun deleteRecord() {
        val r = _state.value.record ?: return
        if (!BuildConfig.MOCK_MODE || _state.value.saving || r.authorId != _state.value.authorId) return
        invalidateRecordRead()
        change(false) { it.copy(saving = true, recordsLoading = false) }
        viewModelScope.launch {
            try {
                repository.delete(r.id)
                invalidateRecordRead()
                change { it.copy(saving = false, records = it.records.filterNot { record -> record.id == r.id },
                    selectedRecordId = null, screen = Screen.RECORDS, dialog = null, recordsError = null, recordFilter = "전체",
                    draft = it.draft?.takeUnless { draft -> draft.editing && draft.id == r.id }) }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { change(false) { it.copy(saving = false, dialog = null, message = e.message ?: "삭제하지 못했어요.") } }
        }
    }
    fun back() {
        val s = _state.value
        if (s.saving) { showMessage("저장 중이에요. 잠시만 기다려 주세요."); return }
        if (s.dialog != null) { dialog(null); return }
        when (s.screen) {
            Screen.TIMER -> dialog("stop")
            Screen.REFLECTION -> dialog("draft")
            Screen.CONDITIONS -> {
                if (conditionOrigin == Screen.RECOMMENDATIONS) {
                    if (!s.recommendationsLoaded) recommend() else navigate(Screen.RECOMMENDATIONS)
                } else navigate(conditionOrigin.takeIf { it in RootScreens } ?: Screen.HOME)
            }
            Screen.RECOMMENDATIONS -> navigate(Screen.CONDITIONS)
            Screen.MEMORY -> navigate(if (s.selectedRecordId == null) Screen.RECORDS else Screen.RECORD_DETAIL)
            Screen.CONNECTION -> navigate(connectionOrigin)
            Screen.REPORT -> navigate(reportOrigin)
            Screen.PROFILE, Screen.SETTINGS -> navigate(Screen.MY)
            Screen.WITHDRAW -> navigate(Screen.SETTINGS)
            Screen.FAVORITES -> navigate(favoriteOrigin)
            Screen.PLAY_DETAIL -> if (fromFavorites) navigate(Screen.FAVORITES) else { navigate(Screen.RECOMMENDATIONS); if (s.recommendations.isEmpty()) recommend() }
            Screen.COMPLETE, Screen.RECORD_DETAIL -> navigate(Screen.RECORDS)
            else -> navigate(Screen.HOME)
        }
    }
    fun keepDraft() = navigate(Screen.HOME)

    fun discard() {
        if (_state.value.saving) return
        val draft = _state.value.draft
        val edit = draft?.editing == true
        val wasTimer = _state.value.screen == Screen.TIMER
        change { it.copy(draft = null, dialog = null, saveError = null, selectedRecordId = if (edit) draft?.id else it.selectedRecordId,
            screen = if (edit) Screen.RECORD_DETAIL else if (wasTimer) Screen.PLAY_DETAIL else Screen.RECOMMENDATIONS) }
        if (_state.value.screen == Screen.RECOMMENDATIONS && _state.value.recommendations.isEmpty()) recommend()
    }
    fun simulate(value: Simulation) {
        (repository as? MockRepository)?.simulation = value
        showMessage("다음 요청에 ‘${when(value) { Simulation.NORMAL -> "정상"; Simulation.RECOMMENDATION_ERROR -> "추천 실패"; Simulation.EMPTY_RESULTS -> "추천 없음"; Simulation.SAVE_ERROR -> "저장 실패"; Simulation.RECORDS_ERROR -> "기록 조회 실패" }}’를 적용해요.")
    }
}
