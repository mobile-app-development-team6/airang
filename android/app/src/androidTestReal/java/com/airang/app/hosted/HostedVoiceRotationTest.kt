package com.airang.app.hosted

import android.content.pm.ActivityInfo
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.ui.AirangTheme
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/** A parent reads aloud for up to two minutes with the phone in hand. A tilt must not cost them the take. */
class HostedVoiceRotationTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val user = requestKey()
    private val family = FamilyDetails(Family("family", "가족", true), emptyList(), emptyList(), emptyList(), null)
    private val take = StoryWav.encode(ByteArray(StoryWav.rate * 2 * 61))
    private val transport = object : Transport, MediaTransport {
        override fun send(method: String, path: String, body: JSONObject?, bearer: String?) = if (method == "GET") "[]" else "{}"
        override fun upload(path: String, key: String, purpose: String, wav: ByteArray, bearer: String): String = error("unexpected upload")
        override fun audio(id: String, bearer: String): ByteArray = error("unexpected download")
    }
    private val api = HostedApi(transport, MemorySessions().apply { save(Tokens("access", "refresh", Long.MAX_VALUE)) })
    private val my = MyServices(api, request = { error("Unexpected favorites request") })
    // Stands in for the microphone: runs until the take is stopped or cancelled, like the real capture loop.
    private val flow = HostedStoryFlow(context, family, user, StoryServer(api, "family"), { runBlocking { it() } }) {}.also {
        it.capture = { stopping, onSeconds -> onSeconds(61); while (!stopping()) delay(20); take }
    }

    @Before fun allowMicrophone() {
        InstrumentationRegistry.getInstrumentation().uiAutomation
            .executeShellCommand("pm grant ${context.packageName} android.permission.RECORD_AUDIO").close()
        flow.showVoices()
        show()
    }

    @After fun cleanup() {
        StoryCaptureStore.clearUser(context, user)
        context.deleteSharedPreferences("server-story_${user}_family")
    }

    private fun show() {
        compose.activityRule.scenario.onActivity {
            it.setContent {
                AirangTheme {
                    // A short window: what follows the record button starts below the fold, as on a phone.
                    Column(Modifier.fillMaxWidth().height(520.dp).verticalScroll(rememberScrollState())) { HostedStoryScreens(flow, false, my) }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun startTake() {
        compose.onNodeWithText("녹음 시작").performScrollTo().performClick()
        compose.waitUntil(5_000) { flow.recorder.destination == "voice" }
        compose.onNode(hasText("녹음 마치기") and hasAnyAncestor(isDialog())).assertIsDisplayed()
    }

    private fun stored() = runBlocking { flow.captures.read("voice") }

    @Test fun aTakeGoesOnWhileTheScreenIsRebuiltAndIsSavedWhenStopped() {
        startTake()
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_LOCKED, compose.activity.requestedOrientation)

        // What a rotation does on a screen that ignores the lock: the activity is destroyed and created again.
        compose.activityRule.scenario.recreate()
        show()
        assertEquals("voice", flow.recorder.destination)
        assertNull(flow.recorder.errorFor("voice"))
        compose.onNode(hasText(StoryWav.captureProgress(61, true)) and hasAnyAncestor(isDialog())).assertIsDisplayed()

        compose.mainClock.advanceTimeBy(500)
        compose.onNode(hasText("녹음 마치기") and hasAnyAncestor(isDialog())).performClick()
        compose.waitUntil(5_000) { flow.recorder.destination == null }
        compose.waitUntil(5_000) { compose.onAllNodesWithText("내 녹음 미리 듣기").fetchSemanticsNodes().isNotEmpty() }
        compose.onNode(isDialog()).assertDoesNotExist()
        assertArrayEquals(take, stored()!!.bytes)
        // The outcome is scrolled into view: the take, its length and what can be done with it.
        compose.onNodeWithText("현재 선택 · 마이크로 녹음한 음성 · 61초").assertIsDisplayed()
        compose.onNodeWithText("내 녹음 미리 듣기").assertIsDisplayed()
        assertNotEquals(ActivityInfo.SCREEN_ORIENTATION_LOCKED, compose.activity.requestedOrientation)
    }

    @Test fun aTakeDroppedInTheBackgroundIsExplainedWhenTheParentComesBack() {
        startTake()
        compose.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        compose.waitUntil(5_000) { flow.recorder.destination == null }
        compose.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        compose.waitForIdle()
        assertNull(stored())
        assertEquals(StoryRecorder.droppedTake, flow.recorder.errorFor("voice"))
        compose.onNode(isDialog()).assertDoesNotExist()
        compose.onNodeWithText(StoryRecorder.droppedTake).assertIsDisplayed()
    }

    @Test fun aSecondTapInTheSameSpotDoesNotEndTheTakeItJustStarted() {
        compose.onNodeWithText("동화 미리 읽기").performScrollTo().performClick()
        compose.onNode(hasText("녹음 시작") and hasAnyAncestor(isDialog())).assertIsDisplayed()
        compose.mainClock.autoAdvance = false
        compose.onNode(hasText("녹음 시작") and hasAnyAncestor(isDialog())).performClick()
        compose.mainClock.advanceTimeBy(100)
        compose.onNode(hasText("녹음 마치기") and hasAnyAncestor(isDialog())).performClick()
        compose.mainClock.advanceTimeBy(100)
        assertEquals("voice", flow.recorder.destination)
        compose.mainClock.advanceTimeBy(500)
        compose.onNode(hasText("녹음 마치기") and hasAnyAncestor(isDialog())).performClick()
        compose.mainClock.autoAdvance = true
        compose.waitUntil(5_000) { flow.recorder.destination == null }
        assertArrayEquals(take, stored()!!.bytes)
    }
}
