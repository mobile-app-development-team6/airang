package com.airang.app.hosted

import androidx.test.platform.app.InstrumentationRegistry
import java.io.IOException
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class HostedStoryContractTest {
    private fun store() = MemorySessions().apply { save(Tokens("old", "refresh", Long.MAX_VALUE)) }

    @Test fun uploadRepeatsIdenticalBytesAndKeyAfterOneRefresh() = runBlocking {
        val keys = mutableListOf<String>()
        val payloads = mutableListOf<ByteArray>()
        val transport = object : Transport, MediaTransport {
            override fun send(method: String, path: String, body: JSONObject?, bearer: String?): String {
                assertEquals("auth/refresh", path)
                return json("accessToken" to "new", "refreshToken" to "rotated", "expiresIn" to 900).toString()
            }
            override fun upload(path: String, key: String, purpose: String, wav: ByteArray, bearer: String): String {
                assertEquals("families/family/media", path)
                assertEquals("recording", purpose)
                keys.add(key)
                payloads.add(wav.copyOf())
                if (bearer == "old") throw ApiError(401, "INVALID_TOKEN")
                assertEquals("new", bearer)
                return json("id" to "private-media").toString()
            }
            override fun audio(id: String, bearer: String): ByteArray = throw IOException()
        }
        val server = StoryServer(HostedApi(transport, store()), "family")
        val wav = StoryWav.encode(ByteArray(32_000))
        assertEquals("private-media", server.upload("same-key", "recording", wav))
        assertEquals(listOf("same-key", "same-key"), keys)
        assertArrayEquals(payloads.first(), payloads.last())
    }

    @Test fun interruptedProgressReplaysSameCommandAfterReopening() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val me = requestKey()
        val family = FamilyDetails(Family("family", "가족", true), emptyList(), listOf(Child("child", "아이", "2022-01-01")), emptyList(), null)
        val commands = mutableListOf<String>()
        val sessionKeys = mutableListOf<String>()
        var version = 1
        var position = 0
        val api = HostedApi(Transport { method, _, body, _ ->
            if (method == "POST") sessionKeys.add(body!!.getString("idempotencyKey"))
            if (method == "PUT") {
                commands.add(body!!.toString())
                version = 2
                position = 1
                if (commands.size == 1) throw IOException("response lost after commit")
            }
            json("id" to "session", "position" to position, "elapsedSeconds" to 0, "version" to version).toString()
        }, store())
        fun reopen() = HostedStoryFlow(context, family, me, StoryServer(api, "family"),
            request = { runBlocking { it() } }, close = {}).apply {
            // Run the save inline and cut its retry wait short, so the test sees one attempt.
            background = { work -> runBlocking { withTimeoutOrNull(300) { work() } } }
            book = Book(BookRow("book", "동화", ""), emptyList(), emptyList())
            start()
        }
        val first = reopen()
        // The page turns even though the save lost its response; nothing is thrown at the reader.
        first.position(1)
        assertEquals(1, first.reading!!.position)
        assertEquals(1, commands.size)
        val second = reopen()
        second.position(1)
        assertEquals(sessionKeys.first(), sessionKeys.last())
        assertEquals(2, commands.size)
        assertEquals(commands.first(), commands.last())
        assertEquals(1, second.reading!!.position)
    }

    @Test fun pageTurnsOfflineAndTheLastPlaceIsSavedOnceTheConnectionReturns() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val me = requestKey()
        val family = FamilyDetails(Family("family", "가족", true), emptyList(), listOf(Child("child", "아이", "2022-01-01")), emptyList(), null)
        var online = true
        var saved = 0
        var version = 1
        val positions = mutableListOf<Int>()
        val api = HostedApi(Transport { method, _, body, _ ->
            if (method == "PUT") {
                if (!online) throw IOException("offline")
                saved = body!!.getInt("position")
                positions += saved
                version++
            }
            json("id" to "session", "position" to saved, "elapsedSeconds" to 0, "version" to version).toString()
        }, store())
        val lines = (0..3).map { Line("line$it", "role", it, "문장 $it") }
        fun reopen() = HostedStoryFlow(context, family, me, StoryServer(api, "family"),
            request = { runBlocking { it() } }, close = {}).apply {
            background = { work -> runBlocking { withTimeoutOrNull(300) { work() } } }
            book = Book(BookRow("book", "동화", ""), emptyList(), lines)
            start()
        }
        val reader = reopen()
        online = false
        reader.position(1)
        reader.position(2)
        reader.position(1)
        reader.position(3)
        assertEquals(3, reader.reading!!.position)
        assertEquals(StoryPage.READING, reader.page)
        assertTrue(positions.isEmpty())
        // The app is closed while offline. The server still holds the first sentence.
        val reopenedOffline = reopen()
        assertEquals(3, reopenedOffline.reading!!.position)
        online = true
        val back = reopen()
        assertEquals(3, back.reading!!.position)
        assertEquals(3, saved)
        back.position(2)
        assertEquals(2, saved)
        context.deleteSharedPreferences("server-story_${me}_family")
    }

    @Test fun simulatedIncompleteAndNonHttpsResultsHaveNoPlaybackLink() = runBlocking {
        var simulated = true
        var ready = true
        var url = "https://audio.example.invalid/signed"
        val transport = Transport { _, _, _, _ ->
            json("id" to "job", "state" to "completed", "simulated" to simulated, "audioReady" to ready,
                "sentences" to JSONArray().put(json("sentenceId" to "line", "audioUrl" to url))).toString()
        }
        val repo = StoryServer(HostedApi(transport, store()), "family")
        assertTrue(repo.status("job").links.isEmpty())
        simulated = false
        ready = false
        assertTrue(repo.status("job").links.isEmpty())
        ready = true
        url = "http://audio.example.invalid/file"
        assertTrue(repo.status("job").links.isEmpty())
        url = "https://audio.example.invalid/signed"
        assertEquals(mapOf("line" to url), repo.status("job").links)
    }
}
