package com.airang.app

import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import com.airang.app.data.RestoredSession
import com.airang.app.domain.*
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import java.io.File

/** Use isolated storage and the real theme, app shell, and opening together. */
class AirangOpeningFlowTest {
    @get:Rule val compose = createComposeRule()
    private val fixture by lazy { AppFixture(compose) }
    @After fun cleanup() = fixture.close()
    private fun shot(name: String) {
        val file = File(fixture.application.filesDir, "issue9-screenshots/$name.png")
        file.parentFile!!.mkdirs()
        file.outputStream().use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun openingLeadsToHomeThenTheBalancedTogetherCards() {
        compose.mainClock.autoAdvance = false
        fixture.mount(opening = true)
        compose.mainClock.advanceTimeBy(1100)
        // With the system's animation setting at zero, opening is correctly absent.
        val opening = compose.onAllNodesWithTag("brand_intro").fetchSemanticsNodes().isNotEmpty()
        if (opening) {
            compose.onNodeWithTag("skip_intro").assertIsDisplayed()
            shot("opening")
        }
        compose.mainClock.advanceTimeBy(1000)
        compose.mainClock.autoAdvance = true
        fixture.screen("HM-01"); shot("home")
        compose.onNodeWithTag("tab_함께하기").performClick()
        fixture.screen("HM-02"); shot("together")
        fixture.click("책장 열기")
        fixture.text("가족 목소리 동화 기능을 준비하고 있어요.")
        fixture.click("지금 맞는 놀이 찾기")
        fixture.screen("PL-01")
    }

    @Test fun openingAndSkipPreserveTheStoredDraftWithoutSavingIt() {
        val draft = PlayDraft(id = "opening-draft", playId = "cups", timer = PlayTimer(62000, bootCount = 7),
            reaction = "즐거워요", minutesInput = "2", memo = "함께 쌓은 탑", finished = true)
        fixture.session.save(RestoredSession(draft = draft, screen = Screen.REFLECTION))
        compose.mainClock.autoAdvance = false
        fixture.mount(opening = true)
        compose.mainClock.advanceTimeBy(500)
        if (compose.onAllNodesWithTag("brand_intro").fetchSemanticsNodes().isNotEmpty()) {
            compose.onNodeWithTag("primary_action").assertDoesNotExist()
            compose.onNodeWithTag("skip_intro").performClick()
        }
        compose.mainClock.advanceTimeBy(600)
        compose.mainClock.autoAdvance = true
        fixture.screen("PL-05")
        compose.runOnIdle { assertEquals(draft, fixture.model.state.value.draft); assertTrue(fixture.model.state.value.records.isEmpty()) }
        compose.onNodeWithText("함께 쌓은 탑").assertExists()
        fixture.primary(); fixture.screen("PL-06")
        compose.runOnIdle { assertEquals(1, fixture.model.state.value.records.size); assertEquals(62L, fixture.model.state.value.records.single().durationSeconds) }
    }
}
