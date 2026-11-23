package com.airang.app.ui

import java.time.LocalDate

private val weekdays = listOf("월", "화", "수", "목", "금", "토", "일")

/** "월" … "일" for a date. */
internal fun weekdayLabel(day: LocalDate) = weekdays[day.dayOfWeek.value - 1]

/** A day as people write it: "11월 23일", with the year only when it is not this year. */
internal fun dayLabel(day: LocalDate, today: LocalDate = LocalDate.now()) =
    (if (day.year == today.year) "" else "${day.year}년 ") + "${day.monthValue}월 ${day.dayOfMonth}일"

/** The same for a stored "2026-11-23". Text that is not such a date is returned as it is. */
internal fun dayLabel(iso: String, today: LocalDate = LocalDate.now()): String =
    runCatching { LocalDate.parse(iso.trim()) }.getOrNull()?.let { dayLabel(it, today) } ?: iso
