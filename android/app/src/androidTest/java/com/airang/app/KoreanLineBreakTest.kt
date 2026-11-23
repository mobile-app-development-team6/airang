package com.airang.app

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.airang.app.ui.AText
import com.airang.app.ui.AirangField
import com.airang.app.ui.AirangTheme
import com.airang.app.ui.LocalJoinsWords
import com.airang.app.ui.WordJoiner
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class KoreanLineBreakTest {
    @get:Rule val compose = createComposeRule()

    private val story = "느티나무 아래에는 도토리 모양의 우체통이 하나 있었어요. 비가 보슬보슬 내리는 아침, 우체부 다람쥐 토리가 뚜껑을 열었어요. " +
        "개구리가 개굴개굴 노래했지만, 봉투는 여전히 조용했어요. 보호자·인솔자 무료; 선택 돌봄료 별도"

    private fun layout(tag: String): TextLayoutResult {
        val results = mutableListOf<TextLayoutResult>()
        compose.onNodeWithTag(tag).fetchSemanticsNode().config.getOrNull(SemanticsActions.GetTextLayoutResult)!!.action!!(results)
        return results.single()
    }

    /** Every line but the last must end where the written text has a space. */
    private fun assertBreaksOnlyAtSpaces(tag: String, minLines: Int) {
        val result = layout(tag)
        val drawn = result.layoutInput.text.text
        assertTrue("expected several lines, got ${result.lineCount}", result.lineCount >= minLines)
        for (line in 0 until result.lineCount - 1) {
            val end = result.getLineEnd(line)
            assertTrue("line ${line + 1} ends inside a word: …${drawn.substring((end - 6).coerceAtLeast(0), end)}|",
                drawn[end - 1].isWhitespace())
        }
    }

    private fun show(joins: Boolean, width: Int = 260) = compose.setContent {
        AirangTheme {
            CompositionLocalProvider(LocalJoinsWords provides joins) {
                Column(Modifier.width(width.dp)) {
                    AText(story, 18, modifier = Modifier.testTag("body"))
                    AText("이 목소리를 더 이상 사용하지 않을까요?", 24, true, modifier = Modifier.testTag("title"), align = TextAlign.Center)
                }
            }
        }
    }

    @Test fun thePlatformBreaksKoreanBetweenWordsFromAndroid13() {
        if (android.os.Build.VERSION.SDK_INT < 33) return
        show(joins = false)
        assertBreaksOnlyAtSpaces("body", 6)
        assertBreaksOnlyAtSpaces("title", 2)
        assertEquals(story, layout("body").layoutInput.text.text)
    }

    @Test fun olderVersionsKeepWordsTogetherAndStillAnnounceTheWrittenText() {
        show(joins = true)
        assertBreaksOnlyAtSpaces("body", 6)
        assertBreaksOnlyAtSpaces("title", 2)
        assertTrue(WordJoiner in layout("body").layoutInput.text.text)
        compose.onNodeWithTag("body").assertTextEquals(story)
        compose.onNodeWithText("이 목소리를 더 이상 사용하지 않을까요?").assertExists()
        val announced = compose.onNodeWithTag("body").fetchSemanticsNode().config[SemanticsProperties.Text]
        assertEquals(listOf(story), announced.map { it.text })
    }

    @Test fun aTwoLineCentredTitleDoesNotLeaveOneWordAlone() {
        show(joins = false, width = 300)
        val result = layout("title")
        assertEquals(2, result.lineCount)
        val first = result.getLineRight(0) - result.getLineLeft(0)
        val second = result.getLineRight(1) - result.getLineLeft(1)
        assertTrue("lines are $first and $second wide", minOf(first, second) > maxOf(first, second) * .45f)
    }

    @Test fun typedTextKeepsItsContentAndBreaksBetweenWordsWhereThePlatformCan() {
        compose.setContent {
            AirangTheme { Column(Modifier.width(220.dp)) { AirangField("기억할 한 줄", "아이가 미끄럼틀을 정말 좋아했어요 다음에 또 가요", {}, "0 / 200자", tag = "memo") } }
        }
        compose.onNodeWithTag("memo").assertTextEquals("아이가 미끄럼틀을 정말 좋아했어요 다음에 또 가요")
        if (android.os.Build.VERSION.SDK_INT >= 33) assertBreaksOnlyAtSpaces("memo", 2)
    }
}
