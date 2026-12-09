package com.airang.app.hosted

import android.view.View
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.junit4.createComposeRule
import com.airang.app.ui.KeepScreenOn
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class KeepScreenOnTest {
    @get:Rule val compose = createComposeRule()

    @Test fun screenIsHeldWhileRecordingOrPlayingAndReleasedAfterItsShortTail() {
        var active by mutableStateOf(false)
        lateinit var view: View
        compose.setContent {
            view = LocalView.current
            KeepScreenOn(active, lingerMillis = 400)
        }
        compose.runOnIdle { assertFalse(view.keepScreenOn) }
        active = true
        compose.runOnIdle { assertTrue(view.keepScreenOn) }
        // The gap between two sentences is shorter than the tail: the screen must not drop in between.
        compose.mainClock.autoAdvance = false
        active = false
        compose.mainClock.advanceTimeBy(200)
        compose.runOnUiThread { assertTrue(view.keepScreenOn) }
        active = true
        compose.mainClock.advanceTimeBy(600)
        compose.runOnUiThread { assertTrue(view.keepScreenOn) }
        // Once it really stops, the hold ends after the tail.
        active = false
        compose.mainClock.advanceTimeBy(1_000)
        compose.runOnUiThread { assertFalse(view.keepScreenOn) }
    }

    @Test fun leavingTheScreenReleasesTheHold() {
        var shown by mutableStateOf(true)
        lateinit var view: View
        compose.setContent {
            view = LocalView.current
            if (shown) KeepScreenOn(true)
        }
        compose.runOnIdle { assertTrue(view.keepScreenOn) }
        shown = false
        compose.runOnIdle { assertFalse(view.keepScreenOn) }
    }
}
