package com.airang.app

import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.compose.ui.test.junit4.StateRestorationTester

/**
 * StateRestorationTester toggles its children off/on via runOnIdle. With a frozen
 * frame clock those writes otherwise coalesce without ever disposing the content.
 * Advance only one frame per step; autoAdvance would finish the animation first
 * and accidentally test restoration after completion instead of midway through.
 */
fun ComposeContentTestRule.pausedClockRestorationTester(): StateRestorationTester {
    val delegate = this
    return StateRestorationTester(object : ComposeContentTestRule by delegate {
        override fun <T> runOnIdle(action: () -> T): T {
            delegate.mainClock.advanceTimeByFrame()
            return delegate.runOnIdle(action)
        }
    })
}
