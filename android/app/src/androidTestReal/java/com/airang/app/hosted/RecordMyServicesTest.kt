package com.airang.app.hosted

import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class RecordMyServicesTest {
    private val run: (suspend () -> Unit) -> Unit = { action -> runBlocking { action() } }
    private fun api(transport: Transport) = HostedApi(transport, MemorySessions().apply {
        save(Tokens("test", "refresh", Long.MAX_VALUE))
    })

    @Test fun favoritesFilterSurvivesFailedPaginationAndUndo() = runBlocking {
        var fail = true
        val paths = mutableListOf<String>()
        val service = MyServices(api(Transport { method, path, _, _ ->
            paths += "$method $path"
            when {
                method != "GET" -> "{}"
                "kind=story" in path && "cursor=" in path -> {
                    if (fail) throw java.io.IOException("network unavailable")
                    """{"items":[{"id":"b","kind":"story"}],"nextCursor":null}"""
                }
                "kind=story" in path -> """{"items":[{"id":"a","kind":"story"}],"nextCursor":"next"}"""
                else -> error("unexpected request: $path")
            }
        }), run)
        service.list(kind = "story")
        assertThrows(java.io.IOException::class.java) { runBlocking { service.list(true) } }
        assertEquals("story", service.listKind)
        assertEquals("next", service.cursor)
        fail = false
        service.list(true)
        val first = service.items!!.first()
        service.toggle("a", false)
        assertEquals(listOf("b"), service.items!!.map { it.getString("id") })
        service.restore(first)
        assertEquals(listOf("a", "b"), service.items!!.map { it.getString("id") })
        assertTrue("PUT users/me/favorites/a" in paths)
    }

    @Test fun previouslyReadPagesAccelerateFreshFavoriteMembershipChecks() = runBlocking {
        val ids = (1..150).map { it.toString().padStart(3, '0') }.toMutableList()
        val requested = mutableListOf<String>()
        val service = MyServices(api(Transport { _, path, _, _ ->
            requested += path
            val cursor = path.substringAfter("&cursor=", "")
            val rows = ids.filter { it > cursor }
            val page = rows.take(50)
            val result = json("items" to org.json.JSONArray(page.map { json("id" to it) }))
            if (rows.size > page.size) result.put("nextCursor", page.last())
            result.toString()
        }), run)
        service.check("150", "story")
        assertTrue(service.saved["150"] == true)
        assertEquals(3, requested.size)
        ids.remove("150")
        requested.clear()
        service.check("150", "story")
        assertTrue(service.saved["150"] == false)
        assertEquals(listOf("users/me/favorites?limit=50&kind=story&cursor=100"), requested)
        requested.clear()
        service.check("002", "story")
        assertTrue(service.saved["002"] == true)
        assertEquals(1, requested.size)
    }

    @Test fun generationOptOutIsAccountScopedAndBlocksNewAndRetriedJobs() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val user = requestKey()
        val setting = DeviceVoiceSetting(context, user)
        val family = FamilyDetails(Family("f", "가족", true), emptyList(), emptyList(), emptyList(), null)
        try {
            setting.enabled = false
            val server = StoryServer(api(Transport { _, _, _, _ -> error("새 음성 생성 요청이 전송됐어요") }), "f")
            val flow = HostedStoryFlow(context, family, user, server, run) {}
            assertFalse(flow.voiceSetting.enabled)
            flow.prepare()
            flow.prepare(true)
            assertTrue(DeviceVoiceSetting(context, requestKey()).enabled)
        } finally {
            runBlocking { clearUserFiles(context, user) }
        }
    }
}
