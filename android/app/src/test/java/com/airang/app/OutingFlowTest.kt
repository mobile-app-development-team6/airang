@file:OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
package com.airang.app

import androidx.lifecycle.ViewModelStore
import com.airang.app.data.*
import com.airang.app.domain.*
import kotlinx.coroutines.*
import kotlinx.coroutines.test.*
import org.junit.*
import org.junit.Assert.*
import java.time.LocalDate
import java.time.ZoneId

private class OutingMemory:OutingStorage {
    var value=OutingLibrary();var writes=0;var failAt=Int.MAX_VALUE
    override suspend fun read()=value
    override suspend fun write(library:OutingLibrary) { writes++;check(writes!=failAt) { "disk full" };value=library }
}
private class OutingRecords:RecordStorage {
    var value=emptyList<ActivityRecord>();var fail=false
    override suspend fun read()=value
    override suspend fun write(records:List<ActivityRecord>) { check(!fail) { "save failed" };value=records }
}
class OutingFlowTest {
    private val dispatcher=StandardTestDispatcher()
    private val stores=mutableListOf<ViewModelStore>()
    private val today=LocalDate.of(2026,11,13)
    private val family=FamilyPlayContext("family","me",ChildProfile("비공개아이","2022-01"),"비공개보호자",emptySet())
    @Before fun setup() { Dispatchers.setMain(dispatcher) }
    @After fun cleanup() { stores.forEach { it.clear() };Dispatchers.resetMain() }
    private fun settle()=dispatcher.scheduler.advanceUntilIdle()
    private fun model(disk:OutingMemory=OutingMemory(),records:OutingRecords=OutingRecords(),actor:String="me",repo:OutingRepository=MockOutingRepository(disk,actor,10)):OutingViewModel {
        val vm=OutingViewModel(repo,MockRepository(records,0,actor),family.copy(userId=actor),{today})
        stores+=ViewModelStore().also { it.put("vm",vm) };settle();return vm
    }
    private fun visit(vm:OutingViewModel,id:String="demo-museum") {
        vm.openPlace(id);settle();vm.beginMemory();vm.draft { it.copy(reaction="좋았어요",memo="우리 가족 비공개 메모",photoUri="content://private/family") };settle()
    }
    @Test fun catalogHasUniqueFictionalPlacesAndRecommendationFiltersBeforeDiversifying() {
        assertEquals(DemoOutingCatalog.all.size, DemoOutingCatalog.all.distinctBy { it.id }.size)
        assertTrue(DemoOutingCatalog.all.all { it.developmentOnly && it.address==null && it.hours==null && it.fee==null && it.checkedOn==null })
        val c=OutingConditions(originId="demo-sangdo",minutes=30,stroller=true)
        val results=OutingRules.rank(DemoOutingCatalog.all,c,2,emptyList(),today)
        assertTrue(results.all { it.minAge<=2 && (it.travelMinutes(c) ?: Int.MAX_VALUE)<=30 && it.stroller==true && it.space=="실내" })
        val eligibleTypes=DemoOutingCatalog.all.filter { it.minAge<=2 && (it.travelMinutes(c) ?: Int.MAX_VALUE)<=30 && it.stroller==true && it.space=="실내" }.distinctBy { it.type }.size
        assertEquals(minOf(3,eligibleTypes),results.take(3).distinctBy { it.type }.size)
    }
    @Test fun onlyASelectedDemoOriginCanSearchAndPagingSurvivesDetail() {
        val disk = OutingMemory()
        disk.value = OutingLibrary(readers = mapOf("me" to OutingReader(screen = OutingScreen.RESULTS,
            conditions = OutingConditions(originId = "예전 별칭"))))
        val vm = model(disk)
        assertEquals(OutingScreen.CONDITIONS, vm.state.value.screen)
        vm.editOrigin("없는역")
        vm.search(); settle()
        assertEquals(OutingScreen.CONDITIONS, vm.state.value.screen)
        assertTrue(vm.state.value.places.isEmpty())
        vm.editOrigin("상도역")
        vm.search(); settle()
        assertEquals(OutingScreen.CONDITIONS, vm.state.value.screen)
        val origin = OutingConditions.demoOrigins.first()
        vm.selectOrigin(origin)
        vm.conditions { it.copy(minutes = 90, stroller = false, space = "무관") }
        settle()
        assertEquals(origin.id, disk.value.readers.getValue("me").conditions.originId)
        vm.search(); settle()
        val first = vm.state.value.visiblePlaces
        assertEquals(3, first.size)
        vm.changePage(1)
        val second = vm.state.value.visiblePlaces
        assertTrue(first.none { it in second })
        assertTrue(second.isNotEmpty() && second.all { it.travelMinutes(vm.state.value.reader.conditions)!! <= 90 })
        vm.openPlace(second.first().id); settle()
        vm.back(); settle()
        assertEquals(second, vm.state.value.visiblePlaces)
        vm.search(); settle()
        assertEquals(0, vm.state.value.page)
    }
    @Test fun ruralOriginAndModeChangeTheTimeFilteredResults() {
        val conditions = OutingConditions(originId = "demo-pyeongchang", minutes = 30, space = "무관")
        fun ids(mode: OutingTravelMode) = OutingRules.rank(DemoOutingCatalog.all,
            conditions.copy(mode = mode), 4, emptyList(), today).map { it.id }.toSet()
        assertEquals(setOf("demo-pyeongchang-library", "demo-pyeongchang-park"), ids(OutingTravelMode.TRANSIT))
        assertEquals(setOf("demo-pyeongchang-library", "demo-pyeongchang-park", "demo-pyeongchang-museum"), ids(OutingTravelMode.CAR))
        assertTrue(ids(OutingTravelMode.WALK).isEmpty())
    }
    @Test fun onlyLastFiftySixVisitDaysAndNegativeReactionAffectRanking() {
        val places=DemoOutingCatalog.all.filter { it.type=="박물관" }.take(2)
        fun record(p:OutingPlace,days:Long,reaction:String)=ActivityRecord("$days",p.id,p.title,today.minusDays(days).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli(),0,reaction,"",kind="나들이",placeId=p.id)
        val c=OutingConditions(originId="demo-sangdo",minutes=90,stroller=false)
        assertEquals(places[0].id,OutingRules.rank(places,c,4,listOf(record(places[0],56,"아쉬워요")),today).first().id)
        assertEquals(places[1].id,OutingRules.rank(places,c,4,listOf(record(places[0],55,"좋았어요")),today).first().id)
        assertEquals(places[1].id,OutingRules.rank(places,c,4,listOf(record(places[0],1,"아쉬워요"),record(places[1],1,"좋았어요")),today).first().id)
    }
    @Test fun browsingAndFavoritingNeverCreateVisitAndFavoritesSurviveRecreation() {
        val disk=OutingMemory();val records=OutingRecords();val vm=model(disk,records)
        vm.open();vm.selectOrigin(OutingConditions.demoOrigins.first());vm.search();settle();vm.openPlace("demo-museum");settle();vm.favorite();settle()
        assertTrue(records.value.isEmpty());val restored=model(disk,records);assertTrue("demo-museum" in restored.state.value.favorites)
        restored.search(true);settle();assertEquals(listOf("demo-museum"),restored.state.value.places.map { it.id })
    }
    @Test fun duplicateSubmissionSavesOnePrivateVisitWithoutInventedDuration() {
        val records=OutingRecords();val vm=model(records=records);visit(vm)
        vm.saveMemory();vm.saveMemory();settle();vm.saveMemory();settle()
        val saved=records.value.single();assertEquals("나들이",saved.kind);assertEquals(0L,saved.durationSeconds)
        assertEquals(today.toString(),saved.visitedOn);assertEquals("demo-museum",saved.placeId);assertEquals("me",saved.authorId)
        assertEquals(OutingScreen.SAVED,vm.state.value.screen)
    }
    @Test fun partialCommitFailureRetriesSameIdAfterProcessRecreation() {
        val disk=OutingMemory();val records=OutingRecords();val vm=model(disk,records);visit(vm)
        disk.failAt=disk.writes+2 // record committed, saved-status persistence fails
        vm.saveMemory();settle();assertEquals(1,records.value.size);assertEquals(OutingScreen.MEMORY,vm.state.value.screen)
        val id=records.value.single().id;stores.forEach { it.clear() }
        val restored=model(disk,records);assertEquals(id,restored.state.value.reader.draft!!.id)
        restored.draft { it.copy(memo="저장 후 재시도 중 변경") };restored.saveMemory();settle()
        assertEquals(id,records.value.single().id);assertEquals(records.value.single().memo,restored.state.value.reader.draft!!.memo)
        assertEquals(OutingScreen.SAVED,restored.state.value.screen)
    }
    @Test fun failedRecordSavePreservesPhotoMemoAndDateForRetry() {
        val disk=OutingMemory();val records=OutingRecords();val vm=model(disk,records);visit(vm);records.fail=true
        val draft=vm.state.value.reader.draft;vm.saveMemory();settle();assertEquals(draft,vm.state.value.reader.draft);assertNotNull(vm.state.value.error)
        records.fail=false;vm.retry();settle();assertEquals(draft!!.memo,records.value.single().memo)
    }
    @Test fun invalidReactionAndFutureDateCannotSave() {
        val records=OutingRecords();val vm=model(records=records);visit(vm)
        vm.draft { it.copy(visitedOn=today.plusDays(1).toString()) };vm.saveMemory();settle();assertTrue(records.value.isEmpty())
        vm.draft { it.copy(visitedOn=today.toString(),reaction="") };vm.saveMemory();settle();assertTrue(records.value.isEmpty())
        assertNotNull(OutingDraft(placeId="a",visitedOn="2026-02-31",reaction="좋았어요").error(today))
    }
    @Test fun publicPreviewStartsWithAllowlistAndNeverCopiesPrivateMemoPhotoOrFamilyIdentity() {
        val records=OutingRecords();val vm=model(records=records);visit(vm);vm.saveMemory();settle();vm.openPreview();settle()
        val preview=vm.state.value.reader.preview!!;assertEquals("",preview.body);assertEquals("",preview.photoUri);assertFalse(preview.photoConfirmed)
        assertFalse(preview.toString().contains("비공개"));assertFalse(preview.toString().contains("content://private"))
        vm.preview { it.copy(body="별도 공개 문장",photoUri="content://chosen",photoConfirmed=true) };settle()
        assertEquals("우리 가족 비공개 메모",records.value.single().memo);assertEquals("content://private/family",records.value.single().photoUri)
    }
    @Test fun leavingAnEditedVisitRequiresConfirmationAndDiscardSurvivesReload() {
        val disk = OutingMemory()
        val vm = model(disk)
        visit(vm)
        vm.back()
        assertEquals("discardMemory", vm.state.value.dialog)
        vm.dismiss()
        assertEquals("우리 가족 비공개 메모", vm.state.value.reader.draft!!.memo)
        vm.back()
        vm.discardMemory()
        settle()
        val restored = model(disk)
        assertNull(restored.state.value.reader.draft)
        assertEquals(OutingScreen.PLACE, restored.state.value.screen)
        restored.beginMemory()
        restored.back()
        assertNull(restored.state.value.dialog)
        assertEquals(OutingScreen.PLACE, restored.state.value.screen)
    }
    @Test fun draftsArePerPlaceAndPerMemberWhileFamilyFavoritesAreShared() {
        val disk=OutingMemory();val vm=model(disk);visit(vm);val id=vm.state.value.reader.draft!!.id
        vm.openPlace("demo-library");settle();vm.beginMemory();settle();assertNotEquals(id,vm.state.value.reader.draft!!.id)
        vm.favorite();settle();val other=model(disk,actor="other");assertTrue(other.state.value.reader.drafts.isEmpty());assertTrue("demo-library" in other.state.value.favorites)
        visit(other);other.draft { it.copy(memo="다른 사람의 메모") };settle()
        val original=model(disk);original.openPlace("demo-museum");settle();original.beginMemory();settle()
        assertEquals(id,original.state.value.reader.draft!!.id);assertEquals("우리 가족 비공개 메모",original.state.value.reader.draft!!.memo)
    }
    @Test fun nextVisitGetsNewSubmissionButOldPreviewIsKept() {
        val vm=model();visit(vm);val first=vm.state.value.reader.draft!!.id;vm.saveMemory();settle();vm.openPreview();settle()
        vm.openPlace("demo-museum");settle();vm.beginMemory();settle();assertNotEquals(first,vm.state.value.reader.draft!!.id)
        assertTrue(vm.state.value.reader.previews.containsKey(first))
    }
    @Test fun newestFilterWinsAndHiddenReviewNeverAppears() {
        val vm=model();vm.openFeed();vm.filter { ReviewFilter("5–6세","동작구") };settle()
        assertEquals(listOf("demo-review-2"),vm.state.value.reviews.map { it.id });vm.openReview("demo-hidden");settle();assertNull(vm.state.value.review)
    }
    @Test fun failedFilterDoesNotDisplayResultsFromPreviousFilter() {
        val disk=OutingMemory();val repo=MockOutingRepository(disk,"me",0);val vm=model(disk,repo=repo)
        vm.openFeed();settle();assertTrue(vm.state.value.reviews.isNotEmpty())
        repo.simulation=OutingSimulation.FEED_ERROR;vm.filter { ReviewFilter("5–6세","동작구") };settle()
        assertNotNull(vm.state.value.error);assertTrue(vm.state.value.reviews.isEmpty())
        assertEquals(ReviewFilter("5–6세","동작구"),vm.state.value.reader.filter)
        vm.retry();settle();assertEquals(listOf("demo-review-2"),vm.state.value.reviews.map { it.id })
    }
    @Test fun helpfulToggleAndDuplicateReportRemainLocalAndPersistent() {
        val disk=OutingMemory();val vm=model(disk);vm.openReview("demo-review-1");settle();vm.helpful();vm.helpful();settle()
        assertEquals(setOf("demo-review-1"),vm.state.value.reader.helpful);vm.helpful();settle();assertTrue(vm.state.value.reader.helpful.isEmpty())
        vm.reportReason(OutingViewModel.reportReasons.first());settle();vm.submitReport();vm.submitReport();settle();vm.submitReport();settle()
        assertEquals(1,vm.state.value.reader.reports.size);assertTrue(vm.state.value.message!!.contains("실제 신고는 전송되지"))
        val restored=model(disk);assertEquals(vm.state.value.reader.reports,restored.state.value.reader.reports)
    }
    @Test fun failedInitialLoadCannotOverwriteStoreAndCanRecover() {
        val disk=OutingMemory();val repo=MockOutingRepository(disk,"me",0);repo.simulation=OutingSimulation.LOAD_ERROR
        val vm=model(disk,repo=repo);vm.conditions { it.copy(originId="demo-seoul") };settle()
        assertFalse(vm.state.value.ready);assertEquals(0,disk.writes);vm.open();settle();assertTrue(vm.state.value.ready);assertEquals(OutingScreen.CONDITIONS,vm.state.value.screen)
    }
    @Test fun failedDraftCheckpointRetryClearsErrorWithoutDiscardingInput() {
        val disk=OutingMemory();val vm=model(disk);visit(vm);disk.failAt=disk.writes+1
        vm.draft { it.copy(memo="유지할 초안") };settle();assertNotNull(vm.state.value.error)
        vm.retry();settle();assertNull(vm.state.value.error)
        assertEquals("유지할 초안",disk.value.readers.getValue("me").draft!!.memo)
    }
    @Test fun emptyAndFailedResultsKeepConditionsAndRealProviderFailsClosed()=runTest(dispatcher) {
        val disk=OutingMemory();val repo=MockOutingRepository(disk,"me",0);val vm=model(disk,repo=repo)
        vm.conditions { it.copy(originId="demo-gangnam",minutes=90) };repo.simulation=OutingSimulation.RESULTS_ERROR;vm.search();settle()
        assertNotNull(vm.state.value.error);assertEquals("demo-gangnam",vm.state.value.reader.conditions.originId)
        repo.simulation=OutingSimulation.EMPTY_RESULTS;vm.retry();settle();assertTrue(vm.state.value.places.isEmpty());assertNull(vm.state.value.error)
        assertTrue(runCatching { UnconfiguredOutingRepository().load() }.isFailure)
    }
}
