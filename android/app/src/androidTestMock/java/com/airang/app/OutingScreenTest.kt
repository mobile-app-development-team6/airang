package com.airang.app

import android.app.Application
import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.runtime.*
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.platform.SoftwareKeyboardController
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.data.*
import com.airang.app.domain.*
import com.airang.app.ui.*
import org.junit.*
import org.junit.Assert.*
import java.io.File
import java.util.UUID

class OutingScreenTest {
    @get:Rule val compose=createAndroidComposeRule<ComponentActivity>()
    private val app=InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as Application
    private val prefix="issue67_${UUID.randomUUID()}"
    private var store=ViewModelStore()
    private lateinit var current:MutableState<OutingViewModel>
    private lateinit var play:AirangViewModel
    private lateinit var repo:MockOutingRepository
    private val family=FamilyPlayContext(prefix,"me",ChildProfile("지우","2022-01"),"아빠",emptySet())
    private val records=MockRepository(LocalRecordStorage(app,"${prefix}_records"),0,"me")
    private var focus:FocusManager?=null;private var keyboard:SoftwareKeyboardController?=null
    private val vm get()=current.value
    private fun newModel():OutingViewModel {
        repo=MockOutingRepository(LocalOutingStorage(app,prefix),"me",10)
        return ViewModelProvider(store,object:ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST") override fun <T:ViewModel> create(modelClass:Class<T>):T=OutingViewModel(repo,records,family) as T
        })[OutingViewModel::class.java]
    }
    private val playStore=ViewModelStore()
    @Before fun setup() {
        onMain { current=mutableStateOf(newModel());play=ViewModelProvider(playStore,object:ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST") override fun <T:ViewModel> create(modelClass:Class<T>):T=AirangViewModel(app,records,SessionStorage(app,"${prefix}_session"),familyContext=family) as T
        })[AirangViewModel::class.java] }
        compose.setContent { focus=LocalFocusManager.current;keyboard=LocalSoftwareKeyboardController.current
            AirangTheme { val state by vm.state.collectAsStateWithLifecycle()
                if(state.screen!=null) OutingHost(vm, filterRecords = play::filter) { play.tab(it) } else AirangApp(play,onOutings=vm::open)
            }
        }
        waitFor { vm.state.value.ready };screen("HM-01")
    }
    @After fun cleanup() { onMain { store.clear();playStore.clear() };listOf(prefix,"${prefix}_records","${prefix}_session").forEach(app::deleteSharedPreferences) }
    private fun waitFor(test:()->Boolean)=compose.waitUntil(15_000,test)
    private fun idle()=waitFor { !vm.state.value.loading && !vm.state.value.busy }
    private fun screen(id:String) { waitFor { compose.onAllNodesWithTag("screen_$id").fetchSemanticsNodes().isNotEmpty() };idle() }
    private fun click(text:String)=compose.onNodeWithText(text).performScrollTo().performClick()
    private fun primary()=compose.onNodeWithTag("outing_primary").performClick()
    private fun hideKeyboard()=compose.runOnIdle { focus?.clearFocus();keyboard?.hide() }
    private fun shot(id:String) {
        hideKeyboard();compose.onAllNodes(hasScrollAction()).onFirst().performSemanticsAction(SemanticsActions.ScrollBy) { it(0f,-10000f) }
        compose.mainClock.advanceTimeBy(500);compose.waitForIdle()
        val file=File(app.filesDir,"issue67-screenshots/$id.png");file.parentFile!!.mkdirs()
        file.outputStream().use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG,100,it) }
    }
    private fun start() {
        click("주말 나들이")
        screen("OT-01")
        compose.onNodeWithTag("outing_primary").assertIsNotEnabled()
        compose.onNodeWithTag("outing_origin_input").performScrollTo().performTextInput("상도")
        compose.onNodeWithTag("outing_primary").assertIsNotEnabled()
        compose.onNodeWithTag("outing_origin_demo-sangdo").performScrollTo().performClick()
        compose.onNodeWithTag("outing_primary").assertIsEnabled()
    }
    private fun detail() { start();primary();screen("OT-02");click("이 장소 자세히 보기");screen("OT-03") }
    @Test fun homeToRecommendationVisitPreviewAndFamilyRecords() {
        start();shot("OT-01");primary();screen("OT-02");shot("OT-02");click("이 장소 자세히 보기");screen("OT-03");shot("OT-03")
        click("가족과 함께 찜하기");idle();primary();screen("OT-04");compose.onNodeWithTag("outing_primary").assertIsNotEnabled()
        compose.onNodeWithTag("missing_hint").assertTextEquals("우리 가족에게 어땠는지 고르면 저장할 수 있어요.")
        click("좋았어요");compose.onNodeWithTag("missing_hint").assertDoesNotExist();compose.onNodeWithTag("outing_memo").performScrollTo().performTextInput("가족만 보는 지우의 메모");hideKeyboard();shot("OT-04")
        primary();screen("SH-01");shot("SH-01")
        // Keeping the visit in the family is the main button; sharing is the smaller choice above it.
        compose.onNodeWithTag("outing_primary").assert(hasText("우리 가족만 간직할게요"))
        click("공유할 내용 고르기");screen("SH-02")
        compose.onNodeWithTag("outing_public_body").assertTextEquals("")
        compose.onNodeWithText("가족만 보는 지우의 메모").assertDoesNotExist()
        compose.onNodeWithTag("outing_public_body").performScrollTo().performTextInput("공개 미리보기 문장");hideKeyboard();shot("SH-02");primary();screen("RC-01")
        click("나들이");click("도담 어린이박물관");screen("RC-02");compose.onNodeWithText("가족만 보는 지우의 메모").assertExists();shot("RC-02-outing")
    }
    @Test fun dirtyVisitBackCanResumeOrDiscard() {
        detail()
        primary()
        screen("OT-04")
        click("좋았어요")
        compose.onNodeWithTag("outing_back").performClick()
        compose.onNodeWithText("계속 작성하기").performClick()
        assertEquals("좋았어요", vm.state.value.reader.draft?.reaction)
        compose.onNodeWithTag("outing_back").performClick()
        compose.onNodeWithText("저장하지 않고 나가기").performClick()
        screen("OT-03")
        assertNull(vm.state.value.reader.draft)
    }
    @Test fun sampleFeedHelpfulReportAndPlaceBackStack() {
        start();click("다른 부모들의 나들이 보기");screen("CM-01");shot("CM-01");click("나들이 후기 읽기");screen("CM-02");shot("CM-02")
        compose.onNodeWithTag("outing_helpful").performScrollTo().performClick();idle();compose.onNodeWithText("✓ 도움 됐어요  13").assertExists()
        click("후기 신고하기");compose.onNodeWithText("개인정보가 담겨 있어요").performClick();compose.onNodeWithText("기기에만 저장").performClick();idle()
        assertEquals(1,vm.state.value.reader.reports.size);primary();screen("OT-03");compose.onNodeWithTag("outing_back").performClick();screen("CM-02")
        compose.onNodeWithTag("outing_back").performClick();screen("CM-01");click("5–6세");idle();assertEquals(listOf("demo-review-2"),vm.state.value.reviews.map { it.id })
        click("강남구");idle();compose.onNodeWithText("조건에 맞는 후기가 없어요").assertExists();shot("CM-01-empty")
    }
    @Test fun loadingEmptyFailureAndSaveRetryKeepInput() {
        start();onMain { repo.simulation=OutingSimulation.RESULTS_ERROR };primary();screen("OT-02")
        compose.onNodeWithText("장소를 불러오지 못했어요. 조건은 그대로예요.").assertExists();shot("OT-02-error")
        onMain { repo.simulation=OutingSimulation.EMPTY_RESULTS };click("다시 시도");idle();compose.onNodeWithText("조건에 맞는 장소가 없어요").assertExists();shot("OT-02-empty")
        click("조건 바꾸기");primary();screen("OT-02");click("이 장소 자세히 보기");screen("OT-03");primary();screen("OT-04");click("괜찮아요")
        compose.onNodeWithTag("outing_memo").performScrollTo().performTextInput("오류에도 남는 메모");hideKeyboard();idle()
        waitFor { kotlinx.coroutines.runBlocking { LocalOutingStorage(app,prefix).read().readers["me"]?.draft?.memo=="오류에도 남는 메모" } }
        onMain { repo.simulation=OutingSimulation.SAVE_ERROR };primary();idle();compose.onNodeWithTag("outing_memo").assertTextEquals("오류에도 남는 메모")
        click("다시 시도");screen("SH-01")
    }
    @Test fun processStyleRecreationRestoresDraftAndSeparatePreview() {
        detail();primary();screen("OT-04");click("아쉬워요");compose.onNodeWithTag("outing_memo").performScrollTo().performTextInput("복원할 메모");hideKeyboard()
        // Recreate with the editor still open, after its autosaved checkpoint reaches disk.
        waitFor { kotlinx.coroutines.runBlocking {
            val saved = LocalOutingStorage(app, prefix).read().readers["me"]
            saved?.screen == OutingScreen.MEMORY && saved.draft?.memo == "복원할 메모"
        } }
        onMain { store.clear(); store = ViewModelStore(); current.value = newModel() }
        screen("OT-04")
        compose.onNodeWithTag("outing_memo").assertTextEquals("복원할 메모");compose.onNodeWithText("✓ 아쉬워요").assertExists();shot("draft-restored")
    }
}
