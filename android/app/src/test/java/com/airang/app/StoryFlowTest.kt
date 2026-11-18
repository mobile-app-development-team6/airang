@file:OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
package com.airang.app

import androidx.lifecycle.ViewModelStore
import com.airang.app.data.*
import com.airang.app.domain.*
import kotlinx.coroutines.*
import kotlinx.coroutines.test.*
import org.junit.*
import org.junit.Assert.*

private class StoryMemory : StoryStorage {
    var value = StoryLibrary(); var fail = false
    override suspend fun read() = value
    override suspend fun write(value: StoryLibrary) { check(!fail) { "disk full" }; this.value = value }
}
private class StoryRecords : RecordStorage {
    var value = emptyList<ActivityRecord>(); override suspend fun read() = value
    override suspend fun write(records: List<ActivityRecord>) { value = records }
}
private class DemoSentences : SentenceAudioProvider {
    val requests = mutableListOf<String>(); var fail = false; var failId = ""; var active = 0; var maxActive = 0
    override suspend fun prepare(book: StoryBook, sentence: StorySentence, choice: VoiceChoice, speed: Float, cacheKey: String): String {
        requests += sentence.id; active++; maxActive = maxOf(active,maxActive)
        try { delay(10); check(!fail && sentence.id != failId) { "failure" }; return "$cacheKey.wav" } finally { active-- }
    }
    override fun exists(file: String) = file.endsWith(".wav")
}
private class FakeStoryAudio : StoryAudioEngine {
    override var onInterrupted: (() -> Unit)? = null
    var end: (() -> Unit)? = null; var starts = 0; var offset = 0; var released = false
    override fun startRecording() { starts++ }
    override fun meter() = RecordingMeter(6_000, 2_000, List(12) { 2000 })
    override fun stopRecording() = RecordedClip("sample.m4a",6_000,2000,List(12) { 2000 })
    override fun play(file: String, speed: Float, offsetMs: Int, onStarted: () -> Unit, onEnded: () -> Unit, onError: (String) -> Unit) { offset=offsetMs; end=onEnded; onStarted() }
    override fun pause() = 123
    override fun stop() { end=null }
    override fun release() { released=true }
}

class StoryFlowTest {
    private val dispatcher=StandardTestDispatcher()
    private val stores=mutableListOf<ViewModelStore>()
    private val family=FamilyPlayContext("test-family","me",ChildProfile("아이","2022-01"),"아빠",emptySet())
    private val members=listOf(FamilyMember("me","아빠",FamilyRole.OWNER),FamilyMember("other","엄마",FamilyRole.PARENT))
    private var now=1_000L
    @Before fun setup() { Dispatchers.setMain(dispatcher) }
    @After fun cleanup() { stores.forEach { it.clear() }; Dispatchers.resetMain() }
    private fun settle() { dispatcher.scheduler.advanceTimeBy(2_000); dispatcher.scheduler.runCurrent() }
    private fun model(disk: StoryMemory=StoryMemory(), audio: FakeStoryAudio=FakeStoryAudio(), records: StoryRecords=StoryRecords(), provider: DemoSentences=DemoSentences()): StoryViewModel {
        val vm=StoryViewModel(MockStoryRepository(disk,"me"),DemoStoryCatalog,provider,MockFamilyVoiceProvider(),audio,null,
            MockRepository(records,0,"me"),family,{now})
        stores+=ViewModelStore().also { it.put("vm",vm) }; vm.syncFamily(family,members); settle(); return vm
    }
    private fun ready(vm: StoryViewModel) { vm.openBook("moon"); settle(); vm.useBasicForAll(); settle(); vm.prepare(); settle(); vm.show(StoryScreen.PLAYER) }
    @Test fun lastPageVisitIsNotCompletionAndOnlyPlaybackEndCanSave() {
        val audio=FakeStoryAudio(); val records=StoryRecords();val vm=model(audio=audio,records=records);ready(vm)
        vm.selectLine(5);settle();assertFalse(vm.state.value.session!!.complete)
        vm.saveCompletion();settle();assertTrue(records.value.isEmpty())
        vm.togglePlay();now+=3200;audio.end!!.invoke();settle()
        assertEquals(StoryScreen.COMPLETE,vm.state.value.screen);assertTrue(vm.state.value.session!!.complete)
        vm.saveCompletion();vm.saveCompletion();settle();vm.saveCompletion();settle()
        assertEquals(1,records.value.size);assertEquals("동화",records.value.single().kind);assertEquals(3L,records.value.single().durationSeconds)
    }
    @Test fun pauseBackgroundAndResumeExcludeIdleTimeAndRestoreOffset() {
        val audio=FakeStoryAudio();val disk=StoryMemory();val vm=model(disk,audio);ready(vm)
        vm.togglePlay();now+=2000;vm.background();settle();now+=20000
        assertEquals(2000L,vm.state.value.session!!.elapsedMs)
        vm.togglePlay();assertEquals(123,audio.offset);now+=1000;vm.pause();settle()
        assertEquals(3000L,vm.state.value.session!!.elapsedMs)
        stores.forEach { it.clear() };val restored=model(disk);assertEquals(3000L,restored.state.value.session!!.elapsedMs);assertFalse(restored.state.value.playing);assertEquals(StoryScreen.PLAYER,restored.state.value.screen)
    }
    @Test fun failedSaveKeepsCompletedRoundAndRetryIsIdempotent() {
        val audio=FakeStoryAudio();val records=StoryRecords();val disk=StoryMemory();val vm=model(disk,audio,records);ready(vm)
        vm.selectLine(5);settle();vm.togglePlay();audio.end!!.invoke();settle();disk.fail=true
        vm.saveCompletion();settle();assertEquals(1,records.value.size);assertNotNull(vm.state.value.error)
        disk.fail=false;vm.saveCompletion();settle();assertEquals(1,records.value.size);assertTrue(vm.state.value.session!!.saved)
    }
    @Test fun previewDoesNotChangeRoleSelection() {
        val vm=model();ready(vm);vm.chooseRole("moon");val before=vm.state.value.session!!.casting
        vm.previewChoice(VoiceChoice());settle();assertEquals(before,vm.state.value.session!!.casting)
        vm.choose(VoiceChoice(VoiceKind.DIRECT,"me","direct-v1"));vm.back();assertEquals(before,vm.state.value.session!!.casting)
    }
    @Test fun directReadingNeedsNoVoiceProfileAndCannotOverwriteWithoutConfirmation() {
        val vm=model();vm.openBook("moon");settle();vm.openLines();vm.assignMyRole("moon");settle()
        assertEquals(2,vm.ownLines().size);assertNull(vm.state.value.library.voices["me"])
        vm.openLine("moon-2");vm.startRecording();vm.stopRecording();settle();vm.requestUseRecording();settle()
        assertEquals(StoryScreen.LINES,vm.state.value.screen)
        vm.openLine("moon-2");vm.startRecording();vm.stopRecording();settle();vm.requestUseRecording()
        assertEquals("replace",vm.state.value.dialog);vm.dismiss();assertNotNull(vm.state.value.library.recordings["me/moon/moon-2"])
    }
    @Test fun consentIsExplicitAndVoiceJobPromotesOnlyAfterReady() {
        val vm=model();vm.openVoice();vm.consent();vm.acceptConsent();settle();assertEquals(0L,vm.state.value.ownVoice.consentAt)
        vm.consentSelf(true);vm.consentFamily(true);vm.acceptConsent();settle();vm.startRecording();vm.stopRecording();settle()
        assertEquals(StoryScreen.REVIEW,vm.state.value.screen);vm.requestVoice();dispatcher.scheduler.runCurrent()
        assertEquals(VoiceJobState.PROCESSING,vm.state.value.ownVoice.status);assertNull(vm.state.value.ownVoice.current)
        settle();assertEquals(VoiceJobState.READY,vm.state.value.ownVoice.status);assertNotNull(vm.state.value.ownVoice.current)
        vm.deleteVoice();settle();assertNull(vm.state.value.library.voices["me"])
    }
    @Test fun replayCreatesNewRoundAndKeepsCasting() {
        val vm=model();ready(vm);val before=vm.state.value.session!!;vm.replay();settle()
        assertNotEquals(before.id,vm.state.value.session!!.id);assertEquals(before.casting,vm.state.value.session!!.casting)
    }
    @Test fun preparingRestoresSameRequestAndCacheAfterProcessDeath() = runTest(dispatcher) {
        val disk=StoryMemory(); val b=DemoStoryCatalog.all.first();val reading=ReadingSession(bookId=b.id,jobId="stable-job",preparing=true,casting=b.roles.associate { it.id to VoiceChoice() })
        disk.value=StoryLibrary(readers=mapOf("me" to ReaderLibrary(readings=mapOf(b.id to reading))))
        val provider=DemoSentences();val vm=model(disk,provider=provider)
        assertEquals("stable-job",vm.state.value.session!!.jobId);assertEquals(6,vm.state.value.session!!.prepared.size)
        vm.prepare();settle();assertEquals(6,provider.requests.size)
    }
    @Test fun failedSentenceRetriesAreBoundedAndFallbackIsExplicit() {
        val provider=DemoSentences().apply { fail=true };val vm=model(provider=provider)
        vm.openBook("moon");settle();vm.useBasicForAll();settle();vm.prepare();settle()
        assertEquals(18,provider.requests.size);assertFalse(vm.firstPageReady());assertFalse(vm.state.value.session!!.preparing)
        vm.prepare();settle();assertEquals(18,provider.requests.size)
        provider.fail=false;vm.fallback();settle();assertTrue(vm.firstPageReady());assertTrue(vm.state.value.session!!.prepared.values.all { it.fallback })
    }
    @Test fun userRetryRegeneratesOnlyFailedSentencesAndRecentBookFollowsPlayback() {
        val provider = DemoSentences().apply { failId = "moon-3" }
        val disk = StoryMemory()
        val vm = model(disk = disk, provider = provider)
        ready(vm)
        assertTrue(vm.state.value.session!!.prepared.getValue("moon-3").error != null)
        val before = provider.requests.size
        provider.failId = ""
        vm.retryFailedSentences()
        vm.retryFailedSentences()
        settle()
        assertEquals(listOf("moon-3"), provider.requests.drop(before))
        assertEquals("", vm.state.value.reader.lastPlayedBook)
        vm.togglePlay()
        settle()
        vm.openBook("rabbit")
        settle()
        assertEquals("moon", model(disk).state.value.reader.lastPlayedBook)
    }
    @Test fun firstPagePriorityConcurrencyAndCacheIdentity() = runTest(dispatcher) {
        val provider=DemoSentences();val b=DemoStoryCatalog.all.first();val s=ReadingSession(bookId=b.id,casting=b.roles.associate { it.id to VoiceChoice() })
        StoryPreparation(provider).run(b,s) { _, _ -> }
        assertEquals(listOf("moon-1","moon-2"),provider.requests.take(2));assertTrue(provider.maxActive<=3)
        val line=b.sentences.first();assertNotEquals(StoryRules.cacheKey(b,line,VoiceChoice(),1f),StoryRules.cacheKey(b,line,VoiceChoice(),.8f))
        assertNotEquals(StoryRules.cacheKey(b,line,VoiceChoice(VoiceKind.FAMILY,"me","v1"),1f),StoryRules.cacheKey(b,line,VoiceChoice(VoiceKind.FAMILY,"me","v2"),1f))
    }
    @Test fun deletingOwnVoiceInvalidatesAllReadersButKeepsOtherProfilesAndDirectRecordings() = runTest(dispatcher) {
        val disk=StoryMemory();val clip=RecordedClip("a.m4a",6000,900);val r=MockStoryRepository(disk,"me")
        val cast=mapOf("moon" to VoiceChoice(VoiceKind.FAMILY,"me","v1"),"star" to VoiceChoice(VoiceKind.DIRECT,"me","direct-v1"))
        disk.value=StoryLibrary(voices=mapOf("me" to VoiceProfile("me",clip,"v1",status=VoiceJobState.DELETING),"other" to VoiceProfile("other",clip,"other")),
            readers=mapOf("other" to ReaderLibrary(readings=mapOf("moon" to ReadingSession(bookId="moon",casting=cast)))),recordings=mapOf("me/moon/moon-4" to clip))
        r.finishVoiceDeletion();assertNull(disk.value.voices["me"]);assertNotNull(disk.value.voices["other"])
        val reading=disk.value.readers.getValue("other").readings.getValue("moon")
        assertNull(reading.casting["moon"]);assertEquals(VoiceKind.DIRECT,reading.casting["star"]!!.kind);assertEquals(1,disk.value.recordings.size)
    }
    @Test fun repositoryRejectsChangingAnotherOwnerAndRecordingOthersRole() = runTest(dispatcher) {
        val repo=MockStoryRepository(StoryMemory(),"me")
        assertTrue(runCatching { repo.voice { it.copy(ownerId="other") } }.isFailure)
        val b=DemoStoryCatalog.all.first()
        assertTrue(runCatching { repo.recording(b,b.sentences.first(),RecordedClip("x.m4a",6000,500)) }.isFailure)
    }
    @Test fun replacementKeepsOldVoiceUntilReadyThenInvalidatesOldCasting() = runTest(dispatcher) {
        val disk=StoryMemory();val repo=MockStoryRepository(disk,"me");val clip=RecordedClip("old.m4a",6000,800)
        disk.value=StoryLibrary(voices=mapOf("me" to VoiceProfile("me",clip,"old")),readers=mapOf("other" to ReaderLibrary(readings=mapOf("moon" to ReadingSession(bookId="moon",casting=mapOf("moon" to VoiceChoice(VoiceKind.FAMILY,"me","old")))))))
        repo.voice { it.copy(draft=clip.copy(file="new.m4a"),status=VoiceJobState.PROCESSING) }
        assertTrue(disk.value.voices.getValue("me").selectable);assertNotNull(disk.value.readers.getValue("other").readings.getValue("moon").casting["moon"])
        repo.voice { it.copy(current=it.draft,version="new",status=VoiceJobState.READY) }
        assertNull(disk.value.readers.getValue("other").readings.getValue("moon").casting["moon"])
        assertEquals(setOf("old.m4a","new.m4a"),disk.value.voices.getValue("me").ownedFiles)
    }
    @Test fun restoringLastCastingDiscardsUnpreparedRoleEdits() {
        val vm=model();ready(vm);vm.chooseRole("moon");vm.choose(VoiceChoice(VoiceKind.DIRECT,"me","direct-v1"));vm.confirmChoice();settle()
        assertEquals(VoiceKind.DIRECT,vm.state.value.session!!.casting.getValue("moon").kind)
        vm.restoreCasting();settle();assertEquals(VoiceKind.BASIC,vm.state.value.session!!.casting.getValue("moon").kind)
    }
    @Test fun failedRecordingMetadataSaveKeepsRawClipForRetry() {
        val disk=StoryMemory();val vm=model(disk);vm.openVoice();vm.consent();vm.consentSelf(true);vm.consentFamily(true);vm.acceptConsent();settle()
        vm.startRecording();disk.fail=true;vm.stopRecording();settle()
        assertNotNull(vm.state.value.clip);assertNotNull(vm.state.value.error);assertEquals("sample.m4a",vm.state.value.clip!!.file)
        disk.fail=false;vm.retry();settle();assertEquals(StoryScreen.REVIEW,vm.state.value.screen);assertNotNull(vm.state.value.ownVoice.draft)
    }
    @Test fun cachedVoiceFilesRemainTrackedAfterReplacingCasting() = runTest(dispatcher) {
        val disk=StoryMemory();val repo=MockStoryRepository(disk,"me")
        repo.voice { it.copy(current=RecordedClip("sample.m4a",6000,800),version="v1") }
        repo.reader { it.copy(readings=mapOf("moon" to ReadingSession(bookId="moon",prepared=mapOf("moon-1" to PreparedSentence("cache","cache.wav",voiceOwnerId="me"))))) }
        repo.reader { it.copy(readings=emptyMap()) }
        assertEquals(setOf("sample.m4a","cache.wav"),disk.value.voices.getValue("me").ownedFiles)
    }
    @Test fun qualityDoesNotPassSilenceOrShortClipAndRealModeFailsClosed() = runTest(dispatcher) {
        assertNotNull(RecordedClip("x.m4a",500,3000).issue(1000));assertNotNull(RecordedClip("x.m4a",10000,0).issue(5000))
        assertTrue(runCatching { UnconfiguredStoryRepository().load() }.isFailure)
    }
}
