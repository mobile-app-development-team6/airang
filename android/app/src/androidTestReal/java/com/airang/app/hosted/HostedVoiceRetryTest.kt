package com.airang.app.hosted

import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import android.content.Context
import android.net.Uri
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.junit4.StateRestorationTester
import com.airang.app.ui.AirangTheme
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class HostedVoiceRetryTest {
    @get:Rule val compose = createComposeRule()
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val user = requestKey()
    private val family = FamilyDetails(Family("family", "가족", true), emptyList(), emptyList(), emptyList(), null)
    private val prefsName = "server-story_${user}_family"
    private val prefs = context.getSharedPreferences(prefsName, Context.MODE_PRIVATE)
    private val draft = File(context.noBackupFilesDir, "story-upload-$user-family.wav")
    private val calls = mutableListOf<String>()
    private val minute = StoryWav.rate * 60

    private val transport = object : Transport, MediaTransport {
        override fun send(method: String, path: String, body: JSONObject?, bearer: String?): String {
            calls += "$method $path"
            return when {
                method == "GET" -> "[]"
                method == "DELETE" && path == "voices/cleaning" -> """{"id":"cleaning","state":"deletion_pending"}"""
                method == "DELETE" && path == "voices/gone" -> """{"id":"gone","state":"deleted"}"""
                path == "families/family/voices" -> {
                    assertEquals("media-id", body!!.getString("sampleMediaId"))
                    json("id" to "voice-id", "ownerId" to user, "state" to "pending", "simulated" to true).toString()
                }
                else -> "{}"
            }
        }
        override fun upload(path: String, key: String, purpose: String, wav: ByteArray, bearer: String): String {
            calls += "upload $purpose"
            assertArrayEquals(draft.readBytes(), wav)
            return json("id" to "media-id").toString()
        }
        override fun audio(id: String, bearer: String): ByteArray = error("unexpected download")
    }

    private val api = HostedApi(transport, MemorySessions().apply { save(Tokens("access", "refresh", Long.MAX_VALUE)) })

    private fun reopen(): HostedStoryFlow {
        val server = StoryServer(api, "family")
        return HostedStoryFlow(context, family, user, server, { runBlocking { it() } }) {}
    }

    private fun restoreDraft(samples: Int, mediaUploaded: Boolean = false, destination: String = "voice") {
        draft.writeBytes(StoryWav.encode(ByteArray(samples * 2)))
        check(prefs.edit().putString("uploadTarget", destination)
            .putString("media", if (mediaUploaded) "media-id" else null).commit())
    }

    private fun assertTooShort(action: () -> Unit) {
        assertEquals("SAMPLE_TOO_SHORT", assertThrows(ApiError::class.java) { action() }.code)
        assertTrue(calls.isEmpty())
    }

    @After fun cleanup() {
        StoryCaptureStore.clearUser(context, user)
        context.deleteSharedPreferences(prefsName)
        draft.delete()
    }

    @Test fun aStoppedTakeIsSavedEvenIfItsFormLeavesBeforeTheRecorderReturns() {
        val captures = reopen().captures
        val bytes = StoryWav.encode(ByteArray(StoryWav.rate * 2))
        val finish = CompletableDeferred<Unit>()
        val recorder = StoryRecorder(captures) { stopping, _ ->
            finish.await()
            assertTrue(stopping())
            bytes
        }
        compose.runOnUiThread {
            recorder.start("book/line")
            recorder.stop()
            recorder.leave("book/line")
            finish.complete(Unit)
        }
        compose.waitUntil(5_000) { recorder.destination == null }
        val result = runBlocking { reopen().captures.read("book/line") }
        assertArrayEquals(bytes, result!!.bytes)
        assertNull(runBlocking { captures.read("book/other") })
        assertNull(runBlocking { StoryCaptureStore(context, user, "other-family").read("book/line") })
        assertNull(runBlocking { StoryCaptureStore(context, "other-user", "family").read("book/line") })

        val interrupted = StoryRecorder(captures) { _, _ -> kotlinx.coroutines.awaitCancellation() }
        compose.runOnUiThread { interrupted.start("book/other"); interrupted.leave("book/other") }
        compose.waitUntil(5_000) { interrupted.destination == null }
        assertNull(runBlocking { captures.read("book/other") })
    }

    @Test fun shortRetakeKeepsTheSelectedVoiceOnDiskEvenWhenItsFormLeaves() {
        val captures = reopen().captures
        val imported = StoryWav.encode(ByteArray(44100 * 2 * 60), 44100)
        val original = runBlocking { captures.save("voice", imported, fromFile = true) }
        val finish = CompletableDeferred<Unit>()
        val recorder = StoryRecorder(captures) { _, onSeconds ->
            onSeconds(2)
            finish.await()
            StoryWav.encode(ByteArray(StoryWav.rate * 2 * 2))
        }
        compose.runOnUiThread {
            recorder.start("voice")
            assertEquals(2, recorder.seconds)
            recorder.stop()
            recorder.leave("voice")
            finish.complete(Unit)
        }
        compose.waitUntil(5_000) { recorder.destination == null }
        assertEquals("새 녹음이 너무 짧아요. ${StoryWav.voiceLengthHint}", recorder.errorFor("voice"))
        val restored = runBlocking { reopen().captures.read("voice") }!!
        assertEquals(original.id, restored.id)
        assertTrue(restored.fromFile)
        assertArrayEquals(imported, restored.bytes)
    }

    @Test fun registrationStoryCanBeReadToTheEndBeforeUsingTheMicrophone() {
        val flow = reopen()
        flow.showVoices()
        val my = MyServices(api, request = { error("Unexpected favorites request") })
        compose.setContent {
            AirangTheme {
                Column(Modifier.verticalScroll(rememberScrollState())) { HostedStoryScreens(flow, false, my) }
            }
        }
        compose.onNodeWithText("동화 미리 읽기").performScrollTo().performClick()
        compose.onNode(hasText("도토리 우체통") and hasAnyAncestor(isDialog())).assertIsDisplayed()
        if (InstrumentationRegistry.getArguments().getString("captureStoryScreens") == "true") {
            val screen = compose.onNode(isDialog()).captureToImage().asAndroidBitmap()
            File(InstrumentationRegistry.getInstrumentation().targetContext.filesDir, "voice-sample-reading.png").outputStream().use {
                screen.compress(Bitmap.CompressFormat.PNG, 100, it)
            }
        }
        compose.onNodeWithText("잠이 들었답니다", substring = true).performScrollTo().assertIsDisplayed()
        compose.onNode(hasText("녹음 시작") and hasAnyAncestor(isDialog())).assertIsEnabled().assertIsDisplayed()
        assertNull(flow.recorder.destination)
        compose.onNodeWithText("닫기").performClick()
        compose.onNode(isDialog()).assertDoesNotExist()
        assertEquals(listOf("GET families/family/voices"), calls)
    }

    @Test fun preRegistrationAudioAndItsConsentsSurviveRecreationAndAreCleanedAfterRegistration() {
        val flow = reopen()
        val wav = StoryWav.encode(ByteArray(minute * 2))
        runBlocking { flow.captures.save("voice", wav, fromFile = false) }
        flow.showVoices()
        val my = MyServices(api, request = { error("Unexpected favorites request") })
        val restoration = StateRestorationTester(compose)
        restoration.setContent {
            AirangTheme {
                Column(Modifier.verticalScroll(rememberScrollState())) { HostedStoryScreens(flow, false, my) }
            }
        }
        fun waitForDraft() = compose.waitUntil(5_000) {
            compose.onAllNodesWithText("내 녹음 미리 듣기").fetchSemanticsNodes().isNotEmpty()
        }
        waitForDraft()
        compose.onNodeWithText("목소리 등록").assertIsNotEnabled()
        compose.onNodeWithText("제 목소리 등록에 동의합니다.").performScrollTo().performClick()
        compose.onNodeWithText("가족 동화에 제 목소리를 사용하는 데 동의합니다.").performScrollTo().performClick()
        restoration.emulateSavedInstanceStateRestore()
        waitForDraft()
        compose.onNodeWithText("목소리 등록").assertIsEnabled().performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(1, calls.count { it == "upload voice" })
        assertNull(runBlocking { flow.captures.read("voice") })
        assertFalse(draft.exists())
    }

    @Test fun clearingAudioDraftsIsScopedAndInvalidatesLateWrites() = runBlocking {
        val wav = StoryWav.encode(ByteArray(StoryWav.rate * 2))
        val first = reopen().captures
        val second = StoryCaptureStore(context, user, "other-family")
        first.save("book/line", wav, false)
        first.save("book/another", wav, false)
        second.save("voice", wav, false)
        first.discard("book/line")
        assertNull(first.read("book/line"))
        assertNotNull(first.read("book/another"))
        StoryCaptureStore.clearUser(context, user)
        assertNull(first.read("book/another"))
        assertNull(second.read("voice"))
        assertTrue(runCatching { first.save("book/line", wav, false) }.exceptionOrNull() is kotlinx.coroutines.CancellationException)
    }

    @Test fun shortNewSampleDoesNotCreatePendingUpload() {
        val flow = reopen()
        assertTooShort { flow.publish("voice", StoryWav.encode(ByteArray((minute - 1) * 2))) { fail() } }
        assertNull(flow.target)
        assertFalse(draft.exists())
    }

    @Test fun restoredShortSampleCannotUploadOrRegisterAnExistingMediaId() {
        for (uploaded in listOf(false, true)) {
            restoreDraft(minute - 1, mediaUploaded = uploaded)
            val flow = reopen()
            assertFalse(runBlocking { flow.pendingVoiceIsLongEnough() })
            assertTooShort { flow.publish("voice", null) { fail() } }
            assertTrue(draft.exists())
            assertEquals(uploaded, flow.knownUpload)
        }
    }

    @Test fun shortRestoredDraftDisplaysMinimumAndBlocksButtonEvenAfterConsent() {
        restoreDraft(StoryWav.rate * 4)
        val flow = reopen()
        flow.showVoices()
        val my = MyServices(api, request = { error("Unexpected favorites request") })
        compose.setContent {
            AirangTheme {
                Column(Modifier.verticalScroll(rememberScrollState())) { HostedStoryScreens(flow, false, my) }
            }
        }
        val hint = "전송 대기 중인 녹음을 취소하고 다시 녹음해 주세요. 목소리 등록은 60초 이상 녹음해 주세요."
        compose.waitUntil(5_000) { compose.onAllNodesWithText(hint).fetchSemanticsNodes().isNotEmpty() }
        val checkboxes = compose.onAllNodes(isToggleable())
        checkboxes.assertCountEquals(2)
        compose.onNodeWithText("제 목소리 등록에 동의합니다.").performScrollTo().performClick()
        checkboxes[0].assertIsOn()
        compose.onNodeWithText("가족 동화에 제 목소리를 사용하는 데 동의합니다.").performScrollTo().performClick()
        checkboxes[1].assertIsOn()
        compose.onNodeWithText("목소리 등록").assertIsNotEnabled()
        compose.onNodeWithText("기기 초안 삭제").assertIsEnabled()
        assertEquals(listOf("GET families/family/voices"), calls)
    }

    @Test fun importsExistingWavAndRejectsShortFileEvenAtHigherSampleRate() {
        val file = File.createTempFile("voice-import", ".wav", context.cacheDir)
        val rate = 44100
        try {
            file.writeBytes(StoryWav.encode(ByteArray(rate * 2 * 59), rate))
            assertThrows(StoryWav.InvalidVoiceFile::class.java) {
                runBlocking { StoryWav.importVoice(context, Uri.fromFile(file)) }
            }
            assertTrue(calls.isEmpty())
            val original = StoryWav.encode(ByteArray(rate * 2 * 60), rate)
            file.writeBytes(original)
            val wav = runBlocking { StoryWav.importVoice(context, Uri.fromFile(file)) }
            assertArrayEquals(original, wav)
            reopen().publish("voice", wav) {}
            assertEquals(listOf("upload voice", "POST families/family/voices", "GET families/family/voices"), calls)
        } finally {
            file.delete()
        }
    }

    @Test fun exactMinuteUploadsAndRegisters() {
        restoreDraft(minute)
        val flow = reopen()
        assertTrue(runBlocking { flow.pendingVoiceIsLongEnough() })
        flow.publish("voice", null) {}
        assertEquals(listOf("upload voice", "POST families/family/voices", "GET families/family/voices"), calls)
        assertNull(flow.target)
    }

    @Test fun exactMinuteWithUploadedMediaOnlyRetriesRegistration() {
        restoreDraft(minute, mediaUploaded = true)
        reopen().publish("voice", null) {}
        assertEquals(listOf("POST families/family/voices", "GET families/family/voices"), calls)
    }

    @Test fun shortFailedVoiceCannotRetryTheSameServerSample() {
        val voice = Voice("voice-id", user, "failed", false, "SAMPLE_TOO_SHORT")
        assertTooShort { reopen().voiceAction(voice, "retry") }
    }

    @Test fun oneSecondSentenceCanStillBeSharedAfterReopening() {
        restoreDraft(StoryWav.rate, destination = "book/sentence")
        val flow = reopen()
        flow.book = Book(BookRow("book", "테스트 동화", ""), emptyList(), emptyList())
        flow.publish("book/sentence", null) {}
        assertEquals(listOf("upload recording", "POST families/family/stories/book/recordings",
            "GET families/family/stories/book/recordings"), calls)
    }

    @Test fun recordingWithoutSpeechAsksForANewRecordingAndOffersNoRetry() {
        val flow = reopen()
        flow.page = StoryPage.VOICES
        flow.voices = listOf(Voice("silent", user, "failed", false, "SAMPLE_NOT_SPEECH"))
        val my = MyServices(api, request = { error("Unexpected favorites request") })
        compose.setContent {
            AirangTheme {
                Column(Modifier.verticalScroll(rememberScrollState())) { HostedStoryScreens(flow, false, my) }
            }
        }
        compose.onNodeWithText(StoryWav.notSpeechHint).assertExists()
        compose.onNodeWithText("등록 재시도").assertDoesNotExist()
        compose.onNodeWithText("목소리 등록 삭제").assertExists()
        // The same sample would fail again, so the flow refuses the retry before it reaches the server.
        val refused = assertThrows(ApiError::class.java) { flow.voiceAction(flow.voices!!.single(), "retry") }
        assertEquals("SAMPLE_NOT_SPEECH", refused.code)
        assertTrue(calls.isEmpty())
        // A failure that is not about the recording keeps its retry.
        compose.runOnUiThread { flow.voices = listOf(Voice("busy", user, "failed", false, "UNAVAILABLE")) }
        compose.onNodeWithText("등록 재시도").assertExists()
        compose.onNodeWithText(StoryWav.notSpeechHint).assertDoesNotExist()
    }

    @Test fun voiceDeletionStillCleaningUpIsReportedAsRequestedNotAsAFailure() {
        val flow = reopen()
        flow.page = StoryPage.VOICES
        flow.voiceAction(Voice("cleaning", user, "ready", false, null), "delete")
        assertEquals("삭제를 요청했어요. 정리가 끝나면 목록에서 사라져요.", flow.statusNotice)
        assertEquals(listOf("DELETE voices/cleaning", "GET families/family/voices"), calls)
        flow.voiceAction(Voice("gone", user, "ready", false, null), "delete")
        assertNull(flow.statusNotice)
    }

    @Test fun signingOutRemovesAVoiceSampleThatWasWaitingToBeSent() {
        restoreDraft(minute)
        assertTrue(draft.exists())
        clearPendingVoiceUploads(context, user)
        assertFalse(draft.exists())
        // Nothing offers to send the deleted sample again.
        assertNull(reopen().target)
        // A sample the server already holds keeps its marks, so it can still be withdrawn after signing in again.
        restoreDraft(minute, mediaUploaded = true)
        clearPendingVoiceUploads(context, user)
        assertFalse(draft.exists())
        val restored = reopen()
        assertEquals("voice", restored.target)
        assertTrue(restored.knownUpload)
    }
}
