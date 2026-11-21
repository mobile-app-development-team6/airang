package com.airang.app.hosted

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.ui.AirangTheme
import java.time.Instant
import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class HostedMemoryEditorTest {
    @get:Rule val compose = createComposeRule()
    private val writes = mutableListOf<JSONObject>()
    private val api = HostedApi(Transport { _, _, body, _ ->
        writes += checkNotNull(body)
        json("id" to "memory").toString()
    }, MemorySessions().apply { save(Tokens("a", "r", Long.MAX_VALUE)) })
    private val request: (suspend () -> Unit) -> Unit = { runBlocking { it() } }
    private val family = FamilyDetails(Family("f", "테스트 가족", true), emptyList(),
        listOf(Child("child", "구름", "2022-01-01")), emptyList(), null)
    private val workspace = FamilyWorkspace(InstrumentationRegistry.getInstrumentation().targetContext,
        family, requestKey(), api, MyServices(api, request), request) {}

    private fun open(record: JSONObject? = null) {
        workspace.record = record
        workspace.editor(record != null)
        compose.setContent {
            AirangTheme {
                if (workspace.screen == "editor") RecordEditor(workspace, false, null)
            }
        }
    }

    private fun field(label: String, value: String) {
        compose.onNodeWithTag(label).performScrollTo().performTextReplacement(value)
    }

    @Test fun newMemorySendsMinutesAsSecondsAndUsesSeoulCalendarDate() {
        val firstDay = LocalDate.now(korea)
        open()
        field("제목", "놀이 기록")
        field("함께한 시간(분)", "12")
        compose.onNodeWithText("즐거워요").performScrollTo().performClick()
        compose.onNodeWithText("기억 저장하기").performClick()

        val payload = writes.single()
        assertEquals(720, payload.getInt("durationSeconds"))
        val day = Instant.parse(payload.getString("happenedAt")).atZone(korea)
        assertTrue(day.toLocalDate() in firstDay..LocalDate.now(korea))
        assertEquals(java.time.LocalTime.MIDNIGHT, day.toLocalTime())
        assertEquals("child", payload.getString("childId"))
    }

    @Test fun editingOnlyMemoPreservesLegacySecondsAndOriginalDate() {
        open(json("id" to "memory", "version" to 2, "childId" to "child", "title" to "지난 기억",
            "durationSeconds" to 77, "reaction" to "즐거워요", "memo" to "기존 메모",
            "happenedAt" to "2025-01-01T15:00:00Z"))
        compose.onNodeWithTag("제목").assertIsNotEnabled()
        field("기억할 이야기", "메모만 수정")
        compose.onNodeWithText("기억 저장하기").performClick()

        val payload = writes.single()
        assertEquals(77, payload.getInt("durationSeconds"))
        assertEquals(2, payload.getInt("version"))
        assertEquals("메모만 수정", payload.getString("memo"))
        assertFalse(payload.has("happenedAt"))
        assertFalse(payload.has("title"))
    }
}
