package com.airang.app

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.dp
import com.airang.app.ui.AirangTheme
import com.airang.app.ui.PlaceDetailContent
import com.airang.app.ui.WeekDayBars
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class PlaceDetailAndWeekBarsTest {
    @get:Rule val compose = createComposeRule()

    private val fee = "개인 아동 1인 2,000원, 단체 아동 1인 1,000원; 보호자·인솔자 무료; 선택 돌봄료 별도"
    private val hours = "월~금 09:50~11:50 / 13:30~15:30 / 16:00~18:00; 토 09:10~11:00 / 11:10~13:00 / 14:10~16:00 / 16:10~18:00"

    private fun showPlace() = compose.setContent {
        AirangTheme {
            Column(Modifier.width(360.dp).verticalScroll(rememberScrollState())) {
                PlaceDetailContent("서울형 키즈카페 동작구 상도4동 1호점", "예약 회차에 이용하는 공공 실내 놀이공간이에요.", listOf("실내"),
                    listOf("요금" to fee, "운영시간" to hours, "휴관일" to "일, 공휴일"), "서울 동작구 성대로 1", "동작구청",
                    "2026-11-18", null, {}) {}
            }
        }
    }

    @Test fun aValueGetsTheFullWidthUnderItsLabelAndIsReadInItsOriginalWording() {
        showPlace()
        compose.onNodeWithContentDescription("요금, $fee").assertExists()
        compose.onNodeWithContentDescription("운영시간, $hours").assertExists()
        val card = compose.onNodeWithTag("place_fact_요금").fetchSemanticsNode().boundsInRoot
        // Each part of the fee is one line: label, then three lines, in a fact as wide as the card's content.
        val texts = compose.onNodeWithTag("place_fact_요금", useUnmergedTree = true).onChildren().fetchSemanticsNodes()
        assertEquals(4, texts.size)
        assertTrue(texts.all { it.boundsInRoot.left == card.left })
        assertTrue("labels sit above their values", texts[0].boundsInRoot.bottom <= texts[1].boundsInRoot.top)
        assertTrue("a value line may use the whole width", texts[1].boundsInRoot.width > card.width * .6f)
    }

    @Test fun timesOfTheSameDaysLineUpInOneColumn() {
        showPlace()
        fun left(text: String) = compose.onNode(hasText(text) and hasAnyAncestor(hasTestTag("place_fact_운영시간")), useUnmergedTree = true)
            .fetchSemanticsNode().boundsInRoot.left
        val times = listOf("09:50~11:50", "13:30~15:30", "16:00~18:00", "09:10~11:00", "16:10~18:00").map(::left)
        assertEquals(1, times.distinct().size)
        assertTrue(left("월~금") < times.first() && left("토") == left("월~금"))
    }

    @Test fun aSingleTagTakesOnlyTheRoomItNeedsAndTheCheckedDateIsNotRawIso() {
        showPlace()
        val row = compose.onNodeWithTag("place_tags").fetchSemanticsNode().boundsInRoot
        val tag = compose.onNodeWithText("실내").fetchSemanticsNode().boundsInRoot
        assertTrue("the tag is ${tag.width} wide in a row of ${row.width}", tag.width < row.width / 3)
        compose.onNodeWithText("2026-11-18", substring = true).assertDoesNotExist()
        compose.onNodeWithText("11월 18일", substring = true).assertExists()
    }

    @Test fun theWeekIsSevenWeekdayColumnsWithTheSameNumbersAsText() {
        val monday = LocalDate.of(2026, 11, 23)
        compose.setContent { AirangTheme { Column(Modifier.width(360.dp)) { WeekDayBars(monday, listOf(2, 0, 0, 1, 0, 3, 0), today = monday) } } }
        val days = listOf("11월 23일 월요일 2회", "11월 24일 화요일 0회", "11월 25일 수요일 0회", "11월 26일 목요일 1회",
            "11월 27일 금요일 0회", "11월 28일 토요일 3회", "11월 29일 일요일 0회")
        val columns = days.map { compose.onNodeWithContentDescription(it).assertExists().fetchSemanticsNode().boundsInRoot }
        assertEquals(columns.map { it.left }.sorted(), columns.map { it.left })
        assertTrue("the seven columns share the width", columns.maxOf { it.width } - columns.minOf { it.width } <= 1f)
        compose.onNodeWithText("2026-11-23", substring = true).assertDoesNotExist()
        // The labels a sighted reader sees: weekdays under the bars, counts above the days that have any.
        for (weekday in listOf("월", "화", "수", "목", "금", "토", "일"))
            compose.onNode(hasText(weekday) and hasAnyAncestor(hasTestTag("week_bars")), useUnmergedTree = true).assertExists()
        compose.onNode(hasText("3") and hasAnyAncestor(hasTestTag("week_bars")), useUnmergedTree = true).assertExists()
    }
}
