package com.airang.app.hosted

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.ui.AirangTheme
import java.io.IOException
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class HostedFamilyDraftRecoveryTest {
    @get:Rule val compose = createComposeRule()
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val user = requestKey()
    private val other = requestKey()
    private val family = requestKey()
    private val writes = mutableListOf<JSONObject>()
    private var fail = true
    private var rejection: ApiError? = null

    private fun workspace(actor: String = user, familyId: String = family): FamilyWorkspace {
        val family = FamilyDetails(Family(familyId, "기록 가족", true), emptyList(),
            listOf(Child("a", "봄", "2021-01-01"), Child("b", "여름", "2023-01-01")), emptyList(), null)
        val api = HostedApi(Transport { _, _, body, _ ->
            writes += checkNotNull(body)
            rejection?.let { throw it }
            if (fail) throw IOException("저장 응답 유실")
            json("id" to "saved").toString()
        }, MemorySessions().apply { save(Tokens("a", "r", Long.MAX_VALUE)) })
        val run: (suspend () -> Unit) -> Unit = { action -> runBlocking { action() } }
        return FamilyWorkspace(context, family, actor, api, MyServices(api, run), run) {}
    }

    @After fun cleanUp() {
        FamilyRecordDrafts.clearUser(context, user)
        FamilyRecordDrafts.clearUser(context, other)
    }

    @Test fun memoryInputsResumeFromTheListOnlyInTheirOwnFamily() {
        var current by mutableStateOf(workspace().apply { editor(false) })
        compose.setContent {
            AirangTheme {
                if (current.screen == "editor") RecordEditor(current, false, null)
                else FamilyDraftButtons(current, true, current::resumeEntry)
            }
        }
        compose.onNodeWithTag("제목").performScrollTo().performTextReplacement("산책")
        compose.onNodeWithTag("기억할 이야기").performScrollTo().performTextReplacement("다음에 이어 쓸 메모")
        compose.onNode(hasClickAction() and hasText("여름")).performScrollTo().performClick()
        compose.onNodeWithText("즐거워요").performScrollTo().performClick()
        compose.runOnIdle { current = workspace() }
        assertTrue(workspace(other).drafts.saved.isEmpty())
        assertTrue(workspace(familyId = "other-family").drafts.saved.isEmpty())
        compose.onNodeWithText("가족 기억 이어서 작성 · 산책").performClick()
        compose.onNodeWithTag("제목").assertTextEquals("산책")
        compose.onNodeWithTag("기억할 이야기").assertTextEquals("다음에 이어 쓸 메모")
        compose.runOnIdle { fail = false }
        compose.onNodeWithText("기억 저장하기").performClick()
        compose.runOnIdle {
            assertEquals("a", writes.single().getString("childId"))
            assertEquals(listOf("b"), writes.single().ids("additionalChildIds"))
            assertEquals("detail", current.screen)
            assertTrue(workspace().drafts.saved.isEmpty())
        }
    }

    @Test fun directVisitSavesAllSelectedChildrenWithoutChangingSearchSelection() {
        val desk = workspace()
        desk.outings.visit(false)
        fail = false
        compose.setContent {
            AirangTheme {
                if (desk.screen == "visit") HostedOutingDetails(desk, false, null, {}) {}
            }
        }
        compose.onNodeWithTag("방문 장소").performScrollTo().performTextReplacement("근처 공원")
        val spring = compose.onNodeWithText("봄")
        val summer = compose.onNodeWithText("여름")
        spring.performScrollTo().assertIsOn().assertIsNotEnabled()
        summer.performScrollTo().performClick()
        spring.performScrollTo().performClick()
        summer.assertIsOn().assertIsNotEnabled()
        spring.performScrollTo().performClick()
        spring.assertIsOn().assertIsEnabled()
        summer.assertIsOn().assertIsEnabled()
        compose.onNodeWithTag("방문 시간(분)").performScrollTo().performTextReplacement("20")
        compose.onNodeWithText("즐거워요").performScrollTo().performClick()
        compose.onNodeWithText("가족 기록에 저장").performClick()
        compose.runOnIdle {
            val saved = writes.single()
            assertEquals("b", saved.getString("childId"))
            assertEquals(listOf("a"), saved.ids("additionalChildIds"))
            assertEquals("근처 공원", saved.getString("title"))
            assertFalse(saved.has("contentId"))
            assertEquals("outingSaved", desk.screen)
            assertTrue(desk.outings.additionalChildren.isEmpty())
        }
    }

    @Test fun failedCatalogVisitRestoresTargetAndRetriesTheSameWrite() {
        var f = workspace()
        f.outings.place = json("id" to "place", "title" to "놀이터", "neighborhood" to "상도동")
        f.outings.visit(true)
        f.changeEntry { it.copy(child = "b", day = "2026-02-03", minutes = "7", memo = "미끄럼틀", reaction = "즐거워요") }
        val original = f.entry!!
        assertThrows(IOException::class.java) { f.outings.saveVisit() }
        f = workspace()
        f.resumeEntry(original.slot)
        assertEquals("visit", f.screen)
        assertEquals(original.key, f.entry!!.key)
        assertEquals(original.fields, f.entry!!.fields)
        assertNotNull(f.entry!!.pendingCreate)
        f.changeEntry { it.copy(memo = "응답 유실 뒤 다른 내용") }
        assertEquals(original.fields.memo, f.entry!!.fields.memo)
        assertEquals("place", f.outings.place!!.getString("id"))
        assertEquals("b", f.entry!!.fields.child)
        fail = false
        f.outings.saveVisit()
        assertEquals(writes.first().toString(), writes.last().toString())
        assertEquals("place", writes.last().getString("contentId"))
        assertEquals("outingSaved", f.screen)
        assertTrue(workspace().drafts.saved.isEmpty())
    }

    @Test fun rejectedInputCanBeAmendedAndResentAfterRestart() {
        var f = workspace()
        f.editor(false)
        f.changeEntry { it.copy(title = "이전 제목", reaction = "즐거워요") }
        fun save() {
            val draft = f.entry!!
            f.save(json("title" to draft.fields.title, "reaction" to draft.fields.reaction), emptyList(), emptyList(), draft.key)
        }
        rejection = ApiError(400, "INVALID_REQUEST")
        assertThrows(ApiError::class.java) { save() }
        f = workspace()
        f.resumeEntry("memory")
        assertNull(f.entry!!.pendingCreate)
        f.changeEntry { it.copy(title = "수정한 제목") }
        rejection = null
        fail = false
        save()
        assertEquals("수정한 제목", writes.last().getString("title"))
        assertEquals(writes.first().getString("idempotencyKey"), writes.last().getString("idempotencyKey"))
        assertTrue(workspace().drafts.saved.isEmpty())
    }

    @Test fun editingRestoresTheOriginalVersionAndDiscardRemovesOnlyThatTarget() {
        var f = workspace()
        f.record = json("id" to "record", "version" to 4, "familyId" to family, "authorId" to user,
            "childId" to "b", "title" to "오래된 기억", "memo" to "기존", "reaction" to "즐거워요",
            "durationSeconds" to 73, "happenedAt" to "2026-02-01T15:00:00Z")
        f.editor(true)
        f.changeEntry { it.copy(memo = "수정 중") }
        f.outings.visit(false)
        f.changeEntry { it.copy(title = "별도 방문") }
        f = workspace()
        f.resumeEntry("edit/record")
        assertTrue(f.editing)
        assertEquals("수정 중", f.entry!!.fields.memo)
        assertEquals(4, f.record!!.getInt("version"))
        f.back()
        assertEquals(setOf("visit/manual"), workspace().drafts.saved.keys)
    }
}
