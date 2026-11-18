package com.airang.app.hosted

import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.domain.PlayTimer
import java.io.IOException
import java.util.UUID
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class HostedPlayRetryTest {
    @Test fun failedNextPageKeepsEarlierRecordsAndRetriesItsOpaqueCursor() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val family = FamilyDetails(Family("family", "가족", true), emptyList(), emptyList(), emptyList(), null)
        var attempts = 0
        val transport = Transport { _, path, _, _ ->
            val first = path == "families/family/activities?limit=20"
            if (!first) {
                assertEquals("families/family/activities?limit=20&cursor=a%2Bb%3D", path)
                attempts++
                if (attempts == 1) throw IOException("page unavailable")
            }
            val id = if (first) "one" else "two"
            val item = json("id" to id, "title" to "놀이", "childName" to "아이", "authorName" to "가족",
                "durationSeconds" to 62, "reaction" to "즐거워요", "memo" to "", "happenedAt" to "2026-01-01T01:00:00Z")
            json("items" to JSONArray().put(item), "nextCursor" to (if (first) "a+b=" else JSONObject.NULL)).toString()
        }
        val api = HostedApi(transport, MemorySessions().apply { save(Tokens("a", "r", Long.MAX_VALUE)) })
        val flow = HostedPlayFlow(family, HostedPlayRepository(api, family.family.id),
            HostedPlayDraftStore(context, UUID.randomUUID().toString(), family.family.id),
            request = { runBlocking { it() } }, close = {})
        flow.records()
        assertTrue(runCatching { flow.loadPage(true) }.exceptionOrNull() is IOException)
        assertEquals(listOf("one"), flow.page!!.items.map { it.id })
        flow.loadPage(true)
        assertEquals(listOf("one", "two"), flow.page!!.items.map { it.id })
        assertNull(flow.page!!.next)
    }

    @Test fun lostResponseReopensFrozenDraftWithSameKeyAndPausedDuration() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val user = UUID.randomUUID().toString()
        fun store() = HostedPlayDraftStore(context, user, "family")
        val timer = PlayTimer(bootCount = store().boot).resume(500).pause(1500).resume(6500).pause(7500)
        val draft = HostedPlayDraft("child", "play", "놀이", timer, reaction = "즐거워요",
            finishedAt = "2026-01-01T00:00:00Z", memo = "기억", submitted = true)
        val requests = mutableListOf<String>()
        val transport = Transport { method, path, body, _ ->
            assertEquals("POST", method)
            assertEquals("families/family/activities", path)
            requests += body!!.toString()
            if (requests.size == 1) throw IOException("response lost")
            json("id" to "saved", "title" to draft.title, "childName" to "아이", "authorName" to "부모",
                "durationSeconds" to body.getInt("durationSeconds"), "reaction" to draft.reaction,
                "memo" to draft.memo, "happenedAt" to draft.finishedAt).toString()
        }
        val repo = HostedPlayRepository(HostedApi(transport, MemorySessions().apply {
            save(Tokens("access", "refresh", Long.MAX_VALUE))
        }), "family")
        try {
            store().save(draft, durable = true)
            assertTrue(runCatching { repo.complete(draft) }.exceptionOrNull() is IOException)
            val reopened = store().read()!!
            assertTrue(reopened.submitted)
            assertEquals(2, repo.complete(reopened).seconds)
            assertEquals(requests.first(), requests.last())
            assertEquals(draft.key, JSONObject(requests.last()).getString("idempotencyKey"))
            assertNull(HostedPlayDraftStore(context, "different", "family").read())
        } finally { store().clear() }
    }
}
