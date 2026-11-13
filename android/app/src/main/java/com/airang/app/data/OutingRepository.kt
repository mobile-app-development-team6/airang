package com.airang.app.data

import com.airang.app.domain.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.LocalDate

interface OutingStorage {
    suspend fun read(): OutingLibrary
    suspend fun write(library: OutingLibrary)
}
interface OutingRepository {
    suspend fun load(): OutingLibrary
    suspend fun saveReader(reader: OutingReader)
    suspend fun favorite(id: String, selected: Boolean): Set<String>
    suspend fun recommend(conditions: OutingConditions, age: Int, records: List<ActivityRecord>, today: LocalDate): List<OutingPlace>
    suspend fun place(id: String): OutingPlace?
    suspend fun feed(filter: ReviewFilter): List<OutingReview>
    suspend fun review(id: String): OutingReview?
}
enum class OutingSimulation { NORMAL, LOAD_ERROR, SAVE_ERROR, RESULTS_ERROR, EMPTY_RESULTS, DETAIL_ERROR, FEED_ERROR, EMPTY_FEED, UNAVAILABLE_REVIEW }

class MockOutingRepository(private val storage: OutingStorage, private val actor: String, private val latencyMs: Long = 250) : OutingRepository {
    private val lock = Mutex()
    var simulation = OutingSimulation.NORMAL
    private fun consume(s:OutingSimulation) = (simulation == s).also { if(it) simulation=OutingSimulation.NORMAL }
    override suspend fun load(): OutingLibrary { delay(latencyMs);check(!consume(OutingSimulation.LOAD_ERROR)) { "기기 저장 내용을 읽지 못했어요. 다시 시도해주세요." };return lock.withLock { storage.read() } }
    override suspend fun saveReader(reader:OutingReader) = lock.withLock {
        check(!consume(OutingSimulation.SAVE_ERROR)) { "기기에 저장하지 못했어요. 입력 내용은 그대로예요." }
        val all=storage.read();storage.write(all.copy(readers=all.readers+(actor to reader)))
    }
    override suspend fun favorite(id:String,selected:Boolean):Set<String> = lock.withLock {
        check(DemoOutingCatalog.all.any { it.id==id });check(!consume(OutingSimulation.SAVE_ERROR)) { "찜을 저장하지 못했어요." }
        val all=storage.read();val next=if(selected) all.favorites+id else all.favorites-id
        storage.write(all.copy(favorites=next));next
    }
    override suspend fun recommend(conditions:OutingConditions,age:Int,records:List<ActivityRecord>,today:LocalDate):List<OutingPlace> {
        delay(latencyMs);check(conditions.valid) { "출발 기준역과 이동 조건을 확인해주세요." }
        check(!consume(OutingSimulation.RESULTS_ERROR)) { "장소를 불러오지 못했어요. 조건은 그대로예요." }
        if(consume(OutingSimulation.EMPTY_RESULTS)) return emptyList()
        return OutingRules.rank(DemoOutingCatalog.all,conditions,age,records,today)
    }
    override suspend fun place(id:String):OutingPlace? { delay(latencyMs);check(!consume(OutingSimulation.DETAIL_ERROR)) { "장소 정보를 불러오지 못했어요." };return DemoOutingCatalog.all.find { it.id==id } }
    override suspend fun feed(filter:ReviewFilter):List<OutingReview> {
        delay(latencyMs);check(!consume(OutingSimulation.FEED_ERROR)) { "예시 후기를 불러오지 못했어요." };if(consume(OutingSimulation.EMPTY_FEED)) return emptyList()
        return DemoOutingCatalog.reviews.filter { it.visible && (filter.neighborhood=="전체" || it.neighborhood==filter.neighborhood) &&
            when(filter.ageBand) { "2세" -> it.age==2; "3–4세" -> it.age in 3..4; "5–6세" -> it.age in 5..6; else -> true } }
    }
    override suspend fun review(id:String):OutingReview? { delay(latencyMs);if(consume(OutingSimulation.UNAVAILABLE_REVIEW)) return null;return DemoOutingCatalog.reviews.find { it.id==id && it.visible } }
}

class UnconfiguredOutingRepository : OutingRepository {
    private fun unavailable():Nothing = error("실제 나들이 서비스 연결이 아직 설정되지 않았어요.")
    override suspend fun load():OutingLibrary=unavailable()
    override suspend fun saveReader(reader:OutingReader):Unit=unavailable()
    override suspend fun favorite(id:String,selected:Boolean):Set<String> = unavailable()
    override suspend fun recommend(conditions:OutingConditions,age:Int,records:List<ActivityRecord>,today:LocalDate):List<OutingPlace> = unavailable()
    override suspend fun place(id:String):OutingPlace?=unavailable()
    override suspend fun feed(filter:ReviewFilter):List<OutingReview> = unavailable()
    override suspend fun review(id:String):OutingReview?=unavailable()
}
