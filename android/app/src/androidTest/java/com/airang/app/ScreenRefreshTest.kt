package com.airang.app

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.dp
import com.airang.app.ui.AirangTheme
import com.airang.app.ui.RevealViewport
import com.airang.app.ui.ScreenRefresh
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class ScreenRefreshTest {
    @get:Rule val compose = createComposeRule()

    @Test fun refreshHonorsScrollPositionAvailabilityAndAccessibility() {
        lateinit var scroll: ScrollState
        var loading by mutableStateOf(false)
        var enabled by mutableStateOf(true)
        var requests = 0
        compose.setContent {
            AirangTheme {
                Box(Modifier.size(280.dp, 320.dp).testTag("refresh_gesture_area")) {
                    RevealViewport(Modifier.fillMaxSize()) {
                        scroll = rememberScrollState()
                        Column(Modifier.fillMaxSize().verticalScroll(scroll)) {
                            ScreenRefresh(loading = loading, enabled = enabled, onRefresh = {
                                requests++
                                loading = true
                            })
                            Spacer(Modifier.height(6000.dp))
                        }
                    }
                }
            }
        }
        fun dragDown() = compose.onNodeWithTag("refresh_gesture_area").performTouchInput {
            swipeDown(durationMillis = 650)
        }
        compose.runOnIdle { runBlocking { scroll.scrollTo(scroll.maxValue / 2) } }
        dragDown()
        compose.runOnIdle {
            assertTrue(scroll.value in 1 until scroll.maxValue / 2)
            assertEquals(0, requests)
            runBlocking { scroll.scrollTo(0) }
        }

        dragDown()
        compose.runOnIdle { assertEquals(1, requests) }
        dragDown()
        compose.runOnIdle {
            assertEquals(1, requests)
            loading = false
            enabled = false
        }
        dragDown()
        compose.runOnIdle {
            assertEquals(1, requests)
            enabled = true
        }

        val viewport = compose.onNodeWithTag("pull_to_refresh").fetchSemanticsNode()
        val refresh = viewport.config[SemanticsActions.CustomActions].single { it.label == "새로고침" }
        compose.runOnIdle {
            assertTrue(refresh.action())
            assertEquals(2, requests)
        }
    }
}
