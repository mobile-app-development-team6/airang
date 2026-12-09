package com.airang.app

import com.airang.app.ui.WordJoiner
import com.airang.app.ui.keepWordsTogether
import com.airang.app.ui.longestGluedWord
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class WordBreakTest {
    private val j = WordJoiner
    private fun String.unglued() = replace(j.toString(), "")

    @Test fun syllablesOfAWordAreJoinedAndSpacesStayBreakable() {
        assertEquals("있${j}었${j}어${j}요${j}. 토${j}리${j}는", keepWordsTogether("있었어요. 토리는"))
    }

    @Test fun removingTheJoinersGivesBackTheText() {
        val story = "“창문으로만 봄을 보는 할머니께, 숲에서 제일 예쁜 소리를 보내고 싶어요.” 아기 토끼의 편지였어요.\n졸졸졸, 물소리가 봉투 속으로 들어올까요?"
        assertEquals(story, keepWordsTogether(story).unglued())
    }

    @Test fun digitsLettersAndMarksNextToHangulStayWithTheWord() {
        assertEquals("2${j}분", keepWordsTogether("2분"))
        assertEquals("AI${j}가", keepWordsTogether("AI가"))
        assertEquals("보${j}호${j}자${j}·${j}인${j}솔${j}자 무${j}료", keepWordsTogether("보호자·인솔자 무료"))
    }

    @Test fun textWithoutHangulIsReturnedAsItIs() {
        val plain = "caregiver@example.com 09:50~11:50"
        assertSame(plain, keepWordsTogether(plain))
        assertEquals("", keepWordsTogether(""))
    }

    @Test fun aWordTooLongForALineIsLeftBreakable() {
        val long = "가".repeat(13)
        assertEquals("$long 짧${j}은", keepWordsTogether("$long 짧은"))
        assertFalse(j in keepWordsTogether("가나다라마", longest = 4))
        assertTrue(j in keepWordsTogether("가나다라", longest = 4))
    }

    @Test fun everyKindOfSpaceIsKeptWhereItWas() {
        assertEquals("하${j}나\n둘  셋${j}넷​다${j}섯", keepWordsTogether("하나\n둘  셋넷​다섯"))
    }

    @Test fun combiningMarksAndSurrogatePairsAreNotSplit() {
        assertEquals("가́${j}나", keepWordsTogether("가́나"))
        assertEquals("🌙${j}달${j}님", keepWordsTogether("🌙달님"))
    }

    @Test fun largerTextAllowsShorterGluedWords() {
        assertTrue(longestGluedWord(14, 1f) > longestGluedWord(30, 1f))
        assertTrue(longestGluedWord(18, 1f) > longestGluedWord(18, 1.5f))
        assertEquals(4, longestGluedWord(48, 2f))
        assertEquals(16, longestGluedWord(10, 1f))
    }
}
