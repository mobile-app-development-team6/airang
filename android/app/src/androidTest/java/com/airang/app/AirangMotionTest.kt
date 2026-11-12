package com.airang.app

import androidx.compose.foundation.background
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.dp
import com.airang.app.ui.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import kotlinx.coroutines.runBlocking
import kotlin.math.roundToInt

/** Check actual painted pixels at intermediate frames, not only animation target state. */
class AirangMotionTest {
    // Keep intermediate-frame assertions deterministic even when Gradle disables
    // system animations. Production policy is tested separately with scale = 0.
    @get:Rule val compose = createComposeRule(effectContext = object : MotionDurationScale {
        override val scaleFactor = 1f
    })
    private var scrollDistance = 0f
    private lateinit var scrollState: ScrollState

    private fun probeGreen(): Float {
        val center = compose.onNodeWithTag("probe").fetchSemanticsNode().boundsInRoot.center
        val root = compose.onNodeWithTag("canvas")
        val origin = root.fetchSemanticsNode().boundsInRoot.topLeft
        val pixels = root.captureToImage().toPixelMap()
        return pixels[(center.x - origin.x).toInt(), (center.y - origin.y).toInt()].green
    }

    @Composable private fun ScrollFixture(motionEnabled: Boolean, leadingSpace: Int = 350) {
        CompositionLocalProvider(LocalAirangMotionEnabled provides motionEnabled) {
            scrollDistance = with(LocalDensity.current) { 350.dp.toPx() }
            Box(Modifier.fillMaxSize().background(Color.White).testTag("canvas")) {
                RevealViewport(Modifier.size(240.dp, 260.dp)) {
                    scrollState = rememberScrollState()
                    Column(Modifier.fillMaxSize().verticalScroll(scrollState).testTag("scroller")) {
                        Spacer(Modifier.height(leadingSpace.dp))
                        RevealOnScroll(Modifier.testTag("probe")) {
                            Box(Modifier.fillMaxWidth().height(120.dp).background(Color.Red))
                        }
                        Spacer(Modifier.height(400.dp))
                    }
                }
            }
        }
    }

    private fun scroll(by: Float) {
        // Semantics ScrollBy animates scrolling itself. Jump deterministically so the
        // paused clock below measures the card's reveal, not an unfinished scroll.
        compose.runOnIdle { runBlocking { scrollState.scrollTo((scrollState.value + by).roundToInt()) } }
        compose.mainClock.advanceTimeByFrame()
        compose.waitForIdle()
    }

    @Test fun pageEntrancePaintsIntermediateFramesAndReducedMotionShowsFinalState() {
        compose.mainClock.autoAdvance = false
        var enabled by mutableStateOf(true)
        compose.setContent {
            CompositionLocalProvider(LocalAirangMotionEnabled provides enabled) {
                Box(Modifier.fillMaxSize().background(Color.White).testTag("canvas")) {
                    Box(Modifier.size(160.dp).screenEntrance("page").background(Color.Blue).testTag("probe"))
                }
            }
        }
        compose.mainClock.advanceTimeByFrame()
        val start = probeGreen()
        compose.mainClock.advanceTimeBy(64)
        val middle = probeGreen()
        assertTrue("Page should visibly progress", start > middle && middle > .005f)
        compose.runOnIdle { enabled = false }
        compose.mainClock.advanceTimeByFrame()
        assertTrue(probeGreen() < .02f)
        compose.runOnIdle { enabled = true }
        compose.mainClock.advanceTimeByFrame()
        assertTrue("Re-enabling motion must not hide the page", probeGreen() < .02f)
    }

    @Test fun scrollRevealsOnEntryAndSurvivesLeavingViewportAndStateRestoration() {
        compose.mainClock.autoAdvance = false
        val restoration = compose.pausedClockRestorationTester()
        restoration.setContent { ScrollFixture(true) }
        compose.onNodeWithTag("probe").assertIsNotDisplayed()
        scroll(scrollDistance)
        val start = probeGreen()
        compose.mainClock.advanceTimeBy(160)
        val middle = probeGreen()
        assertTrue("Card must fade after entering the viewport", start > middle && middle > .02f)
        scroll(-scrollDistance) // Move away before the animation completes.
        compose.mainClock.advanceTimeBy(800)
        scroll(scrollDistance)
        assertTrue("Returning to a seen card must not hide it again", probeGreen() < .02f)
        restoration.emulateSavedInstanceStateRestore()
        compose.onNodeWithTag("probe").assertIsDisplayed()
        assertTrue("Restored scroll and reveal state must agree", probeGreen() < .02f)
    }

    @Test fun disablingMotionDuringRevealShowsContentImmediatelyAndNeverHidesItAgain() {
        compose.mainClock.autoAdvance = false
        var enabled by mutableStateOf(true)
        compose.setContent { ScrollFixture(enabled) }
        scroll(scrollDistance)
        compose.mainClock.advanceTimeBy(80)
        assertTrue(probeGreen() > .02f)
        compose.runOnIdle { enabled = false }
        compose.mainClock.advanceTimeByFrame()
        assertTrue("Reduced motion must immediately show the final frame", probeGreen() < .02f)
        compose.runOnIdle { enabled = true }
        compose.mainClock.advanceTimeByFrame()
        assertTrue(probeGreen() < .02f)
        scroll(-scrollDistance)
        scroll(scrollDistance)
        assertTrue(probeGreen() < .02f)
    }
    @Test fun openingPreparesVisibleCardsWithoutReplayingThemAtHandoff() {
        compose.mainClock.autoAdvance = false
        var opening by mutableStateOf(true)
        compose.setContent {
            CompositionLocalProvider(LocalAirangOpeningVisible provides opening) { ScrollFixture(true, leadingSpace = 0) }
        }
        compose.mainClock.advanceTimeBy(64)
        assertTrue("Visible content is ready underneath the opening", probeGreen() < .02f)
        compose.runOnIdle { opening = false }
        compose.mainClock.advanceTimeByFrame()
        assertTrue("Hand-off must not restart prepared cards", probeGreen() < .02f)
    }

    @Test fun openingDoesNotConsumeTheRevealOfOffScreenCards() {
        compose.mainClock.autoAdvance = false
        var opening by mutableStateOf(true)
        compose.setContent {
            CompositionLocalProvider(LocalAirangOpeningVisible provides opening) { ScrollFixture(true) }
        }
        compose.mainClock.advanceTimeBy(1800)
        compose.runOnIdle { opening = false }
        compose.mainClock.advanceTimeByFrame()
        scroll(scrollDistance)
        assertTrue("Off-screen cards still animate on their first entry", probeGreen() > .02f)
        compose.mainClock.advanceTimeBy(600)
        assertTrue(probeGreen() < .02f)
    }

}
