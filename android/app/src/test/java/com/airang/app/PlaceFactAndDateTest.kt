package com.airang.app

import com.airang.app.ui.dayLabel
import com.airang.app.ui.leadingDays
import com.airang.app.ui.placeFactLines
import com.airang.app.ui.weekdayLabel
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PlaceFactAndDateTest {
    private val fee = "개인 아동 1인 2,000원, 단체 아동 1인 1,000원; 보호자·인솔자 무료; 선택 돌봄료 별도"
    private val hours = "월~금 09:50~11:50 / 13:30~15:30 / 16:00~18:00; 토 09:10~11:00 / 11:10~13:00 / 14:10~16:00 / 16:10~18:00"

    @Test fun aFeeIsSplitAtItsSemicolons() {
        assertEquals(listOf(listOf("개인 아동 1인 2,000원, 단체 아동 1인 1,000원"), listOf("보호자·인솔자 무료"), listOf("선택 돌봄료 별도")),
            placeFactLines(fee))
    }

    @Test fun openingHoursAreGroupedByDaysWithOneTimePerLine() {
        assertEquals(listOf(listOf("월~금 09:50~11:50", "13:30~15:30", "16:00~18:00"),
            listOf("토 09:10~11:00", "11:10~13:00", "14:10~16:00", "16:10~18:00")), placeFactLines(hours))
    }

    @Test fun onlyTheSeparatorsAreRemoved() {
        for (text in listOf(fee, hours, "2020~2026년생 영유아(2026년 기준); 취학 전 조건·초등생 제한은 지점 원문 적용"))
            assertEquals(text, placeFactLines(text).joinToString("; ") { it.joinToString(" / ") })
    }

    @Test fun aValueWithoutSeparatorsStaysOneLine() {
        assertEquals(listOf(listOf("확인 필요")), placeFactLines("확인 필요"))
        assertEquals(listOf(listOf("일, 공휴일")), placeFactLines(" 일, 공휴일 "))
        assertEquals(emptyList<List<String>>(), placeFactLines(" ; "))
        // A slash without spaces around it is part of the wording, not a separator.
        assertEquals(listOf(listOf("주차 가능/유료")), placeFactLines("주차 가능/유료"))
    }

    @Test fun daysAreSeparatedFromTheFirstTimeOnlyWhenATimeFollows() {
        assertEquals("월~금" to "09:50~11:50", leadingDays("월~금 09:50~11:50"))
        assertEquals("토" to "9:10~11:00", leadingDays("토 9:10~11:00"))
        assertNull(leadingDays("평일 오전 10시부터"))
        assertNull(leadingDays("09:00~18:00"))
        assertNull(leadingDays("보호자·인솔자 무료"))
    }

    @Test fun datesAreWrittenAsMonthAndDayWithTheYearWhenItDiffers() {
        val today = LocalDate.of(2026, 11, 23)
        assertEquals("11월 18일", dayLabel("2026-11-18", today))
        assertEquals("2025년 3월 2일", dayLabel("2025-03-02", today))
        assertEquals("11월 23일", dayLabel(today, today))
        assertEquals("미확인", dayLabel("미확인", today))
        assertEquals("", dayLabel("", today))
    }

    @Test fun weekdaysAreNamedInKoreanFromMonday() {
        val monday = LocalDate.of(2026, 11, 23)
        assertEquals(listOf("월", "화", "수", "목", "금", "토", "일"), (0L..6L).map { weekdayLabel(monday.plusDays(it)) })
    }
}
