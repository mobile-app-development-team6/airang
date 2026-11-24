package com.airang.app

import android.app.Application
import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelStore
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.data.*
import com.airang.app.domain.*
import com.airang.app.ui.*
import kotlinx.coroutines.CompletableDeferred
import org.junit.*
import org.junit.Assert.*
import java.io.File
import java.util.UUID

private class DeviceStoryAudio : StoryAudioEngine {
    @Volatile var elapsedMs = 6500L
    override var onInterrupted: (() -> Unit)? = null
    var ended: (() -> Unit)? = null
    override fun startRecording() = Unit
    override fun meter() = RecordingMeter(elapsedMs,12000,List(12) { 5000+it*1000 })
    override fun stopRecording() = RecordedClip("recorded.m4a",elapsedMs,12000,List(12) { 5000+it*1000 })
    override fun play(file: String, speed: Float, offsetMs: Int, onStarted: () -> Unit, onEnded: () -> Unit, onError: (String) -> Unit) { ended=onEnded;onStarted() }
    override fun pause() = 100
    override fun stop() = Unit
    override fun release() = Unit
}
class StoryScreenTest {
    @get:Rule val compose=createAndroidComposeRule<ComponentActivity>()
    private val app=InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as Application
    private val prefix="issue64_${UUID.randomUUID()}"
    private val store=ViewModelStore()
    private val audio=DeviceStoryAudio()
    private val voiceReady=CompletableDeferred<Unit>()
    private val family=FamilyPlayContext(prefix,"me",ChildProfile("지우","2022-01"),"아빠",emptySet())
    private lateinit var vm: StoryViewModel
    private lateinit var files: StoryFiles
    private var viewedRecord=""
    @Volatile private var failingSentence = ""
    @Before fun setup() {
        InstrumentationRegistry.getInstrumentation().uiAutomation.executeShellCommand("pm grant ${app.packageName} android.permission.RECORD_AUDIO").close()
        files=StoryFiles(app,prefix)
        onMain {
            val repo=MockStoryRepository(LocalStoryStorage(app,prefix),"me")
            val audioProvider = MockSentenceAudioProvider(app, files, repo)
            val sentences = object : SentenceAudioProvider by audioProvider {
                override suspend fun prepare(book: StoryBook, sentence: StorySentence, choice: VoiceChoice, speed: Float, cacheKey: String): String {
                    check(sentence.id != failingSentence) { "테스트 음원 준비 실패" }
                    return audioProvider.prepare(book, sentence, choice, speed, cacheKey)
                }
            }
            vm=ViewModelProvider(store,object:ViewModelProvider.Factory {
                @Suppress("UNCHECKED_CAST") override fun <T:ViewModel> create(modelClass:Class<T>):T = StoryViewModel(repo,DemoStoryCatalog,
                    sentences,object:FamilyVoiceProvider {
                        override suspend fun prepare(requestId:String,sample:RecordedClip) { voiceReady.await() }
                        override suspend fun delete(requestId:String) = Unit
                    },audio,null,MockRepository(LocalRecordStorage(app,"${prefix}_records"),0,"me"),family) as T
            })[StoryViewModel::class.java]
            vm.syncFamily(family,listOf(FamilyMember("me","아빠",FamilyRole.OWNER)))
            vm.openShelf()
        }
        compose.setContent { AirangTheme { StoryHost(vm,{}, {viewedRecord=it}) } }
        waitFor { !vm.state.value.loading }; screen("BK-01")
    }
    @After fun cleanup() { onMain { store.clear() };app.deleteSharedPreferences(prefix);app.deleteSharedPreferences("${prefix}_records");files.root.deleteRecursively() }
    private fun waitFor(test:()->Boolean)=compose.waitUntil(15_000,test)
    private fun idle()=waitFor { !vm.state.value.busy && !vm.state.value.loading }
    private fun screen(id:String) { waitFor { compose.onAllNodesWithTag("screen_$id").fetchSemanticsNodes().isNotEmpty() };idle() }
    private fun click(text:String)=compose.onNodeWithText(text).performScrollTo().performClick()
    private fun primary()=compose.onNodeWithTag("story_primary").performClick()
    private fun shot(id:String) {
        if (InstrumentationRegistry.getArguments().getString("captureStoryScreens") != "true") return
        compose.waitForIdle();compose.mainClock.advanceTimeBy(500)
        val file=File(app.filesDir,"issue64-screenshots/$id.png");file.parentFile!!.mkdirs()
        file.outputStream().use { compose.onNodeWithTag("screen_${vm.state.value.screen!!.specId}").captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG,100,it) }
    }
    @Test fun bookshelfToCastingPlayerSettingsCompletionAndSavedRecord() {
        shot("BK-01");click("가족 목소리로 읽어줘");screen("BK-02");shot("BK-02")
        click("찜하기");idle();primary();screen("BK-03");shot("BK-03")
        click("내레이터");screen("BK-04");shot("BK-04")
        click("기본 데모 음성");primary();screen("BK-03");click("모두 기본 음성으로 듣기");idle()
        primary();screen("BK-05");waitFor { vm.firstPageReady() };shot("BK-05");primary();screen("BK-07");shot("BK-07")
        click("보호자 읽기 설정");compose.onNodeWithText("보호자예요").performClick();screen("BK-08");shot("BK-08")
        click("천천히");idle();waitFor { !vm.state.value.session!!.preparing };primary();screen("BK-07")
        onMain { vm.selectLine(5) };idle();assertFalse(vm.state.value.session!!.complete)
        compose.onNodeWithTag("story_play").performScrollTo().performClick();waitFor { vm.state.value.playing }
        onMain { audio.ended!!.invoke() };screen("BK-09");shot("BK-09");primary();idle()
        compose.onNodeWithText("우리 가족 기록 보기").assertExists();primary();assertEquals(vm.state.value.session!!.id,viewedRecord)
    }
    @Test fun failedSentenceScreenReturnsToPreparedStoryAfterRetry() {
        failingSentence = "moon-3"
        click("가족 목소리로 읽어줘")
        screen("BK-02")
        primary()
        screen("BK-03")
        click("모두 기본 음성으로 듣기")
        idle()
        primary()
        screen("ER-04")
        compose.onNodeWithText("5 / 6문장 준비됨").assertExists()
        failingSentence = ""
        click("실패한 문장 다시 시도")
        screen("BK-05")
        waitFor { vm.state.value.session?.preparing == false }
        primary()
        screen("BK-07")
    }
    @Test fun directReadingRecordsOnlyAssignedSentencesAndConfirmsReplacement() {
        click("가족 목소리로 읽어줘");screen("BK-02");compose.onNodeWithText("동화 직접 읽어주기").performClick();screen("DR-01")
        click("달님 역할 내가 읽기");idle();shot("DR-01");primary();screen("DR-02")
        click("녹음 시작");waitFor { vm.state.value.recording };shot("DR-02");click("녹음 끝내기 · 확인");idle();primary();screen("DR-01")
        click("1. 오늘도 함께해서 반가워.");screen("DR-02");click("녹음 시작");click("녹음 끝내기 · 확인");idle();primary()
        compose.onNodeWithText("이 문장을 다시 저장할까요?").assertExists();compose.onNodeWithText("취소").performClick()
        assertNotNull(vm.state.value.library.recordings["me/moon/moon-2"])
    }
    @Test fun voiceConsentRecordingPreparationAndDeletionScreens() {
        onMain { vm.openVoice() };screen("VC-05");click("목소리 등록하기");screen("VC-01");shot("VC-01")
        compose.onNodeWithTag("story_primary").assertIsNotEnabled()
        click("직접 녹음한 본인의 목소리입니다.");click("목소리 준비 데모와 가족 내 사용에 동의합니다.");primary();screen("VC-02");shot("VC-02")
        click("녹음 시작")
        waitFor { vm.state.value.recording }
        // The parent holds the phone while reading: a tilt must not turn the page round under the take.
        compose.runOnIdle { assertEquals(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LOCKED, compose.activity.requestedOrientation) }
        audio.elapsedMs = 65_000
        waitFor { vm.state.value.meter.durationMs >= 65_000 }
        compose.onNodeWithText("잠이 들었답니다", substring = true).performScrollTo().assertIsDisplayed()
        assertTrue(vm.state.value.recording)
        compose.onNodeWithText("녹음 끝내기 · 확인").assertIsDisplayed().performClick()
        screen("VC-03")
        compose.runOnIdle { assertNotEquals(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LOCKED, compose.activity.requestedOrientation) }
        shot("VC-03");primary();screen("VC-04");shot("VC-04")
        onMain { voiceReady.complete(Unit) };waitFor { vm.state.value.ownVoice.status==VoiceJobState.READY };primary();screen("VC-05");shot("VC-05")
        click("목소리 삭제");screen("VC-06");shot("VC-06");click("계속 사용할게요");screen("VC-05")
        assertNotNull(vm.state.value.ownVoice.current);click("목소리 삭제");primary();screen("VC-05");assertNull(vm.state.value.ownVoice.current)
    }
    @Test fun nativePlayerDecodesBundledKoreanAudioAndCompletes() {
        val native=onMain { AndroidStoryAudio(app,files) }
        val target=files.file("native.wav");app.assets.open("story_audio/moon-2.wav").use { input -> target.outputStream().use { input.copyTo(it) } }
        var started=false;var ended=false;var error:String?=null
        try {
            onMain { native.play("native.wav",1f,0,{started=true},{ended=true},{error=it}) }
            waitFor { started || error!=null };assertNull(error);waitFor { ended || error!=null };assertNull(error);assertTrue(ended)
        } finally { onMain { native.release() } }
    }
}
