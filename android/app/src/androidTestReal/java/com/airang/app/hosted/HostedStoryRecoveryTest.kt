package com.airang.app.hosted

import android.content.Context
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.ui.AirangTheme
import java.io.IOException
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class HostedStoryRecoveryTest {
    @get:Rule val compose = createComposeRule()
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val user = requestKey()
    private val prefsName = "server-story_${user}_family"
    private val prefs = context.getSharedPreferences(prefsName, Context.MODE_PRIVATE)
    private val family = FamilyDetails(Family("family", "가족", true), emptyList(),
        listOf(Child("child", "아이", "2022-01-01")), emptyList(), null)

    private fun api(transport: Transport) = HostedApi(transport, MemorySessions().apply {
        save(Tokens("access", "refresh", Long.MAX_VALUE))
    })
    private fun flow(api: HostedApi) = HostedStoryFlow(context, family, user, StoryServer(api, "family"),
        request = { runBlocking { it() } }, close = {})

    @After fun cleanup() { context.deleteSharedPreferences(prefsName) }

    @Test fun reopeningSavedBookRestoresListenButtonInReaderWithoutGeneratingAgain() {
        check(prefs.edit().putString("job/book", "saved").commit())
        val statusReads = AtomicInteger()
        val api = api(Transport { method, path, _, _ ->
            when ("$method $path") {
                "GET users/me/favorites?limit=50&kind=story" -> """{"items":[],"nextCursor":null}"""
                "GET stories/book" -> """{"id":"book","title":"동화","description":"책","roles":[],"sentences":[{"sentenceId":"line","roleId":"role","position":0,"text":"첫 문장"}]}"""
                "GET families/family/stories/book/casting" -> """{"version":0,"assignments":[]}"""
                "GET families/family/stories/book/recordings" -> "[]"
                "POST families/family/stories/book/reading-sessions" -> """{"id":"session","position":0,"elapsedSeconds":0,"version":1}"""
                "GET story-jobs/saved" -> if (statusReads.incrementAndGet() == 1)
                    """{"id":"saved","state":"running","audioReady":false,"simulated":false,"sentences":[]}"""
                else """{"id":"saved","state":"completed","audioReady":true,"simulated":false,"sentences":[{"sentenceId":"line","audioUrl":"https://example.invalid/audio"}]}"""
                else -> error("Unexpected request: $method $path")
            }
        })
        val flow = flow(api)
        flow.open("book")
        val my = MyServices(api, request = flow.request)
        compose.setContent {
            AirangTheme {
                Column(Modifier.verticalScroll(rememberScrollState())) { HostedStoryScreens(flow, false, my) }
            }
        }
        compose.waitUntil(10_000) { statusReads.get() >= 1 }
        compose.onNodeWithText("동화 읽기").performScrollTo().performClick()
        compose.waitUntil(10_000) {
            compose.onAllNodesWithText("가족 목소리 듣기").fetchSemanticsNodes().isNotEmpty()
        }
        compose.onNodeWithText("가족 목소리 듣기").assertIsEnabled()
        compose.runOnIdle {
            assertFalse(flow.needsStatus)
            assertEquals(2, statusReads.get())
        }
    }

    @Test fun completionInputsFollowTheReadingSessionAcrossBackReopenAndCompletion() {
        var sessionId = "first"
        var finished = false
        val api = api(Transport { method, path, body, _ ->
            when {
                method == "POST" && path.endsWith("/reading-sessions") -> Unit
                method == "PUT" && path == "reading-sessions/$sessionId/progress" -> Unit
                method == "GET" && path == "reading-sessions/$sessionId" -> Unit
                method == "POST" && path == "reading-sessions/$sessionId/completions" -> {
                    assertEquals("즐거워요", body!!.getString("reaction"))
                    assertEquals("마지막 장을 좋아했어요", body.getString("memo"))
                    finished = true
                }
                else -> error("Unexpected request: $method $path")
            }
            json("id" to sessionId, "position" to 2, "elapsedSeconds" to 60, "version" to 1).apply {
                if (finished) put("activityId", "saved")
            }.toString()
        })
        fun reopen() = flow(api).apply {
            book = Book(BookRow("book", "동화", ""), emptyList(), emptyList())
            start()
        }
        val first = reopen()
        first.editReflection("즐거워요", "마지막 장을 좋아했어요")
        first.back()
        sessionId = "second"
        val other = reopen()
        assertEquals("", other.memo)
        assertEquals("", other.reaction)
        sessionId = "first"
        val restored = reopen()
        assertEquals("마지막 장을 좋아했어요", restored.memo)
        assertEquals("즐거워요", restored.reaction)
        restored.complete()
        assertEquals(StoryPage.COMPLETE, restored.page)
        assertFalse(prefs.contains("reflection/first"))
    }

    @Test fun missingJobClearsOnlyThatBookAndTransientFailurePreservesIt() {
        var missing = false
        val flow = flow(api(Transport { method, path, _, _ ->
            check(method == "GET" && path == "story-jobs/missing")
            if (missing) throw ApiError(404, "NOT_FOUND") else throw IOException("offline")
        }))
        check(prefs.edit().putString("job/book", "missing").putString("job/other", "other-job").commit())
        flow.book = Book(BookRow("book", "동화", ""), emptyList(), emptyList())
        flow.previousJob = "missing"
        flow.page = StoryPage.BOOK
        assertThrows(IOException::class.java) { flow.refreshJob() }
        assertTrue(flow.needsStatus)
        assertEquals("missing", prefs.getString("job/book", null))
        missing = true
        runBlocking { flow.watchStatus() }
        assertFalse(flow.needsStatus)
        assertNull(prefs.getString("job/book", null))
        assertEquals("other-job", prefs.getString("job/other", null))
        assertNotNull(flow.statusNotice)
        assertEquals(StoryPage.BOOK, flow.page)
    }

    @Test fun checksPendingVoicesOnlyAndStopsAfterReadyOrFailure() {
        val calls = mutableListOf<String>()
        val flow = flow(api(Transport { method, path, _, _ ->
            calls += "$method $path"
            val id = path.substringAfter('/')
            val state = if (id == "a") "ready" else "failed"
            json("id" to id, "state" to state, "ownerId" to id, "simulated" to false).toString()
        }))
        flow.page = StoryPage.VOICES
        flow.voices = listOf(Voice("a", "a", "pending", false, null), Voice("b", "b", "registering", false, null),
            Voice("c", "c", "ready", false, null))
        runBlocking { flow.watchStatus(); flow.watchStatus() }
        assertFalse(flow.needsStatus)
        assertEquals(listOf("GET voices/a", "GET voices/b"), calls)
        assertEquals(listOf("ready", "failed", "ready"), flow.voices!!.map { it.state })
    }
}
