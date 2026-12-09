package com.airang.app.data

import com.airang.app.domain.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

interface RecordStorage {
    suspend fun read(): List<ActivityRecord>
    suspend fun write(records: List<ActivityRecord>)
}

interface AirangRepository {
    suspend fun recommend(conditions: PlayConditions, variation: Int = 0): List<Play>
    suspend fun records(): List<ActivityRecord>
    suspend fun save(record: ActivityRecord, editing: Boolean = false): ActivityRecord
    suspend fun delete(id: String)
}

enum class Simulation { NORMAL, RECOMMENDATION_ERROR, EMPTY_RESULTS, SAVE_ERROR, RECORDS_ERROR }

class MockRepository(private val storage: RecordStorage, private val latencyMs: Long = 450, private val authorId: String = "mock-parent") : AirangRepository {
    private val mutex = Mutex()
    var simulation: Simulation = Simulation.NORMAL
    private fun consume(value: Simulation): Boolean = (simulation == value).also { if (it) simulation = Simulation.NORMAL }

    override suspend fun recommend(conditions: PlayConditions, variation: Int): List<Play> {
        delay(latencyMs)
        check(!consume(Simulation.RECOMMENDATION_ERROR)) { "놀이를 불러오지 못했어요. 선택한 조건은 그대로예요." }
        if (consume(Simulation.EMPTY_RESULTS)) return emptyList()
        val recent = storage.read().filter { it.createdAt >= System.currentTimeMillis() - 7 * 86_400_000L }
        return PlayCatalog.all.filter {
            conditions.age in it.minAge..it.maxAge && it.minutes <= conditions.minutes &&
                it.space == conditions.space && conditions.materials.containsAll(it.requiredMaterials)
        }.sortedBy { play ->
            val history = recent.filter { it.playId == play.id }
            history.size * 10 + history.count { it.reaction == "아쉬워요" } * 5 +
                (if (conditions.mood != "보통" && play.mood != conditions.mood) 3 else 0) +
                ((PlayCatalog.all.indexOf(play) + variation) % PlayCatalog.all.size)
        }.distinctBy { it.kind }.take(3)
    }

    override suspend fun records(): List<ActivityRecord> {
        delay(latencyMs)
        check(!consume(Simulation.RECORDS_ERROR)) { "기록을 불러오지 못했어요. 다시 시도해 주세요." }
        return mutex.withLock { storage.read().sortedByDescending { it.createdAt } }
    }

    override suspend fun save(record: ActivityRecord, editing: Boolean): ActivityRecord = mutex.withLock {
        delay(latencyMs)
        check(!consume(Simulation.SAVE_ERROR)) { "저장하지 못했어요. 입력한 내용은 그대로 남아 있어요." }
        val existing = storage.read()
        val previous = existing.find { it.id == record.id }
        check(record.authorId == authorId && (previous == null || previous.authorId == authorId)) { "작성자만 저장·수정할 수 있어요." }
        if (previous != null && !editing) return@withLock previous // persisted idempotency key
        check(!editing || previous != null) { "이 기록은 이미 삭제되었어요." }
        check(!editing || previous?.authorId == record.authorId) { "작성자만 수정할 수 있어요." }
        storage.write((existing.filterNot { it.id == record.id } + record).sortedByDescending { it.createdAt })
        record
    }

    override suspend fun delete(id: String) = mutex.withLock {
        val existing = storage.read()
        check(existing.find { it.id == id }?.authorId == authorId) { "작성자만 삭제할 수 있어요." }
        storage.write(existing.filterNot { it.id == id })
    }
}

/** The real flavor deliberately fails closed; it never silently supplies demo family data. */
class UnconfiguredRealRepository : AirangRepository {
    private fun unavailable(): Nothing = error("실제 서비스 연결이 아직 설정되지 않았어요.")
    override suspend fun recommend(conditions: PlayConditions, variation: Int): List<Play> = unavailable()
    override suspend fun records(): List<ActivityRecord> = unavailable()
    override suspend fun save(record: ActivityRecord, editing: Boolean): ActivityRecord = unavailable()
    override suspend fun delete(id: String): Unit = unavailable()
}
