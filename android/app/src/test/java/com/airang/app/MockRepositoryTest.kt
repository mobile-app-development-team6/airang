package com.airang.app

import com.airang.app.data.*
import com.airang.app.domain.*
import kotlinx.coroutines.*
import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test

private class MemoryStorage : RecordStorage {
    var values = emptyList<ActivityRecord>()
    var failWrite = false
    override suspend fun read() = values
    override suspend fun write(records: List<ActivityRecord>) { check(!failWrite) { "Disk full" }; values = records }
}

class MockRepositoryTest {
    private fun record(id: String = "same-session") = ActivityRecord(id, "cups", "종이컵 마음 탑", System.currentTimeMillis(), 600, "즐거워요", "함께 웃었어요.")
    @Test fun concurrentAndRestartedSaveIsIdempotent() = runTest {
        val disk = MemoryStorage(); val repo = MockRepository(disk, 0)
        coroutineScope { repeat(8) { launch { repo.save(record()) } } }
        assertEquals(1, disk.values.size)
        MockRepository(disk, 0).save(record())
        assertEquals(1, disk.values.size)
    }
    @Test fun failedWriteCanRetryWithSameIdWithoutLosingExistingRecords() = runTest {
        val disk = MemoryStorage(); val repo = MockRepository(disk, 0)
        repo.save(record("existing")); disk.failWrite = true
        assertTrue(runCatching { repo.save(record()) }.isFailure)
        assertEquals(listOf("existing"), disk.values.map { it.id })
        disk.failWrite = false; repo.save(record()); assertEquals(2, disk.values.size)
    }
    @Test fun filteringNeverRelaxesAgeMaterialsOrLocation() = runTest {
        val repo = MockRepository(MemoryStorage(), 0)
        assertFalse(repo.recommend(PlayConditions(age = 3)).any { it.id == "cups" })
        assertFalse(repo.recommend(PlayConditions(materials = emptySet())).any { it.id == "cups" })
        assertTrue(repo.recommend(PlayConditions(minutes = 10, space = "실외")).isEmpty())
        assertEquals(3, repo.recommend(PlayConditions()).map { it.kind }.distinct().size)
    }
    @Test fun recentPlayChangesRanking() = runTest {
        val repo = MockRepository(MemoryStorage(), 0)
        assertEquals("cups", repo.recommend(PlayConditions()).first().id)
        repo.save(record())
        assertNotEquals("cups", repo.recommend(PlayConditions()).first().id)
    }
    @Test fun editingReplacesOneRecordAndDeletingRefreshesStore() = runTest {
        val disk = MemoryStorage(); val repo = MockRepository(disk, 0)
        val first = repo.save(record())
        repo.save(first.copy(memo = "수정한 기억"), editing = true)
        assertEquals(1, disk.values.size); assertEquals("수정한 기억", disk.values.single().memo)
        repo.delete(first.id); assertTrue(repo.records().isEmpty())
    }
    @Test fun familyMemberCannotImpersonateOrEditAnotherAuthor() = runTest {
        val disk = MemoryStorage()
        val owner = MockRepository(disk, 0, authorId = "owner")
        val member = MockRepository(disk, 0, authorId = "member")
        val original = owner.save(record().copy(authorId = "owner"))
        assertTrue(runCatching { member.save(original.copy(memo = "tampered"), editing = true) }.isFailure)
        assertTrue(runCatching { member.save(original.copy(authorId = "member"), editing = true) }.isFailure)
        assertTrue(runCatching { member.save(original) }.isFailure)
        assertTrue(runCatching { member.save(original.copy(id = "forged")) }.isFailure)
        assertTrue(runCatching { member.delete(original.id) }.isFailure)
        assertEquals(listOf(original), disk.values)
        val own = member.save(record("member-record").copy(authorId = "member"))
        member.save(own.copy(memo = "내 기록 수정"), editing = true)
        member.delete(own.id)
        assertEquals(listOf(original), disk.values)
    }
    @Test fun realModeNeverReturnsMockData() = runTest {
        assertTrue(runCatching { UnconfiguredRealRepository().recommend(PlayConditions()) }.isFailure)
    }
}
