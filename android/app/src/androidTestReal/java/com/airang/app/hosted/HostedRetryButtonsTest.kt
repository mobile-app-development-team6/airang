package com.airang.app.hosted

import android.app.Application
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.ui.AirangTheme
import java.io.IOException
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

/** Pull-to-refresh is invisible. A screen whose load failed or came back empty shows a button that reads it again. */
class HostedRetryButtonsTest {
    @get:Rule val compose = createComposeRule()
    private val app = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as Application
    private val user = requestKey()
    private val family = FamilyDetails(Family("family", "가족", true), emptyList(), emptyList(), emptyList(), null)
    private var offline = true
    private var books = JSONArray()
    private val reads = java.util.concurrent.CopyOnWriteArrayList<String>()
    private val recommendationKeys = mutableListOf<String>()
    private val api = HostedApi(Transport { method, path, body, _ ->
        reads += "$method $path"
        if (offline) throw IOException("offline")
        when (path) {
            "stories?limit=20" -> json("items" to books).toString()
            "families/family/voices" -> "[]"
            "families/family/dashboard" -> """{"today":{"activityCount":2,"durationSeconds":600},"recentActivities":[]}"""
            "families/family/play-recommendations" -> {
                recommendationKeys += checkNotNull(body).getString("idempotencyKey")
                """{"items":[]}"""
            }
            else -> error("Unexpected request $method $path")
        }
    }, MemorySessions().apply { save(Tokens("a", "r", Long.MAX_VALUE)) })
    private var busy by mutableStateOf(false)
    private val run: (suspend () -> Unit) -> Unit = { action ->
        busy = true
        try { runBlocking { action() } } catch (_: IOException) { } finally { busy = false }
    }
    private val my = MyServices(api, run)

    @After fun cleanup() {
        app.deleteSharedPreferences("server-story_${user}_family")
        StoryCaptureStore.clearUser(app, user)
    }

    private fun press(label: String) {
        offline = false
        compose.onNodeWithText(label).performScrollTo().assertIsEnabled().performClick()
        compose.waitForIdle()
    }

    private fun stories(): HostedStoryFlow {
        val flow = HostedStoryFlow(app, family, user, StoryServer(api, "family"), run) {}
        compose.setContent {
            AirangTheme { Column(Modifier.verticalScroll(rememberScrollState())) { HostedStoryScreens(flow, busy, my) } }
        }
        return flow
    }

    @Test fun shelfThatFailedOrIsEmptyCanBeReadAgainWithAButton() {
        val flow = stories()
        compose.runOnIdle { flow.shelf() }
        assertNull(flow.books)
        press("다시 시도")
        assertEquals(emptyList<BookRow>(), flow.books)
        compose.onNodeWithText("아직 게시된 동화가 없어요").assertExists()
        books = JSONArray().put(json("id" to "book", "kind" to "story", "title" to "구름 동화", "description" to "하늘 이야기"))
        press("책장 다시 확인")
        compose.onNodeWithText("구름 동화").assertExists()
        compose.onNodeWithText("책장 다시 확인").assertDoesNotExist()
        compose.onNodeWithText("다시 시도").assertDoesNotExist()
        assertEquals(3, reads.count { it == "GET stories?limit=20" })
    }

    @Test fun voiceListThatFailedCanBeReadAgainWithAButton() {
        val flow = stories()
        compose.runOnIdle { flow.showVoices() }
        assertNull(flow.voices)
        compose.onNodeWithText("내 목소리 등록").assertDoesNotExist()
        press("다시 시도")
        assertEquals(emptyList<Voice>(), flow.voices)
        compose.onNodeWithText("내 목소리 등록").assertExists()
        compose.onNodeWithText("다시 시도").assertDoesNotExist()
    }

    @Test fun familyDeskThatFailedCanBeReadAgainWithAButton() {
        val desk = FamilyWorkspace(app, family, user, api, my, run) {}
        compose.setContent {
            AirangTheme { Column(Modifier.verticalScroll(rememberScrollState())) { FamilyWorkspaceScreens(desk, busy) } }
        }
        compose.waitForIdle()
        assertNull(desk.dashboard)
        press("다시 시도")
        compose.onNodeWithText("우리 가족의 오늘").assertExists()
        compose.onNodeWithText("다시 시도").assertDoesNotExist()
    }

    @Test fun deletionReceiptHasAVisibleWayToCheckItsStateAgain() {
        val vm = compose.runOnUiThread { HostedAccountModel(app, SessionVault(app), api) { _, _ -> error("Unexpected sign-in") } }
        compose.setContent {
            AirangTheme {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    DeletionStatus(vm, AccountUi(needsLoad = false, deletion = "failed"))
                }
            }
        }
        compose.onNodeWithText("정리가 지연되고 있어요").assertExists()
        compose.onNodeWithText("상태 다시 확인").assertIsDisplayed().assertIsEnabled().assertHasClickAction()
        compose.onNodeWithText("로그인으로 돌아가기").assertExists()
    }

    @Test fun pullingReadsTheSamePlaySuggestionsAndOnlyTheButtonAsksForOthers() {
        offline = false
        val store = HostedPlayDraftStore(app, user, "family")
        val flow = HostedPlayFlow(family, HostedPlayRepository(api, "family"), store, run) {}
        flow.recommend()
        flow.reloadRecommendations()
        flow.reloadRecommendations()
        assertEquals(3, recommendationKeys.size)
        assertEquals(1, recommendationKeys.toSet().size)
        flow.recommend()
        assertNotEquals(recommendationKeys[0], recommendationKeys[3])
        flow.reloadRecommendations()
        assertEquals(recommendationKeys[3], recommendationKeys[4])
        // New conditions are a new question.
        flow.filter(flow.filters.copy(minutes = if (flow.filters.minutes == 10) 20 else 10))
        flow.reloadRecommendations()
        assertEquals(3, recommendationKeys.toSet().size)
    }
}
