package com.airang.app

import com.airang.app.domain.*
import org.junit.Assert.*
import org.junit.Test

class StoryProviderTest {
    @Test fun localStoryUsesRecordedFactsAndOptionalMemo() {
        val record = ActivityRecord("id", "cups", "종이컵 마음 탑", 0, 61, "즐거워요", "함께 웃었어요.")
        val story = TemplateStoryProvider().summarize(record)
        assertTrue(story.contains(record.childName))
        assertTrue(story.contains(record.authorName))
        assertTrue(story.contains(record.title))
        assertTrue(story.contains("1분 1초"))
        assertTrue(TemplateStoryProvider().summarize(record.copy(durationSeconds = 1)).contains("함께한 1초,"))
        assertTrue(TemplateStoryProvider().summarize(record.copy(durationSeconds = 120)).contains("함께한 2분,"))
        assertTrue(story.contains(record.reaction))
        assertTrue(story.endsWith(record.memo))
        assertEquals(2, TemplateStoryProvider().summarize(record.copy(memo = "")).lines().size)
    }
}
