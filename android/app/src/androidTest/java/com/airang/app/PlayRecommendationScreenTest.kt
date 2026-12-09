package com.airang.app

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import com.airang.app.ui.AirangTheme
import com.airang.app.ui.PlaySuggestion
import com.airang.app.ui.RecommendationContent
import com.airang.app.ui.RevealViewport
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class PlayRecommendationScreenTest {
    @get:Rule val compose = createComposeRule()

    @Test fun aPullReadsTheSameSuggestionsAndAVisibleButtonAsksForOthers() {
        var reloads = 0
        var rerolls = 0
        val plays = listOf(PlaySuggestion("cups", "종이컵 탑 쌓기", "높이 쌓아 봐요.", 10, "종이컵"),
            PlaySuggestion("hide", "숨바꼭질", "집 안에서 찾아요.", 10, "준비물 없음"))
        compose.setContent {
            AirangTheme {
                RevealViewport(Modifier.fillMaxSize()) {
                    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                        RecommendationContent("지우 · 4세 맞춤", 10, "실내", plays, false, true, null, {}, { reloads++ }, { rerolls++ }, {})
                    }
                }
            }
        }
        compose.onNodeWithTag("pull_to_refresh").performTouchInput { swipeDown() }
        compose.runOnIdle {
            assertEquals(1, reloads)
            assertEquals(0, rerolls)
        }
        compose.onNodeWithText("다시 추천").performScrollTo().assertIsDisplayed().assertIsEnabled().performClick()
        compose.runOnIdle {
            assertEquals(1, reloads)
            assertEquals(1, rerolls)
        }
    }
}
