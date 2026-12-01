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
            if (path.endsWith("/weekly-report")) return@Transport """{"activityCount":24,"byKind":{"play":17,"story":3}}"""
            val first = path == "families/family/activities?limit=5"
            if (!first) {
                assertEquals("families/family/activities?limit=5&cursor=a%2Bb%3D", path)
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
        assertEquals("놀이 17번 · 동화 3편 · 전체 기록 24개", flow.weekly)
        assertTrue(runCatching { flow.loadPage(true) }.exceptionOrNull() is IOException)
        assertEquals(listOf("one"), flow.page!!.items.map { it.id })
        flow.loadPage(true)
        assertEquals(listOf("two"), flow.page!!.items.map { it.id })
        assertNull(flow.page!!.next)
    }

    @Test fun attachedPhotoAndEditedDurationStayFrozenAfterAnAmbiguousSave() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val user = requestKey()
        val family = FamilyDetails(Family("f", "가족", true), emptyList(), listOf(Child("c", "하늘", "2022-01-01")), emptyList(), null)
        val store = HostedPlayDraftStore(context, user, "f")
        val posts = mutableListOf<String>()
        var uploads = 0
        val api = HostedApi(Transport { _, _, body, _ ->
            posts += checkNotNull(body).toString()
            if (posts.size == 1) throw IOException("응답 유실")
            json("id" to "saved", "title" to "놀이", "childName" to "하늘", "authorName" to "보호자",
                "durationSeconds" to body.getInt("durationSeconds"), "reaction" to body.getString("reaction"),
                "memo" to body.getString("memo"), "happenedAt" to body.getString("happenedAt")).toString()
        }, MemorySessions().apply { save(Tokens("a", "r", Long.MAX_VALUE)) })
        fun flow() = HostedPlayFlow(family, HostedPlayRepository(api, "f"), store, { action -> runBlocking { action() } }) {}
        try {
            store.save(HostedPlayDraft("c", "p", "놀이", PlayTimer(bootCount = store.boot), finishedAt = "2026-01-01T00:00:00Z"))
            val first = flow()
            first.reflect("즐거워요", "선택한 사진")
            first.minutes("2")
            first.photo("content://qa/photo")
            assertThrows(IOException::class.java) { first.submit { _, _ -> uploads++; "media-one" } }
            val reopened = flow()
            reopened.minutes("8")
            reopened.photo("")
            reopened.reflect("아쉬워요", "바뀐 메모")
            reopened.submit { _, _ -> error("이미 업로드한 사진") }
            assertEquals(1, uploads)
            assertEquals(posts.first(), posts.last())
            assertEquals(120, reopened.saved!!.seconds)
            assertEquals("media-one", JSONObject(posts.last()).getJSONArray("photoMediaIds").getString(0))
            assertNull(store.read())
        } finally { store.clear() }
    }

    @Test fun lostResponseReopensFrozenDraftWithSameKeyAndPausedDuration() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val user = UUID.randomUUID().toString()
        fun store() = HostedPlayDraftStore(context, user, "family")
        val timer = PlayTimer(bootCount = store().boot).resume(500).pause(1500).resume(6500).pause(7500)
        val draft = HostedPlayDraft("child", "play", "놀이", timer, reaction = "즐거워요",
            finishedAt = "2026-01-01T00:00:00Z", memo = "기억", submitted = true, photoMediaId = "photo", additionalChildren = listOf("sibling"))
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
            assertEquals("photo", JSONObject(requests.single()).getJSONArray("photoMediaIds").getString(0))
            assertEquals(2, repo.complete(reopened).seconds)
            assertEquals(requests.first(), requests.last())
            assertEquals(listOf("sibling"), JSONObject(requests.last()).ids("additionalChildIds"))
            assertEquals(draft.key, JSONObject(requests.last()).getString("idempotencyKey"))
            assertNull(HostedPlayDraftStore(context, "different", "family").read())
        } finally { store().clear() }
    }
}
