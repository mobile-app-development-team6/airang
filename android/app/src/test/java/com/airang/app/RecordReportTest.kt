package com.airang.app

import com.airang.app.domain.*
import java.time.*
import org.junit.Assert.*
import org.junit.Test

class RecordReportTest {
    @Test fun countsSavedSessionsWithinLocalWeekAndKeepsMemoriesOutOfPlayTime() {
        val zone = ZoneId.of("Asia/Seoul")
        val monday = LocalDate.of(2026, 11, 16)
        fun record(day: Int, kind: String) = ActivityRecord("id", "demo", "함께", monday.plusDays(day.toLong()).atStartOfDay(zone).toInstant().toEpochMilli(),
            600, "즐거워요", "", kind = kind)
        val records = listOf(record(-1, "놀이"), record(0, "놀이"), record(1, "기억"), record(2, "동화").copy(voiceOwnerIds = setOf("a", "b")),
            record(6, "동화").copy(voiceOwnerIds = setOf("a")), record(7, "놀이"))
        val report = RecordReport.forWeek(records, monday.plusDays(3), zone)
        assertEquals(4, report.week.size)
        assertEquals(1, report.playCount)
        assertEquals(10L, report.playMinutes)
        assertEquals(2, report.stories)
        assertEquals(mapOf("a" to 2, "b" to 1), report.voices)
        assertEquals(0, RecordReport.forWeek(records, monday.minusMonths(1), zone).week.size)
    }

    @Test fun disabledAiAllowsCachedAudioAndDirectRecording() = kotlinx.coroutines.test.runTest {
        val book = DemoStoryCatalog.all.first()
        val ai = VoiceChoice(VoiceKind.FAMILY, "family", "v1")
        val direct = VoiceChoice(VoiceKind.DIRECT, "reader", "clip")
        val casting = book.roles.associate { it.id to if (it.id == book.sentences.first().role) ai else direct }
        val first = book.sentences.first()
        val cached = PreparedSentence(StoryRules.cacheKey(book, first, ai, 1f), "cached")
        val session = ReadingSession(bookId = book.id, casting = casting, prepared = mapOf(first.id to cached))
        val generated = mutableListOf<VoiceKind>()
        val result = mutableMapOf<String, PreparedSentence>()
        val provider = object : SentenceAudioProvider {
            override fun exists(file: String) = file.isNotEmpty()
            override suspend fun prepare(book: StoryBook, sentence: StorySentence, choice: VoiceChoice, speed: Float, cacheKey: String): String {
                generated += choice.kind
                return "ready"
            }
        }
        StoryPreparation(provider) { false }.run(book, session) { id, prepared -> result[id] = prepared }
        assertFalse(first.id in result)
        assertTrue(VoiceKind.DIRECT in generated)
        assertFalse(VoiceKind.FAMILY in generated)
        assertTrue(result.values.any { it.error != null })
    }

    @Test fun namesRejectEmptyOversizeAndPunctuation() {
        assertTrue(IdentityRules.validProfileName("하루 아빠2"))
        listOf("  ", "!", "가".repeat(21)).forEach { assertFalse(IdentityRules.validProfileName(it)) }
    }
}
