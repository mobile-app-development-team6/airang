package com.airang.app

import com.airang.app.domain.ActivityRecord
import com.airang.app.ui.missingHint
import com.airang.app.ui.recordSummary
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RecordWordingTest {
    private fun record(kind: String, seconds: Long = 0, child: String = "지우") =
        ActivityRecord("id", "play", "제목", 0L, seconds, "즐거워요", "", childName = child, kind = kind)

    @Test fun aRecordWithoutAMemoSaysWhatKindOfTimeItWas() {
        assertEquals("지우와 함께 12분 동안 놀았어요.", recordSummary(record("놀이", 720)))
        assertEquals("구름과 함께 10분 28초 동안 놀았어요.", recordSummary(record("놀이", 628, "구름")))
        assertEquals("지우와 함께 끝까지 들었어요.", recordSummary(record("동화")))
        assertEquals("지우와 함께 다녀왔어요.", recordSummary(record("나들이")))
        assertEquals("함께한 순간을 남겼어요.", recordSummary(record("기억")))
    }

    @Test fun aRecordWithoutAChildOrADurationStillReadsAsASentence() {
        assertEquals("함께 놀았어요.", recordSummary(record("놀이", 0, " ")))
        assertEquals("함께 다녀왔어요.", recordSummary(record("나들이", child = "")))
    }

    @Test fun theSaveHintNamesWhatIsMissingWithTheRightParticle() {
        assertEquals("방문 시간을 남기면 저장할 수 있어요.", missingHint(listOf("방문 시간")))
        assertEquals("가족의 반응, 함께 간 아이를 남기면 저장할 수 있어요.", missingHint(listOf("가족의 반응", "함께 간 아이")))
        assertNull(missingHint(emptyList()))
    }
}
