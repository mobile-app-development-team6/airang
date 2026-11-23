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
import kotlinx.coroutines.withTimeoutOrNull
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
        request = { runBlocking { it() } }, close = {}).apply {
        // Saving the place runs inline here, with its retry wait cut short, so each test sees a settled state.
        background = { work -> runBlocking { withTimeoutOrNull(300) { work() } } }
    }

    @After fun cleanup() { context.deleteSharedPreferences(prefsName) }

    @Test fun reopeningSavedBookRestoresListenButtonInReaderWithoutGeneratingAgain() {
        check(prefs.edit().putString("job/book", "saved").commit())
        val statusReads = AtomicInteger()
        val api = api(Transport { method, path, _, _ ->
            when ("$method $path") {
                "GET users/me/favorites/book" -> """{"contentId":"book","favorite":false}"""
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

    @Test fun partialBookStartsAtReadySentenceAndExpiredAudioCanBeRepreparedInPlace() {
        val reflection = json("reaction" to "즐거워요", "memo" to "둘째 문장을 좋아했어요.")
        check(prefs.edit().putString("reflection/session", reflection.toString()).commit())
        val calls = mutableListOf<String>()
        val server = api(Transport { method, path, body, _ ->
            calls += "$method $path"
            when ("$method $path") {
                "GET story-jobs/old" -> """{"id":"old","state":"invalidated","errorCode":"CACHE_EXPIRED","simulated":false,"audioReady":false,"sentences":[]}"""
                "POST families/family/stories/book/jobs" -> {
                    assertTrue(body!!.getString("idempotencyKey").isNotBlank())
                    """{"id":"new","state":"completed","simulated":false,"audioReady":true,"sentences":[{"sentenceId":"two","state":"completed","audioUrl":"https://example.invalid/renewed"}]}"""
                }
                "POST families/family/stories/book/reading-sessions" -> """{"id":"session","position":0,"elapsedSeconds":8,"version":1}"""
                "PUT reading-sessions/session/progress" -> {
                    assertEquals(1, body!!.getInt("position"))
                    """{"id":"session","position":1,"elapsedSeconds":8,"version":2}"""
                }
                else -> error("Unexpected request $method $path")
            }
        })
        val f = flow(server).apply {
            book = Book(BookRow("book", "동화", ""), emptyList(),
                listOf(Line("one", "role", 0, "첫 문장"), Line("two", "role", 1, "둘째 문장")))
            previousJob = "old"
            sound = SoundJob("old", "partial", false, mapOf("two" to "https://example.invalid/old"), false, null, null)
            page = StoryPage.PREPARE
        }
        compose.setContent { AirangTheme { HostedStoryFrame(f, false, MyServices(server, f.request), null, null) {} } }
        compose.onNodeWithText("준비된 문장부터 듣기").assertIsEnabled().performClick()
        compose.waitUntil(5_000) { compose.onAllNodesWithText("가족 음성 재생 기간이 끝났어요").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("둘째 문장").assertExists()
        compose.onNodeWithText("이 문장에서 가족 음성 다시 준비").performScrollTo().performClick()
        compose.onNodeWithText("가족 목소리 듣기").assertIsEnabled()
        compose.runOnIdle {
            assertEquals("즐거워요", f.reaction)
            assertEquals("둘째 문장을 좋아했어요.", f.memo)
            assertEquals("new", f.sound?.id)
            assertEquals(1, f.reading?.position)
            assertEquals("session", f.reading?.id)
            assertEquals(1, calls.count { it.endsWith("reading-sessions") })
            assertEquals(1, calls.count { it.endsWith("/progress") })
        }
    }

    @Test fun completionOpensTheActivityReturnedByTheServer() {
        var opened: String? = null
        val server = api(Transport { method, path, _, _ ->
            val result = json("id" to "session", "position" to 0, "elapsedSeconds" to 5, "version" to 1)
            when ("$method $path") {
                "POST families/family/stories/book/reading-sessions", "GET reading-sessions/session",
                "PUT reading-sessions/session/progress" -> result.toString()
                "POST reading-sessions/session/completions" -> result.put("activityId", "saved-activity").toString()
                else -> error("Unexpected request $method $path")
            }
        })
        val f = flow(server).apply {
            book = Book(BookRow("book", "동화", ""), emptyList(), listOf(Line("one", "role", 0, "마지막 문장")))
            start()
            editReflection(newReaction = "즐거워요")
        }
        compose.setContent { AirangTheme { HostedStoryFrame(f, false, MyServices(server, f.request), null, null,
            openRecord = { opened = it }) {} } }
        compose.onNodeWithText("완독 기록 저장").performScrollTo().performClick()
        compose.onNodeWithText("완독 기록 보기").performScrollTo().performClick()
        compose.runOnIdle { assertEquals("saved-activity", opened) }
    }

    @Test fun networkFailureKeepsFamilyPlaybackAvailableAndBadDeviceAudioShowsADifferentError() {
        val transport = object : Transport, MediaTransport {
            override fun send(method: String, path: String, body: org.json.JSONObject?, bearer: String?): String {
                check(path == "story-jobs/remote")
                throw IOException("offline")
            }
            override fun audio(id: String, bearer: String) = byteArrayOf(1, 2, 3)
            override fun upload(path: String, key: String, purpose: String, wav: ByteArray, bearer: String): String =
                error("Unexpected upload")
        }
        val server = api(transport)
        val f = flow(server).apply {
            book = Book(BookRow("book", "동화", ""), emptyList(), listOf(Line("one", "role", 0, "이미 읽던 문장")))
            reading = Reading("session", 0, 4, 1, null)
            sound = SoundJob("remote", "completed", false, mapOf("one" to "https://example.invalid/old"), false, null, null)
            clips = listOf(Clip("clip", "one", "media", user))
            page = StoryPage.READING
        }
        compose.setContent { AirangTheme { HostedStoryFrame(f, false, MyServices(server, f.request), null, null) {} } }
        compose.onNodeWithText("가족 목소리 듣기").performClick()
        compose.onNodeWithText("네트워크 연결을 확인", substring = true).assertExists()
        compose.onNodeWithText("가족 목소리 듣기").assertIsEnabled()
        // Another voice for the same sentence is behind the one secondary entry of the page.
        compose.onNodeWithTag("reader_more").performScrollTo().performClick()
        compose.onNodeWithText("가족의 낭독 듣기").performScrollTo().performClick()
        compose.waitUntil(6_000) { compose.onAllNodesWithText("기기 소리 설정", substring = true).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("네트워크 연결을 확인", substring = true).assertDoesNotExist()
        compose.runOnIdle { assertEquals("session", f.reading?.id) }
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

    @Test fun voiceListRefreshReconcilesOngoingRegistrationsAndRemovalsEvenAfterOneStatusFails() {
        val calls = mutableListOf<String>()
        val initial = mapOf("active" to "ready", "stopped" to "failed", "slow" to "pending",
            "sample" to "registering", "removed" to "deletion_pending", "cleanup" to "deletion_failed")
        fun voice(id: String, state: String) = json("id" to id, "state" to state, "ownerId" to id, "simulated" to false)
        var familyVisible = true
        val f = flow(api(Transport { method, path, _, _ ->
            calls += "$method $path"
            when (path) {
                "families/family/voices" -> {
                    if (!familyVisible) throw ApiError(404, "FAMILY_NOT_FOUND")
                    org.json.JSONArray(initial.map { (id, state) -> voice(id, state) }).toString()
                }
                "voices/active" -> voice("active", "failed").toString()
                "voices/slow" -> throw ApiError(503, "VOICE_LOOKUP_FAILED")
                "voices/sample" -> voice("sample", "ready").toString()
                "voices/removed" -> throw ApiError(404, "VOICE_NOT_FOUND")
                "voices/cleanup" -> voice("cleanup", "deleted").toString()
                else -> error("Unexpected voice read $path")
            }
        }))
        f.showVoices()
        assertEquals(listOf("GET families/family/voices"), calls)
        calls.clear()

        assertEquals("VOICE_LOOKUP_FAILED", assertThrows(ApiError::class.java) { f.refreshVoices() }.code)
        assertEquals(listOf("GET families/family/voices", "GET voices/active", "GET voices/slow", "GET voices/sample", "GET voices/removed",
            "GET voices/cleanup"), calls)
        assertEquals(mapOf("active" to "failed", "stopped" to "failed", "slow" to "pending", "sample" to "ready"),
            f.voices!!.associate { it.id to it.state })

        familyVisible = false
        assertThrows(ApiError::class.java) { f.refreshVoices() }
        assertNull(f.voices)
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

    // The audio server restarted: the job still says "completed", but the file behind the link answers 404.
    @Test fun deadAudioLinkIsAskedOnceMoreThenExplainedAndOfferedForPreparingAgain() {
        val linkFetches = AtomicInteger()
        val statusReads = AtomicInteger()
        var prepared = false
        val transport = object : Transport, MediaTransport, AudioLinkTransport {
            override fun send(method: String, path: String, body: org.json.JSONObject?, bearer: String?): String = when ("$method $path") {
                "GET story-jobs/remote" -> {
                    statusReads.incrementAndGet()
                    """{"id":"remote","state":"completed","simulated":false,"audioReady":true,"sentences":[{"sentenceId":"one","state":"completed","audioUrl":"https://audio.example.invalid/one"}]}"""
                }
                "POST families/family/stories/book/jobs", "GET story-jobs/renewed" ->
                    if (prepared) """{"id":"renewed","state":"completed","simulated":false,"audioReady":true,"sentences":[{"sentenceId":"one","state":"completed","audioUrl":"https://audio.example.invalid/one-again"}]}"""
                    else """{"id":"renewed","state":"running","simulated":false,"audioReady":false,"sentences":[{"sentenceId":"one","state":"pending","audioUrl":null}]}"""
                else -> error("Unexpected request $method $path")
            }
            override fun audioLink(url: String): ByteArray {
                linkFetches.incrementAndGet()
                if (url.endsWith("/one")) throw ApiError(404, "AUDIO_LINK")
                return StoryWav.encode(ByteArray(StoryWav.rate * 2))
            }
            override fun audio(id: String, bearer: String): ByteArray = error("Unexpected download")
            override fun upload(path: String, key: String, purpose: String, wav: ByteArray, bearer: String): String =
                error("Unexpected upload")
        }
        val server = api(transport)
        val f = flow(server).apply {
            book = Book(BookRow("book", "동화", ""), emptyList(), listOf(Line("one", "role", 0, "듣던 문장")))
            reading = Reading("session", 0, 4, 1, null)
            previousJob = "remote"
            sound = SoundJob("remote", "completed", false, mapOf("one" to "https://audio.example.invalid/one"), false, null, null)
            page = StoryPage.READING
        }
        compose.setContent { AirangTheme { HostedStoryFrame(f, false, MyServices(server, f.request), null, null) {} } }
        compose.onNodeWithText("가족 목소리 듣기").performClick()
        compose.onNodeWithText("가족 음성을 불러오지 못했어요").assertExists()
        // Not blamed on the phone's sound settings, and the dead link is no longer offered.
        compose.onNodeWithText("기기 소리 설정", substring = true).assertDoesNotExist()
        compose.onNodeWithText("가족 목소리 듣기").assertDoesNotExist()
        // The link was tried twice with one look at the job in between, then nothing: no silent loop.
        Thread.sleep(4_000)
        compose.runOnIdle {
            assertEquals(2, linkFetches.get())
            assertEquals(2, statusReads.get())
            // The app asked for the audio to be prepared again by itself, keeping the reading session.
            assertEquals("renewed", f.sound?.id)
            assertEquals("session", f.reading?.id)
        }
        // While the sentence is being made again the screen says so, and nothing needs pressing.
        compose.onNodeWithText("다시 준비하고 있어요", substring = true).assertExists()
        compose.onNodeWithText("이 문장에서 가족 음성 다시 준비").assertDoesNotExist()
        // The new audio arrives: it is fetched from its new link and played without another tap.
        prepared = true
        compose.waitUntil(20_000) { linkFetches.get() == 3 }
        compose.waitUntil(10_000) { compose.onAllNodesWithText("가족 음성을 불러오지 못했어요").fetchSemanticsNodes().isEmpty() }
        compose.runOnIdle { assertEquals("session", f.reading?.id) }
    }

    @Test fun usedUpRetriesAndFullyFailedJobsAreReplacedByANewRequest() {
        val calls = mutableListOf<String>()
        val keys = mutableListOf<String>()
        var stuck = false
        val server = api(Transport { method, path, body, _ ->
            calls += "$method $path"
            when ("$method $path") {
                "POST story-jobs/partial/retry" -> throw ApiError(409, "RETRY_LIMIT")
                "POST families/family/stories/book/jobs" -> {
                    keys += body!!.getString("idempotencyKey")
                    if (stuck) """{"id":"dead","state":"failed","errorCode":"NOT_FOUND","simulated":false,"audioReady":false,"sentences":[]}"""
                    else """{"id":"fresh","state":"queued","simulated":false,"audioReady":false,"sentences":[]}"""
                }
                else -> error("Unexpected request $method $path")
            }
        })
        val f = flow(server).apply {
            book = Book(BookRow("book", "동화", ""), emptyList(), listOf(Line("one", "role", 0, "첫 문장")))
            previousJob = "partial"
            sound = SoundJob("partial", "partial", false, emptyMap(), false, null, null, setOf("one"))
            page = StoryPage.PREPARE
        }
        // The partly failed job has no retries left: the reader is not stopped there, a new job is requested.
        f.prepare(retry = true)
        assertEquals(listOf("POST story-jobs/partial/retry", "POST families/family/stories/book/jobs"), calls)
        assertEquals("fresh", f.sound?.id)
        assertEquals("fresh", prefs.getString("job/book", null))
        assertNull(f.statusNotice)

        // A job whose every sentence failed is replaced at once, with a key the server has not seen.
        calls.clear()
        f.sound = SoundJob("fresh", "failed", false, emptyMap(), false, "NOT_FOUND", null)
        f.prepare(retry = true)
        assertEquals(listOf("POST families/family/stories/book/jobs"), calls)
        assertEquals(2, keys.distinct().size)
        assertNull(f.statusNotice)

        // A server that still hands back the same failed job leaves an explanation instead of a silent repeat.
        stuck = true
        f.sound = SoundJob("dead", "failed", false, emptyMap(), false, "NOT_FOUND", null)
        f.prepare(retry = true)
        assertEquals("dead", f.sound?.id)
        assertNotNull(f.statusNotice)
        assertEquals(3, keys.distinct().size)
    }
}
