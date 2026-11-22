package com.airang.app

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import com.airang.app.data.Simulation
import com.airang.app.domain.*
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class PlayRecordFlowTest {
    @get:Rule val compose = createComposeRule()
    private val f by lazy { AppFixture(compose) }
    @After fun cleanup() = f.close()

    @Test fun fullFlowSaveRetryRestorationEditAndDelete() {
        f.mount(); f.text("오늘의 작은 놀이부터 함께 시작해볼까요?")
        compose.onNodeWithTag("tab_기록").performClick(); f.text("첫 순간을 기다리고 있어요")
        compose.onNodeWithTag("tab_함께하기").performClick()
        f.click("지금 맞는 놀이 찾기"); f.screen("PL-01"); f.shot()
        f.primary(); f.text("이 놀이 해보기"); f.shot()
        f.click("이 놀이 해보기"); f.screen("PL-03"); f.shot()
        f.primary(); f.screen("PL-04")
        compose.runOnIdle { f.now += 62_500; f.model.checkpoint() }
        compose.onNodeWithTag("toggle_timer").performScrollTo().performClick()
        compose.onNodeWithTag("timer_value").assertTextEquals("01:02")
        compose.runOnIdle { f.now += 90_000; f.model.checkpoint() }
        compose.onNodeWithTag("timer_value").assertTextEquals("01:02")
        f.recreate(); f.screen("PL-04")
        compose.onNodeWithTag("timer_value").assertTextEquals("01:02"); f.shot()
        val steps = checkNotNull(PlayCatalog.find(f.model.state.value.draft!!.playId)).steps
        repeat(steps.lastIndex) { f.click("다음 단계") }
        compose.onNodeWithText("다음 단계").assertDoesNotExist()
        compose.onNodeWithText("놀이 마치고 기록").assertIsEnabled().performClick()
        f.screen("PL-05")
        compose.onNodeWithTag("primary_action").assertIsNotEnabled()
        f.click("즐거워요")
        compose.onNodeWithTag("duration_input").performScrollTo().performTextReplacement("10")
        compose.onNodeWithTag("memo_input").performScrollTo().performClick().performTextInput("컵이 무너져도 깔깔 웃었어요.")
        compose.onNodeWithTag("primary_action").assertIsDisplayed()
        f.hideKeyboard(); f.shot()
        compose.runOnIdle { f.repository.simulation = Simulation.SAVE_ERROR }
        f.primary(); f.waitFor { f.model.state.value.saveError != null }
        compose.onNodeWithTag("memo_input").assertTextContains("컵이 무너져도 깔깔 웃었어요.")
        compose.onNodeWithTag("save_error").performScrollTo(); f.shot("PL-05-save-error", top = false)
        val draftId = f.model.state.value.draft!!.id
        f.recreate(); f.screen("PL-05")
        assertEquals(draftId, f.model.state.value.draft!!.id)
        compose.onNodeWithTag("memo_input").assertTextContains("컵이 무너져도 깔깔 웃었어요.")
        compose.onNodeWithTag("primary_action").performTouchInput { doubleClick() }
        f.screen("PL-06"); f.shot()
        assertEquals(1, runBlocking { f.storage.read().size })
        compose.runOnIdle { f.model.filter("동화") }
        compose.onNodeWithTag("primary_action").assertTextEquals("전체 기록 보기").assertIsDisplayed().performClick()
        f.screen("RC-01"); f.text("종이컵 마음 탑")
        compose.onNodeWithText("✓ 전체").assertIsSelected()
        f.click("종이컵 마음 탑"); f.screen("RC-02"); f.shot()
        f.click("기록 수정"); f.screen("PL-05")
        compose.onNodeWithTag("memo_input").performScrollTo().performTextReplacement("다시 함께 쌓았어요.")
        f.hideKeyboard(); f.primary(); f.screen("RC-02")
        f.recreate(); f.text("다시 함께 쌓았어요.")
        assertEquals(1, runBlocking { f.storage.read().size })
        compose.onNodeWithTag("back").performClick(); f.screen("RC-01"); f.shot()
        f.click("동화"); f.text("아직 동화 기록이 없어요")
        f.click("전체 기록 보기")
        compose.onNodeWithTag("tab_홈").performClick(); f.text("놀이 1번")
        compose.onNodeWithTag("tab_기록").performClick(); f.click("종이컵 마음 탑")
        f.click("기록 삭제"); f.click("기록 남겨두기")
        assertEquals(1, runBlocking { f.storage.read().size })
        f.click("기록 삭제"); f.click("삭제하기")
        f.text("첫 순간을 기다리고 있어요")
        assertTrue(runBlocking { f.storage.read().isEmpty() })
        compose.onNodeWithTag("tab_홈").performClick(); f.text("놀이 0번")
    }

    @Test fun recommendationsKeepConditionsAndPreviousResultsAcrossFailures() {
        f.mount(); f.click("우리에게 맞는 놀이 찾기")
        compose.runOnIdle { f.repository.simulation = Simulation.RECOMMENDATION_ERROR }
        f.primary(); f.text("잠시 연결이 어려워요")
        f.click("다시 시도"); f.text("이 놀이 해보기")
        val previous = f.model.state.value.recommendations
        compose.runOnIdle { f.repository.simulation = Simulation.RECOMMENDATION_ERROR }
        compose.onNodeWithTag("refresh_recommendations").performScrollTo().performClick()
        f.text("잠시 연결이 어려워요")
        assertEquals(previous, f.model.state.value.recommendations)
        compose.runOnIdle { f.repository.simulation = Simulation.EMPTY_RESULTS }
        f.click("다시 시도"); f.text("조건에 맞는 놀이가 없어요"); f.shot("PL-02-empty")
        f.click("조건 바꾸기"); f.click("20분"); f.click("실외")
        f.click("우리 집 준비물"); f.click("종이컵"); f.click("선택 완료")
        f.recreate(); f.screen("PL-01")
        compose.onNodeWithText("✓ 20분").assertExists(); compose.onNodeWithText("✓ 실외").assertExists()
        assertFalse("종이컵" in f.model.state.value.conditions.materials)
        compose.onNodeWithTag("back").performClick()
        f.text("나뭇잎 색깔 산책")
        f.click("이 놀이 해보기"); compose.onNodeWithTag("back").performClick()
        f.text("나뭇잎 색깔 산책")
    }

    @Test fun draftExitCanKeepResumeOrDiscardAndPhotosStayOptional() {
        f.mount(); f.click("우리에게 맞는 놀이 찾기"); f.primary(); f.text("이 놀이 해보기")
        f.click("이 놀이 해보기"); f.primary(); f.screen("PL-04")
        compose.onNodeWithTag("back").performClick(); f.click("계속 놀이하기")
        f.primary(); f.screen("PL-05"); f.click("즐거워요")
        compose.onNodeWithTag("duration_input").performScrollTo().performTextReplacement("0")
        compose.onNodeWithTag("primary_action").assertIsNotEnabled()
        compose.onNodeWithTag("duration_input").performTextReplacement("1")
        compose.onNodeWithTag("memo_input").performScrollTo().performTextInput("나중에 이어 쓸 내용")
        f.hideKeyboard()
        val photo = f.testImage()
        compose.runOnIdle { f.model.photo(photo.toURI().toString()) }
        f.waitFor { compose.onAllNodesWithContentDescription("기록에 첨부한 사진").fetchSemanticsNodes().isNotEmpty() }
        compose.runOnIdle { f.model.photo("content://missing.provider/missing-photo") }
        f.text("사진을 불러올 수 없어요. 기록 내용은 그대로 남아 있어요.")
        compose.onNodeWithTag("primary_action").assertIsEnabled()
        f.click("사진 빼기")
        compose.onNodeWithTag("duration_input").performScrollTo().performTextReplacement("")
        f.hideKeyboard()
        compose.onNodeWithTag("back").performClick(); f.click("나중에 이어서 작성")
        f.screen("HM-01"); f.recreate(); f.click("이어서 하기"); f.screen("PL-05")
        compose.onNodeWithTag("memo_input").assertTextContains("나중에 이어 쓸 내용")
        compose.onNodeWithTag("back").performClick(); f.click("계속 작성하기")
        assertNotNull(f.model.state.value.draft)
        compose.onNodeWithTag("back").performClick(); f.click("저장하지 않고 나가기")
        f.screen("PL-02"); assertNull(f.model.state.value.draft)
        assertTrue(runBlocking { f.storage.read().isEmpty() })
    }
}
