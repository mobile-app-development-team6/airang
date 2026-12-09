package com.airang.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.graphics.asAndroidBitmap
import android.graphics.Bitmap
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.InputModeManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import com.airang.app.ui.AirangLaunch
import com.airang.app.ui.LocalAirangMotionEnabled
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class AirangLaunchTest {
    @get:Rule val compose = createComposeRule(effectContext = object : MotionDurationScale {
        override val scaleFactor = 1f
    })

    @Composable private fun Fixture(modifier: Modifier = Modifier, enabled: Boolean = true,
        onPrepare: () -> Unit = {}, onCompose: () -> Unit = {}, onClick: () -> Unit = {}) {
        CompositionLocalProvider(LocalAirangMotionEnabled provides enabled) {
            AirangLaunch(modifier) {
                SideEffect(onCompose)
                DisposableEffect(Unit) { onPrepare(); onDispose { } }
                Box(Modifier.fillMaxSize().background(Color.White).testTag("saved_destination"), contentAlignment = Alignment.Center) {
                    Button(onClick, Modifier.testTag("app_action")) { Text("저장된 놀이 이어가기") }
                }
            }
        }
    }

    private fun shot(name: String) {
        val file = File(InstrumentationRegistry.getInstrumentation().targetContext.filesDir, "issue9-screenshots/$name.png")
        file.parentFile!!.mkdirs()
        file.outputStream().use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun letterPixels(): Int {
        val pixels = compose.onNodeWithContentDescription("AIRANG").captureToImage().toPixelMap()
        var count = 0
        for (y in 0 until pixels.height) for (x in 0 until pixels.width) {
            if (pixels[x, y].red < .65f && pixels[x, y].green < .55f) count++
        }
        return count
    }

    @Test fun paintsStaggeredLettersThenShowsOneDestinationWithoutReplaying() {
        compose.mainClock.autoAdvance = false
        val restoration = compose.pausedClockRestorationTester()
        restoration.setContent { Fixture() }
        compose.mainClock.advanceTimeByFrame()
        compose.onNodeWithTag("brand_intro").assertIsDisplayed()
        compose.onNodeWithTag("app_action").assertDoesNotExist()
        val initial = letterPixels()
        compose.mainClock.advanceTimeBy(560)
        val middle = letterPixels()
        shot("opening-middle")
        compose.mainClock.advanceTimeBy(600)
        val complete = letterPixels()
        shot("opening-end")
        assertEquals("Letters begin invisible", 0, initial)
        assertTrue("The wordmark must visibly build over several frames", middle > 0 && complete > middle)
        compose.mainClock.advanceTimeBy(700)
        compose.onNodeWithTag("brand_intro").assertDoesNotExist()
        compose.onAllNodesWithTag("saved_destination").assertCountEquals(1)
        compose.onNodeWithTag("app_action").assertIsDisplayed()
        restoration.emulateSavedInstanceStateRestore()
        compose.onNodeWithTag("brand_intro").assertDoesNotExist()
        compose.onNodeWithTag("app_action").assertIsDisplayed()
    }

    @Test fun restorationDuringOpeningSkipsToSavedDestination() {
        compose.mainClock.autoAdvance = false
        val restoration = compose.pausedClockRestorationTester()
        restoration.setContent { Fixture() }
        compose.mainClock.advanceTimeBy(400)
        compose.onNodeWithTag("brand_intro").assertExists()
        restoration.emulateSavedInstanceStateRestore()
        compose.onNodeWithTag("brand_intro").assertDoesNotExist()
        compose.onNodeWithText("저장된 놀이 이어가기").assertIsDisplayed()
    }

    @Test fun preparesDestinationBeforeTransitionAndKeepsTheSameInstance() {
        compose.mainClock.autoAdvance = false
        var preparations = 0
        var compositions = 0
        compose.setContent { Fixture(onPrepare = { preparations++ }, onCompose = { compositions++ }) }
        compose.mainClock.advanceTimeByFrame()
        assertEquals("Content should be prepared before the opening starts moving", 1, preparations)
        compose.onNodeWithTag("app_action").assertDoesNotExist()
        compose.mainClock.advanceTimeBy(1200)
        assertEquals(1, preparations)
        compose.onNodeWithTag("app_action").assertDoesNotExist()
        compose.mainClock.advanceTimeBy(600)
        compose.onNodeWithTag("app_action").assertIsDisplayed()
        assertEquals("Hand-off must reuse the prepared destination", 1, preparations)
        assertEquals("Opening state must not recompose unrelated destination content", 1, compositions)
    }

    @OptIn(ExperimentalTestApi::class)
    @Test fun hiddenDestinationRejectsKeyboardFocusUntilOpeningFinishes() {
        compose.mainClock.autoAdvance = false
        val request = FocusRequester()
        lateinit var inputMode: InputModeManager
        var focused = false
        var clicks = 0
        compose.setContent {
            inputMode = LocalInputModeManager.current
            CompositionLocalProvider(LocalAirangMotionEnabled provides true) {
                AirangLaunch {
                    Button(onClick = { clicks++ }, modifier = Modifier.focusRequester(request)
                        .onFocusChanged { focused = it.isFocused }) { Text("본문 동작") }
                }
            }
        }
        compose.mainClock.advanceTimeByFrame()
        compose.runOnIdle { inputMode.requestInputMode(InputMode.Keyboard) }
        compose.mainClock.advanceTimeByFrame()
        compose.runOnIdle { assertEquals(InputMode.Keyboard, inputMode.inputMode) }
        compose.runOnIdle { request.requestFocus() }
        compose.mainClock.advanceTimeByFrame()
        assertFalse("Hidden content must reject even an explicit focus request", focused)
        compose.onRoot().performKeyInput { pressKey(Key.Tab) }
        compose.mainClock.advanceTimeByFrame()
        assertFalse("Keyboard navigation must not reach hidden content", focused)
        compose.onRoot().performKeyInput { pressKey(Key.Enter) }
        compose.mainClock.advanceTimeByFrame()
        assertEquals(0, clicks)
        compose.mainClock.advanceTimeBy(1900)
        compose.onNodeWithTag("brand_intro").assertDoesNotExist()
        compose.runOnIdle { request.requestFocus() }
        compose.mainClock.advanceTimeByFrame()
        assertTrue("Visible content must accept keyboard focus", focused)
        compose.onRoot().performKeyInput { pressKey(Key.Enter) }
        assertEquals(1, clicks)
    }

    @Test fun skipButtonOpensDestinationImmediately() {
        compose.mainClock.autoAdvance = false
        compose.setContent { Fixture() }
        compose.mainClock.advanceTimeByFrame()
        compose.onNodeWithTag("skip_intro").performClick()
        compose.mainClock.advanceTimeByFrame()
        compose.onNodeWithTag("brand_intro").assertDoesNotExist()
        compose.onNodeWithTag("app_action").assertIsDisplayed()
    }

    @Test fun handoffHidesUnderlyingActionsAndSkipTapCannotClickThrough() {
        compose.mainClock.autoAdvance = false
        var clicks = 0
        compose.setContent { Fixture { clicks++ } }
        compose.mainClock.advanceTimeBy(1470)
        compose.onNodeWithTag("brand_intro").assertExists()
        compose.onNodeWithTag("app_action").assertDoesNotExist()
        compose.onNodeWithTag("brand_intro").performTouchInput { click(center) }
        compose.mainClock.advanceTimeByFrame()
        compose.onNodeWithTag("brand_intro").assertDoesNotExist()
        assertEquals("Skipping must not tap the app below the overlay", 0, clicks)
        compose.onNodeWithTag("app_action").performClick()
        assertEquals(1, clicks)
    }

    @Test fun disabledMotionSkipsOpeningAndReenablingDoesNotReplay() {
        compose.mainClock.autoAdvance = false
        var enabled by mutableStateOf(false)
        compose.setContent { Fixture(enabled = enabled) }
        compose.onNodeWithTag("brand_intro").assertDoesNotExist()
        compose.onNodeWithTag("app_action").assertIsDisplayed()
        compose.runOnIdle { enabled = true }
        compose.mainClock.advanceTimeByFrame()
        compose.onNodeWithTag("brand_intro").assertDoesNotExist()
    }

    @Test fun disablingMotionDuringOpeningImmediatelyReleasesTheApp() {
        compose.mainClock.autoAdvance = false
        var enabled by mutableStateOf(true)
        compose.setContent { Fixture(enabled = enabled) }
        compose.mainClock.advanceTimeBy(400)
        compose.onNodeWithTag("brand_intro").assertExists()
        compose.runOnIdle { enabled = false }
        compose.mainClock.advanceTimeByFrame()
        compose.onNodeWithTag("brand_intro").assertDoesNotExist()
        compose.onNodeWithTag("app_action").assertIsDisplayed()
        compose.runOnIdle { enabled = true }
        compose.mainClock.advanceTimeByFrame()
        compose.onNodeWithTag("brand_intro").assertDoesNotExist()
    }

    @Test fun shortWindowWithLargeFontKeepsTaglineAndSkipVisible() {
        compose.mainClock.autoAdvance = false
        compose.setContent {
            val density = LocalDensity.current.density
            CompositionLocalProvider(LocalDensity provides Density(density, fontScale = 1.5f)) {
                Box(Modifier.fillMaxSize()) { Fixture(modifier = Modifier.size(640.dp, 320.dp)) }
            }
        }
        compose.mainClock.advanceTimeBy(1200)
        val layouts = mutableListOf<TextLayoutResult>()
        val tagline = compose.onNodeWithText("함께할수록, 더 가까이")
        tagline.performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(layouts) }
        assertTrue(layouts.isNotEmpty())
        val layout = layouts.first()
        assertFalse("Large-font tagline must not be clipped: size=${layout.size}, paragraph=${layout.multiParagraph.width}x${layout.multiParagraph.height}, constraints=${layout.layoutInput.constraints}", layout.hasVisualOverflow)
        val skip = compose.onNodeWithTag("skip_intro").assertIsDisplayed().fetchSemanticsNode().boundsInRoot
        assertTrue(tagline.fetchSemanticsNode().boundsInRoot.bottom <= skip.top)
        shot("opening-compact")
    }
}
