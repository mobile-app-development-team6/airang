package com.airang.app

import android.app.Application
import android.graphics.Bitmap
import androidx.compose.runtime.*
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.lifecycle.ViewModelStore
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.data.*
import com.airang.app.domain.*
import com.airang.app.ui.*
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import java.io.File
import java.util.UUID

internal class IdentityFixture(val compose: ComposeContentTestRule, legacy: Boolean = false) {
    val application = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as Application
    val prefix = "identity_test_${UUID.randomUUID()}"
    private val names = mutableSetOf<String>()
    private fun pref(suffix: String) = "${prefix}_$suffix".also { names += it }
    val storage = LocalIdentityStorage(application, pref("identity"))
    val drafts = LocalIdentityDraftStorage(application, pref("drafts"))
    val repository = MockIdentityRepository(storage, legacy, latencyMs = 30)
    private val stores = mutableListOf<ViewModelStore>()
    private lateinit var active: MutableState<IdentityViewModel>
    private val generation = mutableIntStateOf(0)
    val model get() = active.value
    var play: AirangViewModel? = null
    private var clearFocus: (() -> Unit)? = null
    fun mount(withOutings: Boolean = false) {
        fun createOuting(family: FamilyPlayContext, play: AirangViewModel): OutingViewModel {
            val outings = MockOutingRepository(LocalOutingStorage(application, pref("outings_${family.familyId}")), family.userId, 0)
            return OutingViewModel(outings, play.repository, family)
        }
        onMain { active = mutableStateOf(newModel()) }
        compose.setContent {
            val focus = LocalFocusManager.current
            val keyboard = LocalSoftwareKeyboardController.current
            clearFocus = { focus.clearFocus(); keyboard?.hide() }
            AirangTheme {
                key(generation.intValue) {
                    AirangRoot(active.value, createOutingModel = if (withOutings) ::createOuting else null) { family ->
                        AirangViewModel(application, MockRepository(LocalRecordStorage(application, pref(family.recordsName)), latencyMs = 30, authorId = family.userId),
                            SessionStorage(application, pref(family.sessionName)), familyContext = family).also { play = it }
                    }
                }
            }
        }
    }
    private fun newModel() = IdentityViewModel(repository, drafts).also { vm -> stores += ViewModelStore().also { it.put("identity", vm) } }
    fun recreate() = compose.runOnIdle { stores.forEach { it.clear() }; active.value = newModel(); generation.intValue++ }
    fun ready() = compose.waitUntil(10_000) { model.state.value.ready }
    fun screen(id: String) = compose.waitUntil(10_000) { compose.onAllNodesWithTag("screen_$id").fetchSemanticsNodes().isNotEmpty() }
    fun text(value: String) = compose.waitUntil(10_000) { compose.onAllNodesWithText(value).fetchSemanticsNodes().isNotEmpty() }
    fun click(value: String) {
        val node = compose.onNodeWithText(value)
        try { node.performScrollTo() } catch (e: AssertionError) {
            if (!e.message.orEmpty().contains("no parent layout with a Scroll")) throw e
        }
        node.performClick()
    }
    fun input(tag: String, value: String) { compose.onNodeWithTag(tag).performScrollTo().performTextReplacement(value) }
    fun chooseBirth() {
        hideKeyboard()
        compose.onNodeWithTag("child_birth").performScrollTo().performClick()
        compose.onNodeWithText("선택 완료").performClick()
    }
    fun hideKeyboard() = compose.runOnIdle { clearFocus?.invoke() }
    fun primary() { hideKeyboard(); compose.onNodeWithTag("identity_primary").performClick(); ready() }
    fun back() { hideKeyboard(); compose.onNodeWithTag("identity_back").performClick(); ready() }
    fun signup(email: String = "new@example.com") {
        screen("AU-01");primary();screen("AU-02");click("아직 계정이 없어요 · 회원가입");screen("AU-03")
        input("signup_email",email);input("signup_password","airang-demo-2026");input("signup_confirmation","airang-demo-2026");hideKeyboard()
        listOf("adult","terms","privacy").forEach { compose.onNodeWithTag("consent_$it").performScrollTo().performClick() }
        primary();screen("OB-01")
    }
    fun childAndSupplies() {
        click("새 가족 만들기");ready();screen("OB-02")
        input("child_name","하루");chooseBirth();primary();screen("OB-03")
        compose.onNodeWithTag("supply_종이컵").performScrollTo().performClick();primary();screen("OB-04")
    }
    fun shot(id: String, top: Boolean = true) {
        hideKeyboard()
        if (top) compose.onAllNodes(hasScrollAction()).onFirst().performSemanticsAction(SemanticsActions.ScrollBy) { it(0f,-10000f) }
        compose.mainClock.advanceTimeBy(700);compose.waitForIdle()
        val file=File(application.filesDir,"issue62-screenshots/$id.png");file.parentFile!!.mkdirs()
        file.outputStream().use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG,100,it) }
    }
    fun close() { onMain { stores.forEach { it.clear() } };names.forEach(application::deleteSharedPreferences) }
}

class IdentityFlowTest {
    @get:Rule val compose=createComposeRule()
    private var fixture: IdentityFixture? = null
    private fun fixture(legacy: Boolean=false)=IdentityFixture(compose,legacy).also { fixture=it;it.mount() }
    @After fun cleanup() { fixture?.close() }

    @Test fun newFamilyFlowConnectsAllScreensAndHomeUsesSavedChildAndSupplies() {
        val f=fixture();f.screen("AU-01");f.shot("AU-01");f.primary();f.screen("AU-02");f.shot("AU-02")
        f.click("아직 계정이 없어요 · 회원가입");f.screen("AU-03");f.shot("AU-03")
        compose.onNodeWithTag("identity_primary").assertIsNotEnabled()
        f.input("signup_email","new@example.com");f.input("signup_password","airang-demo-2026");f.input("signup_confirmation","airang-demo-2026");f.hideKeyboard()
        listOf("adult","terms","privacy").forEach { compose.onNodeWithTag("consent_$it").performScrollTo().performClick() }
        f.primary();f.screen("OB-01");f.shot("OB-01")
        f.click("새 가족 만들기");f.ready();f.screen("OB-02")
        f.input("child_name","하루");f.hideKeyboard();compose.onNodeWithTag("identity_primary").assertIsNotEnabled()
        f.chooseBirth();f.shot("OB-02");f.primary();f.screen("OB-03")
        compose.onNodeWithTag("supply_종이컵").assertIsOff().performScrollTo().performClick()
        f.shot("OB-03");f.primary();f.screen("OB-04");f.shot("OB-04")
        f.click("가족 초대하기");f.screen("FM-02");f.click("초대 코드 발급");f.ready()
        assertNotNull(f.model.state.value.invite);f.click("초대 코드 복사");f.text("초대 코드를 복사했어요.")
        f.shot("FM-02");f.back();f.screen("OB-04");f.primary();f.screen("HM-01")
        f.text("하루와 함께하는 오늘")
        compose.runOnIdle { assertEquals(setOf("종이컵"),f.play!!.state.value.conditions.materials);assertEquals("하루",f.play!!.state.value.childName) }
        compose.onNodeWithTag("tab_마이").performClick();f.screen("MY-01");f.shot("MY-01")
        f.click("우리 가족");f.screen("FM-01");f.shot("FM-01")
        f.recreate();f.screen("FM-01");assertEquals("하루",f.model.state.value.data.family!!.child!!.name)
    }
    @Test fun invitationPreviewErrorsAndGrandparentReadOnlyFlow() {
        val f=fixture();f.signup("grand@example.com")
        f.input("invite_code","missing");f.primary();f.text("초대 코드를 찾을 수 없어요. 코드를 확인해주세요.")
        f.input("invite_code","AIR000");f.primary();f.text("만료된 초대예요. 가족에게 새 코드를 요청해주세요.")
        f.input("invite_code","AIR240");f.primary();f.text("참여할 가족 · 지우네")
        assertNull(f.model.state.value.data.family);f.shot("OB-01-preview");f.primary();f.screen("HM-01")
        assertEquals(FamilyRole.GRANDPARENT,f.model.state.value.data.member!!.role)
        compose.onNodeWithTag("tab_마이").performClick();f.click("우리 가족");f.screen("FM-01")
        compose.onNodeWithText("함께할 가족 초대").assertDoesNotExist();f.shot("FM-01-grandparent")
        f.click("지우 · 4세");f.screen("OB-02");compose.onNodeWithTag("child_name").assertIsNotEnabled()
        // Nothing to save for someone who cannot edit: no footer button, the top bar's arrow leads back.
        compose.onNodeWithTag("identity_primary").assertDoesNotExist()
        f.back();f.screen("FM-01")
    }
    @Test fun signupFailureRetainsInputAndProcessRestartDropsOnlyPassword() {
        val f=fixture();f.screen("AU-01");f.primary();f.click("아직 계정이 없어요 · 회원가입")
        f.input("signup_email","draft@example.com");f.input("signup_password","airang-demo-2026");f.input("signup_confirmation","airang-demo-2026");f.hideKeyboard()
        listOf("adult","terms","privacy").forEach { compose.onNodeWithTag("consent_$it").performScrollTo().performClick() }
        f.repository.failNext=IdentityOperation.AUTH;f.primary();f.screen("AU-03")
        assertEquals("draft@example.com",f.model.state.value.draft.signupEmail);assertEquals("airang-demo-2026",f.model.state.value.password)
        f.recreate();f.screen("AU-03");assertEquals("draft@example.com",f.model.state.value.draft.signupEmail)
        assertEquals("",f.model.state.value.password);compose.onNodeWithTag("identity_primary").assertIsNotEnabled()
    }
    @Test fun resetFlowStartsWithoutSuccessCardAndEnforcesCooldown() {
        val f=fixture();f.screen("AU-01");f.primary();f.click("비밀번호를 잊으셨나요?");f.screen("AU-04")
        compose.onNodeWithText("메일 발송 흐름을 확인했어요").assertDoesNotExist()
        f.input("reset_email","unknown@example.com");f.primary();f.text("메일 발송 흐름을 확인했어요")
        compose.onNodeWithTag("identity_primary").assertIsNotEnabled();f.shot("AU-04")
        f.recreate();f.screen("AU-04");compose.onNodeWithTag("identity_primary").assertIsNotEnabled()
        f.click("로그인으로 돌아가기");f.screen("AU-02")
    }
    @Test fun profileReadFailureRetryAndDraftRestoreDoNotOverwriteFamily() {
        val f=fixture(true);f.screen("HM-01");compose.onNodeWithTag("tab_마이").performClick()
        f.repository.failNext=IdentityOperation.LOAD;f.click("아이 프로필");f.text("잠시 연결이 어려워요")
        compose.onNodeWithTag("identity_primary").assertDoesNotExist()
        f.click("다시 시도");f.screen("OB-02");f.input("child_name","변경 중");f.hideKeyboard();f.recreate();f.screen("OB-02")
        assertEquals("변경 중",f.model.state.value.draft.childName);assertEquals("지우",f.model.state.value.data.family!!.child!!.name)
        f.back();f.text("변경한 내용을 나갈까요?");f.click("취소");assertEquals("변경 중",f.model.state.value.draft.childName)
        f.primary();f.screen("MY-01")
        assertEquals("변경 중", runBlocking { f.repository.load() }.family!!.child!!.name)
        compose.onNodeWithTag("tab_홈").performClick();f.text("변경 중과 함께하는 오늘")
    }
    @Test fun googleCancelDoesNotAuthenticateAndMockContinueUsesFamilySetup() {
        val f=fixture();f.screen("AU-01");f.click("Google로 계속하기");f.text("Google 로그인 · 로컬 체험");f.click("취소")
        assertNull(f.model.state.value.data.account);f.screen("AU-01")
        f.repository.failNext=IdentityOperation.AUTH
        f.click("Google로 계속하기");f.click("체험 계속하기");f.ready()
        f.text("처리하지 못했어요. 입력한 내용은 그대로예요. 다시 시도해주세요.")
        assertNull(f.model.state.value.data.account)
        f.click("체험 계속하기");f.screen("OB-01")
        assertEquals("mock-google",f.model.state.value.data.activeUserId)
    }
    @Test fun familyRecordsUseSignedInAuthorAndRemainIsolatedAcrossAccountSwitch() {
        val f=IdentityFixture(compose);fixture=f
        runBlocking {
            f.repository.register("owner@example.com","airang-demo-2026",true)
            f.repository.createFamily();f.repository.saveChild(ChildProfile("하루","2022-06"))
            f.repository.saveSupplies(setOf("종이컵"));f.repository.finishSetup()
        }
        f.mount();f.screen("HM-01")
        val owner=f.model.state.value.data.activeUserId!!
        f.click("우리에게 맞는 놀이 찾기");compose.onNodeWithTag("primary_action").performClick();f.text("이 놀이 해보기")
        f.click("이 놀이 해보기");compose.onNodeWithTag("primary_action").performClick();f.screen("PL-04")
        compose.onNodeWithTag("primary_action").performClick();f.screen("PL-05");f.click("즐거워요")
        f.input("duration_input","5");f.input("memo_input","가족별로 남기는 기록");f.hideKeyboard()
        compose.onNodeWithTag("primary_action").performClick();f.screen("PL-06")
        val record=f.play!!.state.value.record!!
        assertEquals(owner,record.authorId);assertEquals("하루",record.childName);assertEquals("보호자",record.authorName)
        f.click("전체 기록 보기");f.screen("RC-01");f.text(record.title)
        f.click(record.title);f.screen("RC-02");f.shot("RC-02-family")
        compose.onNodeWithTag("back").performClick();f.screen("RC-01");compose.onNodeWithTag("tab_마이").performClick()
        f.click("로컬 계정 전환");f.click("계정 전환");f.screen("AU-01")
        f.primary();f.input("login_email","caregiver@example.com");f.input("login_password","airang-demo-2026");f.primary();f.screen("HM-01")
        f.text("지우와 함께하는 오늘");compose.onNodeWithTag("tab_기록").performClick();f.text("첫 순간을 기다리고 있어요")
        compose.onNodeWithTag("tab_마이").performClick();f.click("로컬 계정 전환");f.click("계정 전환");f.screen("AU-01")
        f.primary();f.input("login_email","owner@example.com");f.input("login_password","airang-demo-2026");f.primary();f.screen("MY-01")
        compose.onNodeWithTag("tab_기록").performClick();f.text("종이컵 마음 탑")
        assertEquals(listOf(record.id),f.play!!.state.value.records.map { it.id })
    }

    @Test fun longChildNameKeepsHomeHeaderAndMyMenuReachable() {
        val f=fixture(true);f.screen("HM-01");compose.onNodeWithTag("tab_마이").performClick()
        f.click("아이 프로필");f.screen("OB-02")
        val name="우리사랑아이".repeat(6)
        f.input("child_name",name);f.primary();f.screen("MY-01")
        compose.onNodeWithText("아이 프로필").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("$name ›").assertIsDisplayed()
        compose.onNodeWithTag("tab_홈").performClick();f.screen("HM-01")
        compose.onNodeWithText("AIRANG").assertIsDisplayed()
        compose.onNodeWithText("$name · 4세").assertIsDisplayed()
        compose.onNodeWithContentDescription("알림").assertIsDisplayed()
        f.shot("HM-01-long-name")
    }
    @Test fun failedMaterialSaveKeepsSelectionAndSkipSavesEmpty() {
        val f=fixture();f.signup();f.click("새 가족 만들기");f.ready();f.screen("OB-02")
        f.input("child_name","하루");f.chooseBirth();f.primary();f.screen("OB-03")
        compose.onNodeWithTag("supply_블록").performScrollTo().performClick();f.repository.failNext=IdentityOperation.SUPPLIES;f.primary()
        compose.onNodeWithTag("supply_블록").assertIsOn();assertTrue(f.model.state.value.data.family!!.supplies.isEmpty())
        f.recreate();f.screen("OB-03");compose.onNodeWithTag("supply_블록").assertIsOn()
        f.click("지금은 건너뛰기");f.screen("OB-04");assertTrue(f.model.state.value.data.family!!.supplies.isEmpty())
    }
}
