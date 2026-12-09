package com.airang.app

import android.app.Application
import android.graphics.Bitmap
import android.provider.Settings
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.lifecycle.ViewModelStore
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.data.*
import com.airang.app.domain.*
import com.airang.app.ui.*
import kotlinx.coroutines.CompletableDeferred
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import java.io.File
import java.io.IOException
import java.util.UUID

private class HomeRepository : AirangRepository by UnconfiguredRealRepository() {
    var result = CompletableDeferred<List<ActivityRecord>>()
    override suspend fun records(): List<ActivityRecord> = result.await()
}

class HomeTogetherTest {
    @get:Rule val compose = createComposeRule()
    private val application get() = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as Application
    private val names = mutableListOf<String>()
    private val stores = mutableListOf<ViewModelStore>()
    private fun preferenceName() = "issue3_test_${UUID.randomUUID()}".also { names += it }
    private fun model(repository: AirangRepository, name: String = preferenceName()): AirangViewModel =
        AirangViewModel(application, repository, SessionStorage(application, name)).also { model ->
            stores += ViewModelStore().also { it.put("test", model) }
        }
    @After fun cleanup() {
        compose.runOnIdle { stores.forEach { it.clear() } }
        names.forEach(application::deleteSharedPreferences)
    }
    private fun waitText(text: String) {
        compose.waitUntil(5_000) { compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty() }
    }
    private fun click(text: String) = compose.onNodeWithText(text).performScrollTo().performClick()
    private fun shot(name: String, screen: String) {
        compose.waitForIdle()
        val file = File(application.filesDir, "issue3-screenshots/$name.png")
        file.parentFile!!.mkdirs()
        file.outputStream().use {
            compose.onNodeWithTag("screen_$screen").captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it)
        }
    }

    @Test fun tabsAndAvailableActionsRespectTheCurrentScope() {
        val repository = HomeRepository().apply { result.complete(emptyList()) }
        val model = model(repository)
        compose.setContent { AirangTheme { AirangApp(model) } }
        waitText("오늘의 작은 놀이부터 함께 시작해볼까요?")
        shot("HM-01", "HM-01")
        click("우리에게 맞는 놀이 찾기")
        compose.onNodeWithTag("screen_PL-01").assertExists()
        compose.onNodeWithTag("back").performClick()
        compose.onNodeWithTag("tab_홈").assertIsSelected()
        compose.onNodeWithTag("tab_함께하기").performClick()
        compose.onNodeWithTag("tab_함께하기").assertIsSelected()
        compose.onNodeWithTag("tab_홈").assertIsNotSelected()
        shot("HM-02", "HM-02")
        click("책장 열기"); waitText("가족 목소리 동화 기능을 준비하고 있어요.")
        click("장소와 후기 둘러보기")
        compose.runOnIdle { assertEquals("주말 나들이 기능을 준비하고 있어요.", model.state.value.message) }
        waitText("주말 나들이 기능을 준비하고 있어요.")
        shot("HM-02-feedback", "HM-02")
        click("지금 맞는 놀이 찾기"); compose.onNodeWithTag("screen_PL-01").assertExists()
        compose.onNodeWithTag("back").performClick()
        compose.onNodeWithTag("tab_함께하기").assertIsSelected()
        compose.onNodeWithTag("tab_기록").performClick()
        compose.onNodeWithTag("tab_기록").assertIsSelected()
        waitText("첫 순간을 기다리고 있어요")
        compose.onNodeWithTag("tab_마이").performClick()
        compose.onNodeWithTag("tab_마이").assertIsSelected()
        waitText("우리 가족 공간을 준비하고 있어요")
        click("홈으로 돌아가기")
        compose.onNodeWithTag("tab_홈").assertIsSelected()
    }

    @Test fun homeShowsLoadingFailureRetryEmptyAndStoredRecords() {
        val repository = HomeRepository()
        val model = model(repository)
        compose.setContent { AirangTheme { AirangApp(model) } }
        waitText("함께한 순간을 불러오고 있어요.")
        repository.result.completeExceptionally(IOException("기록 조회 실패"))
        waitText("잠시 연결이 어려워요")
        shot("HM-01-error", "HM-01")
        repository.result = CompletableDeferred()
        click("다시 시도")
        waitText("함께한 순간을 불러오고 있어요.")
        compose.onNodeWithTag("tab_홈").assertIsSelected()
        repository.result.complete(emptyList())
        waitText("오늘의 작은 놀이부터 함께 시작해볼까요?")
        repository.result = CompletableDeferred(listOf(ActivityRecord("record-1", "cups", "종이컵 마음 탑",
            System.currentTimeMillis(), 600, "즐거워요", "함께 웃었어요.")))
        compose.runOnIdle { model.loadRecords() }
        waitText("놀이 1번"); waitText("전체 기록 1개")
        shot("HM-01-records", "HM-01")
    }

    @Test fun tabRestorationDoesNotDiscardPendingPlayData() {
        val name = preferenceName()
        val boot = Settings.Global.getInt(application.contentResolver, Settings.Global.BOOT_COUNT, 0)
        val saved = RestoredSession(conditions = PlayConditions(minutes = 20, space = "실외"),
            draft = PlayDraft(id = "draft", playId = "cups", timer = PlayTimer(3000, bootCount = boot), memo = "작성 중", finished = true),
            screen = Screen.REFLECTION, selectedPlay = "cups", recordId = "previous")
        SessionStorage(application, name).save(saved)
        val repository = HomeRepository().apply { result.complete(emptyList()) }
        val active = mutableStateOf(model(repository, name))
        compose.setContent { AirangTheme { AirangApp(active.value) } }
        compose.onNodeWithTag("screen_PL-05").assertExists()
        compose.onNodeWithTag("back").performClick(); click("나중에 이어서 작성")
        compose.onNodeWithTag("tab_홈").assertIsSelected()
        click("이어서 하기"); compose.onNodeWithTag("screen_PL-05").assertExists()
        compose.onNodeWithTag("back").performClick(); click("나중에 이어서 작성")
        compose.onNodeWithTag("tab_함께하기").performClick()
        assertEquals(saved.copy(screen = Screen.TOGETHER), SessionStorage(application, name).load(boot))
        compose.runOnIdle { active.value = model(repository, name) }
        compose.onNodeWithTag("tab_함께하기").assertIsSelected()
        assertEquals(saved.draft, active.value.state.value.draft)
    }
}
