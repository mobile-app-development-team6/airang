package com.airang.app.hosted

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.ui.AirangTheme
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import java.io.IOException

class HostedReviewRecoveryTest {
    @get:Rule val compose = createComposeRule()

    private fun workspace(transport: Transport, user: String = requestKey(), familyId: String = "family"): FamilyWorkspace {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val api = HostedApi(transport, MemorySessions().apply { save(Tokens(user, "refresh", Long.MAX_VALUE)) })
        val run: (suspend () -> Unit) -> Unit = { block -> runBlocking { block() } }
        return FamilyWorkspace(context, FamilyDetails(Family(familyId, "가족", true), emptyList(), emptyList(), emptyList(), null),
            user, api, MyServices(api, run), run) {}.apply {
                record = json("id" to "trip", "photoMediaIds" to JSONArray())
                screen = "detail"
            }
    }

    private fun review(state: String = "draft", version: Int = 1, body: String = "처음 문안", photos: List<String> = emptyList()) =
        json("id" to "r", "state" to state, "title" to "산책", "body" to body, "neighborhood" to "상도동",
            "version" to version, "photoMediaIds" to JSONArray(photos))

    private fun preview(row: JSONObject) = json("id" to row.getString("id"), "state" to row.getString("state"),
        "version" to row.getInt("version"), "enabled" to false, "selectedImageCount" to row.ids("photoMediaIds").size,
        "publicPreview" to ReviewText.read(row).json().put("authorAlias", "나들이 이웃")).toString()

    @Test fun publishPolicyChangeStopsFurtherPublishesAndKeepsPrivatePreview() {
        var reason = "SERVICE_UNAVAILABLE"
        var posts = 0
        val row = review()
        val f = workspace(Transport { method, path, _, _ ->
            when {
                method == "GET" && path == "reviews/r/preview" -> JSONObject(preview(row)).put("enabled", true).toString()
                method == "POST" && path == "reviews/r/publish" -> {
                    posts++
                    throw ApiError(503, reason)
                }
                else -> error("$method $path")
            }
        })
        f.outings.own("r")
        assertThrows(ApiError::class.java) { f.outings.publish(true, false) }
        assertEquals(true, f.outings.policy)
        reason = "PUBLIC_SHARING_DISABLED"
        assertThrows(ApiError::class.java) { f.outings.publish(true, false) }
        assertEquals(false, f.outings.policy)
        assertFalse(f.outings.preview!!.getBoolean("enabled"))
        assertEquals("draft", f.outings.preview!!.getString("state"))
        assertThrows(IllegalArgumentException::class.java) { f.outings.publish(true, false) }
        assertEquals(2, posts)
    }

    @Test fun existingPublishedEditRefreshesFamilyPolicyWhenSharingStops() {
        var enabled = true
        var policyReads = 0
        val row = review(state = "published")
        val f = workspace(Transport { method, path, _, _ ->
            when {
                path.endsWith("/review-policy") -> { policyReads++; json("enabled" to enabled).toString() }
                path.endsWith("/activities/trip/review") -> json("review" to row).toString()
                path == "reviews/r/preview" -> JSONObject(preview(row)).put("enabled", enabled).toString()
                method == "PATCH" && path == "reviews/r" -> {
                    enabled = false
                    throw ApiError(503, "PUBLIC_SHARING_DISABLED")
                }
                else -> error("$method $path")
            }
        })
        f.outings.draft()
        f.outings.editPreview()
        f.outings.change("산책", "내 문안", "상도동", true)
        assertEquals(2, policyReads)
        assertEquals(false, f.outings.policy)
        assertEquals("reviewEdit", f.screen)
        assertEquals(ReviewSync.CHANGED, f.outings.reviewSync)
        f.outings.confirmLatestReview()
        assertThrows(IllegalArgumentException::class.java) { f.outings.change("산책", "내 문안", "상도동", true) }
    }

    @Test fun lookupFailureNeverStartsCreationAndPublishedOrHiddenOpenInManagement() {
        var row = review()
        var failure: Exception? = IOException("offline")
        val f = workspace(Transport { method, path, _, _ ->
            check(method == "GET")
            when (path) {
                "families/family/review-policy" -> """{"enabled":false}"""
                "families/family/activities/trip/review" -> {
                    failure?.let { throw it }
                    json("review" to row).toString()
                }
                "reviews/r/preview" -> preview(row)
                else -> error(path)
            }
        })
        assertThrows(IOException::class.java) { f.outings.draft() }
        assertEquals("detail", f.screen)
        failure = ApiError(404, "REVIEW_NOT_FOUND")
        assertThrows(ApiError::class.java) { f.outings.draft() }
        assertEquals("detail", f.screen)
        failure = null
        for (state in listOf("published", "hidden")) {
            row = review(state = state)
            f.outings.draft()
            assertEquals("preview", f.screen)
            assertEquals(state, f.outings.preview!!.getString("state"))
            f.back()
            assertEquals("detail", f.screen)
        }
    }

    @Test fun unknownCreateSurvivesReentryReusesExactBodyAndRecoversCommittedDraftWithoutAnotherPost() {
        val requests = mutableListOf<String>()
        var recoveryOffline = false
        var stored: JSONObject? = null
        val transport = Transport { method, path, body, _ ->
            when {
                path.endsWith("/review-policy") -> """{"enabled":false}"""
                path.endsWith("/activities/trip/review") -> {
                    if (recoveryOffline) throw IOException("lookup offline")
                    json("review" to (stored ?: JSONObject.NULL)).toString()
                }
                method == "POST" && path.endsWith("/review-drafts") -> {
                    val sent = checkNotNull(body)
                    requests += sent.toString()
                    if (requests.size == 1) recoveryOffline = true
                    else stored = review(body = sent.getString("body"), photos = sent.ids("photoMediaIds"))
                    throw IOException("response lost")
                }
                path == "reviews/r/preview" -> preview(checkNotNull(stored))
                else -> error(path)
            }
        }
        val owner = requestKey()
        val first = workspace(transport, owner).outings
        first.draft()
        val photos = listOf("y", "a")
        assertThrows(IOException::class.java) { first.previewDraft("산책", "우리 문안", "상도동", photos) }
        assertEquals(ReviewSync.NEEDS_LOOKUP, first.reviewSync)
        assertThrows(IllegalStateException::class.java) { first.previewDraft("산책", "우리 문안", "상도동", photos) }
        recoveryOffline = false
        for (other in listOf(workspace(transport), workspace(transport, owner, "other-family"))) {
            other.outings.draft()
            assertNull(other.outings.pendingReviewInput)
        }
        val next = workspace(transport, owner)
        next.outings.draft()
        assertEquals(requests.single(), next.outings.pendingReviewInput.toString())
        next.outings.previewDraft("산책", "우리 문안", "상도동", photos)
        assertEquals(2, requests.size)
        assertEquals(requests[0], requests[1])
        assertEquals("preview", next.screen)
        assertEquals(photos, next.outings.editorReview!!.photos)
        val otherDevice = workspace(transport, owner)
        otherDevice.outings.draft()
        assertEquals("draft", otherDevice.screen)
        assertEquals("우리 문안", otherDevice.outings.editorReview!!.text.body)
        assertNull(otherDevice.outings.pendingReviewInput)
    }

    @Test fun duplicateCreateRestoresExistingReviewAndOnlyAnExplicitNewWriteUsesANewKey() {
        var stored: JSONObject? = null
        val keys = mutableListOf<String>()
        val f = workspace(Transport { method, path, body, _ ->
            when {
                path.endsWith("/review-policy") -> """{"enabled":false}"""
                path.endsWith("/activities/trip/review") -> json("review" to (stored ?: JSONObject.NULL)).toString()
                method == "POST" && path.endsWith("/review-drafts") -> {
                    keys += checkNotNull(body).getString("idempotencyKey")
                    if (keys.size == 1) {
                        stored = review(version = 4, body = "먼저 저장된 문안", photos = listOf("b", "a"))
                        throw ApiError(409, "REVIEW_ALREADY_EXISTS")
                    }
                    stored = review(body = "새로운 문안")
                    """{"id":"r"}"""
                }
                path == "reviews/r/preview" -> preview(checkNotNull(stored))
                else -> error("$method $path")
            }
        })
        f.outings.draft()
        f.outings.previewDraft("산책", "새로운 문안", "상도동", emptyList())
        assertEquals("draft", f.screen)
        assertEquals(ReviewSync.CHANGED, f.outings.reviewSync)
        assertEquals(4, f.outings.editorReview!!.version)
        assertEquals("먼저 저장된 문안", f.outings.editorReview!!.text.body)
        assertEquals(listOf("b", "a"), f.outings.editorReview!!.photos)
        assertThrows(IllegalStateException::class.java) {
            f.outings.previewDraft("산책", "새로운 문안", "상도동", emptyList())
        }
        f.back()
        stored = null
        f.outings.draft()
        assertNull(f.outings.editorReview)
        f.outings.previewDraft("산책", "새로운 문안", "상도동", emptyList())
        assertEquals(2, keys.distinct().size)
        assertEquals("preview", f.screen)
    }

    @Test fun disabledSharingCanEditPrivateDraftAndConflictKeepsTypedBodyUntilLatestVersionConfirmed() {
        var row = review()
        val versions = mutableListOf<Int>()
        val f = workspace(Transport { method, path, body, _ ->
            when {
                path.endsWith("/review-policy") -> """{"enabled":false}"""
                path.endsWith("/activities/trip/review") -> json("review" to row).toString()
                method == "PATCH" && path == "reviews/r" -> {
                    val fields = checkNotNull(body)
                    versions += fields.getInt("version")
                    assertTrue(fields.getBoolean("consent"))
                    assertFalse(fields.has("photoMediaIds"))
                    if (versions.size == 1) {
                        row = review(version = 2, body = "다른 기기의 수정")
                        throw ApiError(409, "REVIEW_VERSION_OR_STATE")
                    }
                    row = review(version = 3, body = fields.getString("body"))
                    preview(row)
                }
                else -> error("$method $path")
            }
        })
        f.outings.draft()
        compose.setContent { AirangTheme { HostedOutingDetails(f, false, null, {}, {}) } }
        val input = compose.onNodeWithTag("outing_public_body")
        input.assertTextEquals("처음 문안").performScrollTo().performTextReplacement("이 기기의 수정")
        fun consent() = compose.onNodeWithText("이 문안을 후기 초안으로 저장하는 데 동의합니다.").performScrollTo().performClick()
        val save = compose.onNodeWithTag("outing_primary")
        consent()
        save.performClick()
        input.assertTextEquals("이 기기의 수정")
        compose.onNodeWithText("다른 기기의 수정", substring = true).assertExists()
        save.assertIsNotEnabled()
        compose.onNodeWithText("작성 중인 문안으로 계속").performScrollTo().performClick()
        save.assertIsNotEnabled()
        consent()
        save.performClick()
        compose.waitForIdle()
        assertEquals(listOf(1, 2), versions)
        assertEquals("preview", f.screen)
        assertEquals("이 기기의 수정", row.getString("body"))
        assertEquals(3, f.outings.preview!!.getInt("version"))
        compose.onNodeWithText("후기 공개 게시").assertDoesNotExist()
    }
}
