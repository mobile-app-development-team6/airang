package com.airang.app.hosted

import android.content.Context
import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.ui.AirangTheme
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class HostedFamilyReadingTest {
    @get:Rule val ui = createComposeRule()
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val user = requestKey()
    private val family = FamilyDetails(Family("family", "우리 가족", true), listOf(Member(user, "보호자", true)),
        listOf(Child("child", "구름", "2022-01-01")), emptyList(), null)
    private val book = Book(BookRow("book", "달님 이야기", "함께 읽는 동화"), listOf(Role("moon", "달님")),
        listOf(Line("one", "moon", 0, "달님이 반짝여요."), Line("two", "moon", 1, "모두 잘 자요.")))
    private val calls = CopyOnWriteArrayList<String>()
    private val generationKeys = CopyOnWriteArrayList<String>()
    private var saved = false
    private var failGeneration = false
    private val api = HostedApi(object : Transport, MediaTransport {
        override fun send(method: String, path: String, body: JSONObject?, bearer: String?): String {
            calls += "$method $path"
            return when {
                path.endsWith("/casting") -> {
                    if (method == "PUT") {
                        assertEquals(user, body!!.getJSONArray("assignments").getJSONObject(0).getString("memberId"))
                        saved = true
                    }
                    if (saved) """{"version":1,"assignments":[{"roleId":"moon","memberId":"$user"}]}"""
                    else """{"version":0,"assignments":[]}"""
                }
                path.endsWith("/voices") -> """[{"id":"v","ownerId":"$user","state":"ready","simulated":false}]"""
                path.endsWith("/jobs") || path == "story-jobs/job" -> {
                    if (method == "POST") generationKeys += body!!.getString("idempotencyKey")
                    if (failGeneration) throw java.io.IOException("response lost")
                    """{"id":"job","state":"partial","audioReady":false,"simulated":false,"sentences":[
                        {"sentenceId":"one","state":"completed","audioUrl":"https://example.invalid/one"},
                        {"sentenceId":"two","state":"failed","audioUrl":null}]}"""
                }
                path.endsWith("reading-sessions") || path.endsWith("progress") ->
                    json("id" to "s", "position" to (body?.optInt("position") ?: 0), "elapsedSeconds" to 2, "version" to 2).toString()
                else -> error("Unexpected request $method $path")
            }
        }
        override fun audio(id: String, bearer: String): ByteArray {
            calls += "audio/$id"
            return StoryWav.encode(ByteArray(StoryWav.rate * 2))
        }
        override fun upload(path: String, key: String, purpose: String, wav: ByteArray, bearer: String): String = error("upload")
    }, MemorySessions().apply { save(Tokens("a", "r", Long.MAX_VALUE)) })
    private fun flow() = HostedStoryFlow(context, family, user, StoryServer(api, "family"), { runBlocking { it() } }, {}).also {
        // Saving the place runs inline, with its retry wait cut short, so each assertion sees a settled state.
        it.background = { work -> runBlocking { withTimeoutOrNull(300) { work() } } }
        it.book = book
    }
    private fun bounds(tag: String) = ui.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot
    @After fun cleanup() { context.deleteSharedPreferences("server-story_${user}_family") }
    private fun show(f: HostedStoryFlow) {
        val my = MyServices(api, f.request)
        ui.setContent {
            AirangTheme {
                HostedStoryFrame(f, false, my, null, null) {}
            }
        }
    }
    private fun click(label: String) {
        val node = ui.onNodeWithText(label)
        if (!node.isDisplayed()) node.performScrollTo()
        node.performClick()
    }
    private fun primary() = ui.onNodeWithTag("story_primary")
    private fun shot(id: String) {
        ui.mainClock.advanceTimeBy(500)
        val bitmap = ui.onNodeWithTag("screen_$id").captureToImage().asAndroidBitmap()
        File(context.filesDir, "issue170-$id.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun castingConfirmationPartialPreparationAndGuardianSettings() {
        val f = flow()
        f.openCast()
        show(f)
        primary().assertIsNotEnabled()
        click("달님")
        click("보호자")
        ui.onNodeWithTag("story_back").performClick()
        primary().assertIsNotEnabled()
        click("달님")
        click("보호자")
        shot("BK-04")
        primary().performClick()
        shot("BK-03")
        primary().performClick()
        primary().assertIsEnabled()
        shot("BK-05")
        primary().performClick()
        click("보호자 읽기 설정")
        click("보호자예요")
        click("천천히")
        click("페이지 자동 넘김")
        click("읽는 문장 강조")
        shot("BK-08")
        click("내 문장 직접 읽기")
        ui.onNodeWithText("달님이 반짝여요.").assertExists()
        ui.onNodeWithTag("story_back").performClick()
        primary().performClick()
        ui.onNodeWithTag("screen_BK-07").assertExists()
        assertEquals(0, f.reading!!.position)
        val restored = flow()
        assertEquals(.8f, restored.speed, .001f)
        assertFalse(restored.autoPage)
        assertFalse(restored.highlight)
        assertEquals(1, calls.count { it.endsWith("/jobs") })
    }

    @Test fun lostGenerationResponseReusesRequestKeyAndSavedCast() {
        val f = flow()
        f.openCast()
        f.chooseRole(book.roles.single())
        f.candidate = user
        f.confirmChoice()
        failGeneration = true
        assertThrows(java.io.IOException::class.java) { f.prepareCast() }
        val prefs = context.getSharedPreferences("server-story_${user}_family", Context.MODE_PRIVATE)
        assertNotNull(prefs.getString("generate/book", null))
        failGeneration = false
        f.prepare()
        assertFalse(prefs.contains("generate/book"))
        f.openCast()
        f.prepareCast()
        assertEquals(1, calls.count { it.startsWith("PUT") && it.endsWith("/casting") })
        assertEquals(2, calls.count { it.endsWith("/jobs") })
        assertEquals("job", prefs.getString("job/book", null))
        assertEquals(1, generationKeys.distinct().size)
    }

    @Test fun disabledAutoAdvanceKeepsTheFinishedSentenceSelected() {
        val f = flow()
        f.clips = book.lines.map { Clip(it.id, it.id, it.id, user) }
        f.setReadingOptions(rate = .8f, auto = false)
        f.start()
        show(f)
        click("보호자의 낭독 듣기")
        ui.waitUntil(10_000) { ui.onAllNodesWithText("재생 멈추기").fetchSemanticsNodes().isNotEmpty() }
        ui.waitUntil(10_000) { ui.onAllNodesWithText("재생 멈추기").fetchSemanticsNodes().isEmpty() }
        assertEquals(0, f.reading!!.position)
        assertFalse(calls.contains("audio/two"))
        assertFalse(calls.any { it.endsWith("/progress") })
    }

    @Test fun nativeRecordingAdvancesOnlyOnCompletionAndLeavesLastLineForReview() {
        val f = flow()
        f.clips = book.lines.map { Clip(it.id, it.id, it.id, user) }
        f.start()
        show(f)
        click("보호자의 낭독 듣기")
        ui.waitUntil(15_000) { calls.contains("audio/two") }
        ui.waitUntil(15_000) { ui.onAllNodesWithText("재생 멈추기").fetchSemanticsNodes().isEmpty() }
        ui.onNodeWithText("완독 기록 저장").assertIsNotEnabled()
        assertEquals(1, f.reading!!.position)
        assertEquals(1, calls.count { it.endsWith("/progress") })
        assertFalse(calls.any { it.endsWith("/completions") })
    }

    @Test fun listenAndPageTurnControlsStayInPlaceAndAFailedSentenceSaysWhy() {
        val f = flow()
        f.previousJob = "job"
        f.sound = SoundJob("job", "partial", false, mapOf("one" to "https://example.invalid/one"), false, null, null, setOf("two"))
        f.start()
        show(f)
        ui.onNodeWithTag("reader_listen").assertTextEquals("가족 목소리 듣기").assertIsEnabled()
        ui.onNodeWithTag("reader_previous").assertIsNotEnabled()
        val listen = bounds("reader_listen")
        val previous = bounds("reader_previous")
        val next = bounds("reader_next")

        // A notice appears above the sentence controls. They must not move.
        failGeneration = true
        ui.onNodeWithTag("reader_listen").performClick()
        ui.onNodeWithText("네트워크 연결을 확인", substring = true).assertExists()
        assertEquals(listen, bounds("reader_listen"))
        assertEquals(next, bounds("reader_next"))
        failGeneration = false

        ui.onNodeWithTag("reader_next").performClick()
        ui.onNodeWithText("모두 잘 자요.").assertExists()
        assertEquals(1, f.reading!!.position)
        // The second sentence failed on the server: say so and offer what can be done, instead of showing nothing.
        ui.onNodeWithText("이 문장은 가족 목소리로 만들지 못했어요").assertExists()
        ui.onNodeWithText("가족 음성 다시 만들기").assertExists()
        ui.onNodeWithText("가족 목소리 듣기").assertDoesNotExist()
        // Whatever stands in the listen slot (another voice, or the plain status when nothing can be played) keeps its place.
        val slot = if (ui.onAllNodesWithTag("reader_listen").fetchSemanticsNodes().isEmpty()) "reader_status" else "reader_listen"
        assertEquals(listen, bounds(slot))
        if (slot == "reader_status") {
            // A state is text. A disabled button here used to read as something broken.
            ui.onNodeWithTag("reader_status", useUnmergedTree = true).onChildren().assertAny(hasText("이 문장은 직접 읽어 주세요"))
            ui.onNodeWithTag("reader_status").assert(SemanticsMatcher.keyNotDefined(androidx.compose.ui.semantics.SemanticsProperties.Disabled))
            ui.onNodeWithTag("reader_status").assertHasNoClickAction()
        }
        assertEquals(previous, bounds("reader_previous"))
        assertEquals(next, bounds("reader_next"))
        ui.onNodeWithTag("reader_next").assertIsNotEnabled()

        ui.onNodeWithTag("reader_previous").assertIsEnabled().performClick()
        ui.onNodeWithText("달님이 반짝여요.").assertExists()
        ui.onNodeWithText("이 문장은 가족 목소리로 만들지 못했어요").assertDoesNotExist()
        assertEquals(next, bounds("reader_next"))
    }

    // The server keeps every take of a sentence, oldest first.
    @Test fun sentenceRecordedAgainIsHeardFromItsNewestTake() {
        val f = flow()
        f.clips = listOf(Clip("first-take", "one", "media-old", user), Clip("second-take", "one", "media-new", user))
        f.setReadingOptions(auto = false)
        f.start()
        show(f)
        // One button for the reader, not one per take.
        ui.onAllNodesWithText("보호자의 낭독 듣기").assertCountEquals(1)
        click("보호자의 낭독 듣기")
        ui.waitUntil(10_000) { calls.contains("audio/media-new") }
        assertFalse(calls.contains("audio/media-old"))
        // A recording is available, so a missing device voice is not the reader's concern here.
        ui.onNodeWithText("이 기기에 한국어 기본 음성이 없어요", substring = true).assertDoesNotExist()
        ui.onAllNodesWithText("낭독 삭제").assertCountEquals(0)
        ui.onNodeWithTag("reader_more").performScrollTo().performClick()
        ui.onAllNodesWithText("낭독 삭제").assertCountEquals(1)
    }

    @Test fun theSentenceLeadsAndRecordingAndRestartWaitBehindOneEntry() {
        val f = flow()
        f.previousJob = "job"
        f.sound = SoundJob("job", "partial", false, mapOf("one" to "https://example.invalid/one"), false, null, null, setOf("two"))
        f.clips = listOf(Clip("take", "one", "media", user))
        f.start()
        show(f)
        // The sentence is the largest text on the screen; the voice and the progress are small lines under it.
        fun size(text: String): Float {
            val results = mutableListOf<androidx.compose.ui.text.TextLayoutResult>()
            ui.onNodeWithText(text, substring = true).fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsActions.GetTextLayoutResult].action!!(results)
            return results.single().layoutInput.style.fontSize.value
        }
        assertEquals(26f, size("달님이 반짝여요."))
        assertEquals(12f, size("지금 읽는 목소리 · 달님 · 가족 목소리"))
        assertEquals(12f, size("1 / 2 문장"))
        val sentence = ui.onNodeWithText("달님이 반짝여요.").fetchSemanticsNode().boundsInRoot
        val voice = ui.onNodeWithText("지금 읽는 목소리", substring = true).fetchSemanticsNode().boundsInRoot
        assertTrue(sentence.bottom <= voice.top)
        ui.onNodeWithTag("reader_listen").assertTextEquals("가족 목소리 듣기").assertIsEnabled()

        // Another voice, recording this line, deleting a shared take and starting over are closed at first.
        for (label in listOf("보호자의 낭독 듣기", "이 문장 직접 녹음", "녹음 시작", "낭독 삭제", "처음부터 새로 읽기"))
            ui.onNodeWithText(label).assertDoesNotExist()
        ui.onNodeWithText("보호자 읽기 설정").assertExists().assertHasClickAction()
        val listen = bounds("reader_listen")
        val next = bounds("reader_next")
        ui.onNodeWithTag("reader_more").performScrollTo().assertTextContains("직접 녹음과 다시 읽기").performClick()
        for (label in listOf("보호자의 낭독 듣기", "이 문장 직접 녹음", "녹음 시작", "낭독 삭제", "처음부터 새로 읽기"))
            ui.onNodeWithText(label).assertExists()
        // Opening it leaves the fixed controls where they were, and it stays open on the next sentence.
        assertEquals(listen, bounds("reader_listen"))
        assertEquals(next, bounds("reader_next"))
        ui.onNodeWithTag("reader_next").performClick()
        ui.onNodeWithText("모두 잘 자요.").assertExists()
        ui.onNodeWithText("처음부터 새로 읽기").assertExists()
        ui.onNodeWithTag("reader_more").performScrollTo().performClick()
        ui.onNodeWithText("처음부터 새로 읽기").assertDoesNotExist()
    }

    @Test fun pageTurnsWhileTheSaveFailsAndNothingBlocksTheReader() {
        val offline = HostedApi(Transport { method, path, body, _ ->
            calls += "$method $path"
            if (method == "PUT") throw java.io.IOException("offline")
            json("id" to "s", "position" to 0, "elapsedSeconds" to 2, "version" to 2).toString()
        }, MemorySessions().apply { save(Tokens("a", "r", Long.MAX_VALUE)) })
        val f = HostedStoryFlow(context, family, user, StoryServer(offline, "family"), { runBlocking { it() } }, {}).also {
            it.background = { work -> runBlocking { withTimeoutOrNull(300) { work() } } }
            it.book = book
        }
        f.start()
        show(f)
        ui.onNodeWithTag("reader_next").performClick()
        ui.onNodeWithText("모두 잘 자요.").assertExists()
        ui.onNodeWithText("서버에 연결하지 못했어요", substring = true).assertDoesNotExist()
        ui.onNodeWithTag("reader_previous").assertIsEnabled().performClick()
        ui.onNodeWithText("달님이 반짝여요.").assertExists()
        assertTrue(calls.any { it.endsWith("/progress") })
        assertEquals(StoryPage.READING, f.page)
    }
}
