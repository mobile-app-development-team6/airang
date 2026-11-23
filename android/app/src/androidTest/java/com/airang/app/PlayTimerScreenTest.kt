package com.airang.app

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import com.airang.app.ui.AirangTheme
import com.airang.app.ui.TimerContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class PlayTimerScreenTest {
    @get:Rule val compose = createComposeRule()

    @Test fun bothStepButtonsKeepTheirPlaceAndTheMoveThatIsNotThereIsDisabled() {
        val steps = listOf("색종이 고르기", "색종이 접기", "날개 펼치기", "비행기 날리기")
        var step by mutableIntStateOf(0)
        var running by mutableStateOf(true)
        compose.setContent {
            AirangTheme {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    TimerContent("종이비행기", 10, 30L, running, steps, step, { step += it }, { running = !running })
                }
            }
        }
        fun next() = compose.onNodeWithText("다음 단계").assertIsEnabled().performScrollTo().performClick()
        fun previous() = compose.onNodeWithText("이전 단계").assertIsEnabled().performScrollTo().performClick()

        fun left(label: String) = compose.onNodeWithText(label).fetchSemanticsNode().boundsInRoot.left
        compose.onNodeWithText(steps.first()).assertExists()
        compose.onNodeWithText("이전 단계").assertIsNotEnabled()
        val previousLeft = left("이전 단계")
        val nextLeft = left("다음 단계")
        assertTrue(previousLeft < nextLeft)
        next()
        compose.onNodeWithText(steps[1]).assertExists()
        previous()
        compose.onNodeWithText(steps.first()).assertExists()

        next()
        next()
        compose.onNodeWithText(steps[2]).assertExists()
        compose.onNodeWithText("마지막 단계", substring = true).assertDoesNotExist()
        next()
        compose.onNodeWithText("4/4단계 · 마지막 단계").assertExists()
        compose.onNodeWithText(steps.last()).assertExists()
        // A second tap where "next" was must not land on "previous".
        compose.onNodeWithText("다음 단계").assertIsNotEnabled().performClick()
        compose.onNodeWithText(steps.last()).assertExists()
        assertEquals(previousLeft, left("이전 단계"), 0.5f)
        assertEquals(nextLeft, left("다음 단계"), 0.5f)
        compose.onNodeWithText("잠깐 멈추기").performScrollTo().performClick()
        compose.onNodeWithText("계속하기").assertIsEnabled().performClick()
        previous()
        compose.onNodeWithText(steps[2]).assertExists()
        compose.onNodeWithText("다음 단계").assertIsEnabled()
    }

    @Test fun singleStepAndUnguidedPlaysKeepTimerControlsWithoutStageNavigation() {
        var steps by mutableStateOf(listOf("비누 거품을 불어 봐요."))
        compose.setContent {
            AirangTheme {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    TimerContent("비눗방울", null, 0L, false, steps, 0, { error("No step to move to") }, {})
                }
            }
        }
        compose.onNodeWithText("1/1단계 · 마지막 단계").assertExists()
        compose.onNodeWithText(steps.single()).assertExists()
        compose.onNodeWithText("이전 단계").assertDoesNotExist()
        compose.onNodeWithText("다음 단계").assertDoesNotExist()
        compose.runOnIdle { steps = emptyList() }
        compose.onNodeWithText("마지막 단계", substring = true).assertDoesNotExist()
        compose.onNodeWithText("이전 단계").assertDoesNotExist()
        compose.onNodeWithText("다음 단계").assertDoesNotExist()
        compose.onNodeWithText("계속하기").assertIsEnabled()
    }
}
