package com.airang.app

import android.app.Application
import android.os.SystemClock
import androidx.lifecycle.ViewModelStore
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.data.*
import com.airang.app.domain.*
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import java.util.UUID
import kotlin.coroutines.Continuation
import kotlin.coroutines.resume
import kotlin.coroutines.suspendCoroutine

class PlayRecordStateTest {
    private val app get() = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as Application
    private val name = "issue7_state_${UUID.randomUUID()}"
    private val stores = mutableListOf<ViewModelStore>()
    private var now = 1_000L
    private val storage by lazy { LocalRecordStorage(app, "${name}_records") }
    private val repo by lazy { MockRepository(storage, 0) }
    private fun model(repository: AirangRepository = repo) = onMain {
        AirangViewModel(app, repository, SessionStorage(app, name), { now }, 7).also { m ->
            stores += ViewModelStore().also { it.put("model", m) }
        }
    }
    private fun await(predicate: () -> Boolean) {
        val limit = SystemClock.elapsedRealtime() + 5_000
        while (!predicate() && SystemClock.elapsedRealtime() < limit) SystemClock.sleep(10)
        assertTrue("Expected asynchronous state within 5 seconds", predicate())
    }
    @After fun cleanup() {
        onMain { stores.forEach { it.clear() } }
        app.deleteSharedPreferences(name); app.deleteSharedPreferences("${name}_records")
    }
    private fun readyDraft(m: AirangViewModel) = onMain {
        m.openPlay("cups"); m.startFresh(); now += 61_500; m.finishPlay(); m.reaction("즐거워요")
    }

    @Test fun pauseResumeAndRecreationExcludePausedTime() {
        var m = model()
        onMain { m.openPlay("cups"); m.startPlay(); now += 4_000; m.toggleTimer(); now += 90_000; m.checkpoint() }
        assertEquals(4_000L, m.state.value.draft!!.timer.accumulatedMs)
        onMain { stores.forEach { it.clear() } }; m = model()
        assertFalse(m.state.value.draft!!.timer.running)
        onMain { m.resumeDraft(); m.toggleTimer(); now += 6_000; m.finishPlay() }
        assertEquals(10_000L, m.state.value.draft!!.timer.accumulatedMs)
        assertTrue(m.state.value.draft!!.finished)
    }

    @Test fun saveGuardsRapidCallsAndPreservesExactDurationAndMetadataOnEdit() {
        val original = ActivityRecord("original", "cups", "기억해 둔 놀이 이름", 1234, 61, "즐거워요", "기존 메모",
            childName = "보존할 아이 이름", authorName = "보존할 보호자 이름")
        runBlocking { repo.save(original) }
        var m = model(); await { !m.state.value.recordsLoading }
        onMain { m.openRecord(original.id); m.editRecord(); m.memo("수정된 메모") }
        // Save immediately after recreation, before the initial list is guaranteed to have loaded.
        onMain { stores.forEach { it.clear() } }; m = model()
        onMain { m.save(); m.save(); m.save() }
        await { !m.state.value.saving && m.state.value.screen == Screen.RECORD_DETAIL }
        assertEquals(original.copy(memo = "수정된 메모"), runBlocking { storage.read().single() })
        onMain { m.openPlay("cups"); m.startFresh(); now += 61_500; m.finishPlay(); m.reaction("즐거워요"); m.save(); m.save() }
        await { m.state.value.screen == Screen.COMPLETE }
        val saved = m.state.value.record!!
        assertEquals(61L, saved.durationSeconds)
        assertEquals(2, runBlocking { storage.read().size })
    }

    @Test fun lateReadCannotEraseASavedRecordOrResurrectADeletedRecord() {
        val reads = mutableListOf<Continuation<List<ActivityRecord>>>()
        val delayed = object : AirangRepository by repo {
            override suspend fun records(): List<ActivityRecord> = suspendCoroutine { reads += it }
        }
        val m = model(delayed); await { onMain { reads.size == 1 } }
        readyDraft(m); onMain { m.save() }; await { m.state.value.screen == Screen.COMPLETE }
        val saved = m.state.value.record!!
        onMain { reads[0].resume(emptyList()) }
        InstrumentationRegistry.getInstrumentation().waitForIdleSync()
        assertEquals(listOf(saved), m.state.value.records)
        onMain { m.loadRecords() }; await { onMain { reads.size == 2 } }
        onMain { m.openRecord(saved.id); m.deleteRecord(); m.deleteRecord() }
        await { m.state.value.screen == Screen.RECORDS && !m.state.value.saving }
        onMain { reads[1].resume(listOf(saved)) }
        InstrumentationRegistry.getInstrumentation().waitForIdleSync()
        assertTrue(m.state.value.records.isEmpty())
        assertTrue(runBlocking { storage.read().isEmpty() })
    }

    @Test fun editingAnotherRecordDoesNotSilentlyDiscardAnExistingDraft() {
        val r = ActivityRecord("existing", "cups", "종이컵 마음 탑", 1234, 60, "즐거워요", "기존 기록")
        runBlocking { repo.save(r) }
        val m = model(); await { !m.state.value.recordsLoading }; readyDraft(m)
        onMain { m.memo("남겨 둘 초안") }
        val draft = m.state.value.draft
        onMain { m.openRecord(r.id); m.editRecord() }
        assertEquals("existing_edit", m.state.value.dialog)
        assertEquals(draft, m.state.value.draft)
        onMain { m.resumeDraft() }
        assertEquals(draft, m.state.value.draft)
        onMain { m.openRecord(r.id); m.editRecord(); m.replaceDraftWithRecord() }
        assertTrue(m.state.value.draft!!.editing)
        assertEquals(r.id, m.state.value.draft!!.id)
    }

    @Test fun recordsFailureKeepsStoredDataAndMissingRecordRemainsAbsent() {
        val r = ActivityRecord("existing", "cups", "종이컵 마음 탑", 1234, 60, "즐거워요", "기존 기록")
        runBlocking { repo.save(r) }
        val m = model(); await { !m.state.value.recordsLoading }
        onMain { repo.simulation = Simulation.RECORDS_ERROR; m.loadRecords() }
        await { m.state.value.recordsError != null }
        assertEquals(listOf(r), m.state.value.records)
        onMain { m.openRecord("deleted"); m.editRecord(); m.deleteRecord() }
        assertNull(m.state.value.record)
        assertEquals(listOf(r), runBlocking { storage.read() })
        onMain { m.loadRecords() }; await { !m.state.value.recordsLoading }
        assertNull(m.state.value.recordsError)
    }
}
