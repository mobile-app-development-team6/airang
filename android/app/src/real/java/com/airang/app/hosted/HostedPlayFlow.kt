package com.airang.app.hosted

import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.airang.app.domain.PlayTimer
import com.airang.app.domain.Screen
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.time.Instant
import java.util.UUID

internal class HostedPlayFlow(
    val family: FamilyDetails,
    private val repo: HostedPlayRepository,
    private val store: HostedPlayDraftStore,
    private val request: (suspend () -> Unit) -> Unit,
    private val now: () -> Long = SystemClock::elapsedRealtime,
    private val close: () -> Unit
) {
    var draft by mutableStateOf(store.read())
        private set
    var screen by mutableStateOf(when {
        draft == null -> Screen.CONDITIONS
        draft!!.finishedAt.isEmpty() -> Screen.TIMER
        else -> Screen.REFLECTION
    })
        private set
    var filters by mutableStateOf(store.filters(family))
        private set
    private var recommendationKey = UUID.randomUUID().toString()
    var recommendations by mutableStateOf(emptyList<ServerPlay>())
        private set
    var loadedRecommendations by mutableStateOf(false)
        private set
    var kind by mutableStateOf<String?>(null)
        private set
    var lastPageMore = false
        private set
    var weekUnavailable by mutableStateOf(false)
        private set
    var weekly by mutableStateOf<String?>(null)
        private set
    var play by mutableStateOf<ServerPlay?>(null)
        private set
    var saved by mutableStateOf<ServerActivity?>(null)
        private set
    var page by mutableStateOf<ActivityPage?>(null)
        private set
    var record by mutableStateOf<ServerActivity?>(null)
        private set
    private var requestedPlay: String? = null
    private var requestedRecord: String? = null
    private var recordOrigin = Screen.RECORDS

    fun filter(value: PlayFilters) {
        if (value == filters) return
        filters = value
        store.saveFilters(value)
        recommendations = emptyList()
        loadedRecommendations = false
        recommendationKey = UUID.randomUUID().toString()
        shownKey = null
    }
    private var shownKey: String? = null
    /** Asks for a new set of suggestions. */
    fun recommend() = request { loadRecommendations(recommendationKey) }
    /** Reads the set on screen again, with the key it was made with, so an accidental pull does not swap it. */
    fun reloadRecommendations() = request { loadRecommendations(shownKey ?: recommendationKey) }
    private suspend fun loadRecommendations(key: String) {
        screen = Screen.RECOMMENDATIONS
        recommendations = repo.recommend(filters, key)
        shownKey = key
        if (key == recommendationKey) recommendationKey = UUID.randomUUID().toString()
        loadedRecommendations = true
    }
    var favoriteDetail = false
        private set
    fun detail(id: String, fromFavorite: Boolean = false) = request {
        favoriteDetail = fromFavorite
        requestedPlay = id
        screen = Screen.PLAY_DETAIL
        play = null
        play = repo.detail(id)
    }
    private fun persist(value: HostedPlayDraft, pickedPhoto: String? = null) {
        store.save(value, pickedPhoto = pickedPhoto)
        draft = value
    }
    fun resumeDraft() {
        val current = draft ?: return
        screen = if (current.finishedAt.isEmpty()) Screen.TIMER else Screen.REFLECTION
    }
    fun start() {
        val selected = play ?: return
        if (draft != null || family.children.none { it.id == filters.child }) return
        persist(HostedPlayDraft(filters.child, selected.id, selected.title,
            PlayTimer(runningSinceMs = now(), bootCount = store.boot), plannedMinutes = selected.minutes, steps = selected.steps, additionalChildren = filters.additionalChildren))
        screen = Screen.TIMER
    }
    fun step(delta: Int) {
        val d = draft ?: return
        if (d.steps.isEmpty()) return
        val current = d.step.coerceIn(d.steps.indices)
        persist(d.copy(step = (current + delta).coerceIn(d.steps.indices)))
    }
    fun toggle() {
        val d = draft ?: return
        persist(d.copy(timer = if (d.timer.running) d.timer.pause(now()) else d.timer.resume(now())))
    }
    fun checkpoint() {
        draft?.takeIf { it.timer.running }?.let { persist(it.copy(timer = it.timer.checkpoint(now()))) }
    }
    fun finish() {
        val d = draft ?: return
        persist(d.copy(timer = d.timer.pause(now()), finishedAt = Instant.now().toString()))
        screen = Screen.REFLECTION
    }
    fun reflect(reaction: String, memo: String) {
        val d = draft ?: return
        if (!d.submitted) persist(d.copy(reaction = reaction, memo = memo.take(200)))
    }
    fun minutes(value: String) {
        draft?.takeUnless { it.submitted }?.let { persist(it.copy(editedMinutes = value.filter(Char::isDigit).take(4))) }
    }
    fun photo(uri: String, fromPicker: Boolean = false) {
        val current = draft?.takeUnless { it.submitted } ?: return
        persist(current.copy(photoUri = uri, photoMediaId = ""), uri.takeIf { fromPicker })
    }
    fun submit(uploadPhoto: suspend (String, String) -> String) = request {
        val current = draft ?: return@request
        if (!current.valid) return@request
        val media = if (current.photoUri.isNotEmpty() && current.photoMediaId.isEmpty())
            uploadPhoto(current.photoUri, current.key) else current.photoMediaId
        val d = current.copy(submitted = true, photoUri = "", photoMediaId = media)
        withContext(Dispatchers.IO) { store.save(d, durable = true) }
        draft = d
        try { saved = repo.complete(d) }
        catch (e: ApiError) {
            // The record this request once made was deleted since. A new key lets the next save make a new record.
            if (e.code == "ALREADY_DELETED") persist(d.copy(submitted = false, key = java.util.UUID.randomUUID().toString()))
            else if (e.status in listOf(400, 403, 404, 409, 422)) persist(d.copy(submitted = false))
            throw e
        }
        store.clear()
        draft = null
        screen = Screen.COMPLETE
    }
    fun discard() {
        store.clear()
        draft = null
        close()
    }
    fun conditions() {
        screen = Screen.CONDITIONS
    }
    fun selectKind(selected: String?) {
        if (kind == selected) return
        kind = selected
        resetPages()
        page = null
        loadPage(false)
    }
    fun records(selectedKind: String? = kind) {
        if (kind != selectedKind) {
            resetPages()
            page = null
        }
        kind = selectedKind
        screen = Screen.RECORDS
        loadPage(false)
    }
    private val earlierCursors = mutableListOf<String?>()
    var recordPage by mutableStateOf(0)
        private set
    private var retryPrevious = false
    fun retryPage() { if (retryPrevious) previousPage() else loadPage(lastPageMore) }
    private var currentCursor: String? = null
    fun previousPage() = request {
        if (earlierCursors.isEmpty()) return@request
        retryPrevious = true
        val cursor = earlierCursors.last()
        val result = repo.activities(cursor, kind)
        earlierCursors.removeAt(earlierCursors.lastIndex)
        currentCursor = cursor
        recordPage = earlierCursors.size
        page = result
    }
    private fun resetPages() {
        earlierCursors.clear()
        currentCursor = null
        recordPage = 0
    }
    fun loadPage(more: Boolean) = request {
        retryPrevious = false
        lastPageMore = more
        val previous = page
        val next = if (more) previous?.next ?: return@request else null
        val result = repo.activities(next, kind)
        if (more) {
            earlierCursors.add(currentCursor)
            currentCursor = next
            recordPage = earlierCursors.size
        } else resetPages()
        page = result
        if (!more && (kind == null || weekly == null)) readWeekly()
    }
    private suspend fun readWeekly() {
        try {
            weekly = repo.weeklyCounts()
            weekUnavailable = false
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            if (e is ApiError && e.status in listOf(401, 403)) throw e
            weekly = null
            weekUnavailable = true
        }
    }

    fun refreshWeekly() = request { readWeekly() }

    fun updateRecord(updated: ServerActivity) {
        if (record?.id != updated.id) return
        record = updated
        if (saved?.id == updated.id) saved = updated
        page = page?.let { list -> list.copy(items = list.items.map { if (it.id == updated.id) updated else it }) }
    }

    fun deleteRecord() = request {
        repo.delete(checkNotNull(record))
        record = null
        screen = Screen.RECORDS
        resetPages()
        page = null
        lastPageMore = false
        weekly = null
        page = repo.activities(null, kind)
        readWeekly()
    }

    fun openRecord(id: String) = request {
        requestedRecord = id
        if (screen != Screen.RECORD_DETAIL) recordOrigin = screen
        screen = Screen.RECORD_DETAIL
        record = null
        record = repo.record(id)
    }
    fun retryDetail() {
        if (screen == Screen.PLAY_DETAIL) requestedPlay?.let { detail(it, favoriteDetail) }
        else if (screen == Screen.RECORD_DETAIL) requestedRecord?.let(::openRecord)
    }

    fun back() {
        when (screen) {
            Screen.RECOMMENDATIONS -> screen = Screen.CONDITIONS
            Screen.PLAY_DETAIL -> if (favoriteDetail) close() else screen = Screen.RECOMMENDATIONS
            Screen.RECORD_DETAIL -> screen = recordOrigin
            else -> { checkpoint(); close() }
        }
    }
}
