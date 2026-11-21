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

    @Test fun favoriteMembershipUsesOneFreshLookupAndPreservesMissingContentErrors() = runBlocking {
        var selected = true
        val paths = mutableListOf<String>()
        val service = MyServices(api(Transport { method, path, _, _ ->
            paths += "$method $path"
            if (path.endsWith("/deleted")) throw ApiError(404, "CONTENT_NOT_FOUND")
            json("contentId" to "150", "favorite" to selected).toString()
        }), run)
        service.check("150")
        assertEquals(true, service.saved["150"])
        selected = false
        service.check("150")
        assertEquals(false, service.saved["150"])
        try {
            service.check("deleted")
            fail("A missing item cannot be added to favorites")
        } catch (e: ApiError) { assertEquals(404, e.status) }
        assertNull(service.saved["deleted"])
        assertEquals(listOf("GET users/me/favorites/150", "GET users/me/favorites/150", "GET users/me/favorites/deleted"), paths)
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
