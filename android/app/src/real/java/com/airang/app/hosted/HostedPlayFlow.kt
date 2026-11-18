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
    var filters by mutableStateOf(PlayFilters(family.children.firstOrNull()?.id.orEmpty()))
        private set
    private var recommendationKey = UUID.randomUUID().toString()
    var recommendations by mutableStateOf(emptyList<ServerPlay>())
        private set
    var play by mutableStateOf<ServerPlay?>(null)
        private set
    var saved by mutableStateOf<ServerActivity?>(null)
        private set
    var page by mutableStateOf<ActivityPage?>(null)
        private set
    var record by mutableStateOf<ServerActivity?>(null)
        private set
    private var recordOrigin = Screen.RECORDS

    fun filter(value: PlayFilters) {
        if (value == filters) return
        filters = value
        recommendationKey = UUID.randomUUID().toString()
    }
    fun recommend() = request {
        recommendations = repo.recommend(filters, recommendationKey)
        recommendationKey = UUID.randomUUID().toString()
        screen = Screen.RECOMMENDATIONS
    }
    fun detail(id: String) = request {
        play = repo.detail(id)
        screen = Screen.PLAY_DETAIL
    }
    private fun persist(value: HostedPlayDraft) {
        store.save(value)
        draft = value
    }
    fun start() {
        val selected = play ?: return
        if (draft != null) return
        persist(HostedPlayDraft(filters.child, selected.id, selected.title,
            PlayTimer(runningSinceMs = now(), bootCount = store.boot)))
        screen = Screen.TIMER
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
    fun submit() = request {
        val d = checkNotNull(draft).copy(submitted = true)
        withContext(Dispatchers.IO) { store.save(d, durable = true) }
        draft = d
        try { saved = repo.complete(d) }
        catch (e: ApiError) {
            if (e.status in listOf(400, 403, 404, 409, 422)) persist(d.copy(submitted = false))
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
    fun records() {
        screen = Screen.RECORDS
        loadPage(false)
    }
    fun loadPage(more: Boolean) = request {
        val previous = page
        val next = if (more) previous?.next ?: return@request else null
        val result = repo.activities(next)
        page = if (more && previous != null) ActivityPage((previous.items + result.items).distinctBy { it.id }, result.next) else result
    }
    fun openRecord(id: String) = request {
        record = repo.record(id)
        recordOrigin = screen
        screen = Screen.RECORD_DETAIL
    }
    fun back() {
        when (screen) {
            Screen.RECOMMENDATIONS -> screen = Screen.CONDITIONS
            Screen.PLAY_DETAIL -> screen = Screen.RECOMMENDATIONS
            Screen.RECORD_DETAIL -> screen = recordOrigin
            else -> { checkpoint(); close() }
        }
    }
}
