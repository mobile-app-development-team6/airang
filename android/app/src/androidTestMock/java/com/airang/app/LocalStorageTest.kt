package com.airang.app

import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.data.*
import com.airang.app.domain.*
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class LocalStorageTest {
    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext
    private val names = mutableListOf<String>()
    private fun preferenceName() = "issue3_test_${UUID.randomUUID()}".also { names += it }
    @After fun cleanup() { names.forEach(context::deleteSharedPreferences) }

    @Test fun recordsSurviveStorageRecreationAndDuplicateSave() = runBlocking {
        val name = preferenceName()
        val record = ActivityRecord("session-1", "cups", "종이컵 마음 탑", 1234, 61,
            "즐거워요", "한글 메모와 줄바꿈\n함께 웃었어요.", photoUri = "content://example/photo")
        val first = MockRepository(LocalRecordStorage(context, name), 0)
        first.save(record)
        val recreated = MockRepository(LocalRecordStorage(context, name), 0)
        recreated.save(record)
        assertEquals(listOf(record), recreated.records())
        recreated.save(record.copy(memo = "수정한 기억"), editing = true)
        assertEquals("수정한 기억", LocalRecordStorage(context, name).read().single().memo)
        recreated.delete(record.id)
        assertTrue(LocalRecordStorage(context, name).read().isEmpty())
    }

    @Test fun damagedRecordsReportFailureWithoutOverwritingExistingBytes() = runBlocking {
        val name = preferenceName()
        val prefs = context.getSharedPreferences(name, Context.MODE_PRIVATE)
        prefs.edit().putString("records", "not-json").commit()
        assertTrue(runCatching { LocalRecordStorage(context, name).read() }.isFailure)
        assertEquals("not-json", prefs.getString("records", null))
    }

    @Test fun sessionRoundTripPreservesConditionsAndDraftAcrossBoots() {
        val name = preferenceName()
        val draft = PlayDraft(id = "draft-1", playId = "cups", timer = PlayTimer(3000, 4000, 7),
            reaction = "즐거워요", minutesInput = "10", memo = "작성 중인 메모")
        val saved = RestoredSession(PlayConditions(minutes = 20, materials = setOf("종이컵", "블록")),
            draft, Screen.REFLECTION, "cups", "record-1")
        SessionStorage(context, name).save(saved)
        assertEquals(saved, SessionStorage(context, name).load(7))
        val rebooted = SessionStorage(context, name).load(8)
        assertEquals(saved.conditions, rebooted.conditions)
        assertEquals(draft.memo, rebooted.draft!!.memo)
        assertFalse(rebooted.draft!!.timer.running)
        assertEquals(3000L, rebooted.draft!!.timer.accumulatedMs)
    }

    @Test fun legacyDraftWithBlankTimeRestoresAsAReflection() {
        val name = preferenceName()
        val saved = RestoredSession(draft = PlayDraft(playId = "cups", timer = PlayTimer(bootCount = 7), memo = "작성 중"), screen = Screen.REFLECTION)
        SessionStorage(context, name).save(saved)
        val prefs = context.getSharedPreferences(name, Context.MODE_PRIVATE)
        val legacy = org.json.JSONObject(prefs.getString("session", null)!!)
        legacy.getJSONObject("draft").remove("finished")
        legacy.remove("conditionOrigin"); legacy.remove("recordFilter")
        prefs.edit().putString("session", legacy.toString()).commit()
        val restored = SessionStorage(context, name).load(7)
        assertTrue(restored.draft!!.finished)
        assertEquals("작성 중", restored.draft!!.memo)
        assertEquals("전체", restored.recordFilter)
        assertEquals(Screen.HOME, restored.conditionOrigin)
    }
}
