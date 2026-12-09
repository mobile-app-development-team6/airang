package com.airang.app.domain

import java.time.DayOfWeek
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.TemporalAdjusters

fun weekStart(day: LocalDate): LocalDate = day.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))

data class RecordReport(val week: List<ActivityRecord>) {
    private val plays = week.filter { it.kind == "놀이" }
    val playCount = plays.size
    val playMinutes = (plays.sumOf { it.durationSeconds } + 59) / 60
    val stories = week.count { it.kind == "동화" }
    val favoritePlay = plays.filter { it.reaction == "즐거워요" }.groupingBy { it.title }.eachCount().maxByOrNull { it.value }
    val voices = week.filter { it.kind == "동화" }.flatMap { it.voiceOwnerIds }.groupingBy { it }.eachCount()

    companion object {
        fun forWeek(records: List<ActivityRecord>, day: LocalDate, zone: ZoneId = ZoneId.systemDefault()): RecordReport {
            val monday = weekStart(day)
            val from = monday.atStartOfDay(zone).toInstant().toEpochMilli()
            val until = monday.plusWeeks(1).atStartOfDay(zone).toInstant().toEpochMilli()
            return RecordReport(records.filter { it.createdAt >= from && it.createdAt < until })
        }
    }
}
