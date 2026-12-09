package com.airang.app.ui

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.airang.app.*
import com.airang.app.domain.*
import java.time.*
import java.time.format.DateTimeFormatter

private fun dateOf(epoch: Long, zone: ZoneId): LocalDate = Instant.ofEpochMilli(epoch).atZone(zone).toLocalDate()

@Composable fun CompleteScreen(s: AppState, vm: AirangViewModel, onStories: ((Boolean) -> Unit)? = null) {
    CompletionArt()
    val r = s.record
    if (r != null) {
        CompletedRecord(r, "기본 이야기 · 이 기기에 저장했어요.")
    } else if (s.recordsLoading) SkeletonRows()
    else if (s.recordsError != null) ErrorNotice(s.recordsError.orEmpty(), vm::loadRecords)
    else Notice("기록을 확인해 주세요", "전체 기록에서 함께한 순간을 확인할 수 있어요.")
    BedtimeStoryLink(onStories == null) { onStories?.invoke(true) ?: vm.comingSoon("가족 목소리 동화") }
}

@Composable internal fun CompletedRecord(record: ActivityRecord, storage: String) {
    Notice("우리의 작은 이야기", TemplateStoryProvider().summarize(record))
    AText(storage, 12, color = AirangColors.Secondary)
}

@Composable internal fun CompletionArt() {
    Feature("오늘도, 한 뼘 더 가까이", "함께한 순간을 가족의 기억에 담았어요.", "record", 104.dp, celebrate = true)
}

@Composable internal fun BedtimeStoryLink(comingSoon: Boolean, open: () -> Unit) {
    ContentRow("이제 포근한 이야기 어때요?", "가족 목소리로 듣는 잠자리 동화", if (comingSoon) "짧고 차분한 이야기부터 · 준비 중" else "짧고 차분한 이야기부터", "book",
        open, "pl06_airang_ui_icon_book")
}

@Composable fun RecordsScreen(s: AppState, vm: AirangViewModel, onFindOutings: (() -> Unit)? = null) {
    ScreenRefresh(s.recordsLoading, onRefresh = vm::loadRecords)
    val weekly = weeklyRecords(s.records)
    val rows = s.records.filter { s.recordFilter == "전체" || it.kind == s.recordFilter }
    var page by androidx.compose.runtime.saveable.rememberSaveable(s.recordFilter) { mutableIntStateOf(0) }
    val last = (rows.size - 1).coerceAtLeast(0) / 5
    val current = page.coerceAtMost(last)
    RecordListContent(rows.drop(current * 5).take(5), s.recordFilter,
        "${s.childName}와 우리 가족", s.recordsLoading, s.recordsError,
        "놀이 ${weekly.count { it.kind == "놀이" }}번 · 동화 ${weekly.count { it.kind == "동화" }}편 · 전체 기록 ${weekly.size}개",
        "기기 저장", ZoneId.systemDefault(), { PlayCatalog.find(it)?.icon ?: "play" }, vm::loadRecords, vm::filter, vm::openRecord,
        vm::openConditions, { vm.openExtra(Screen.MEMORY) }, { vm.openExtra(Screen.REPORT) }, onFindOutings)
    if (last > 0) PlacePager(current, current < last, !s.recordsLoading, { page = current - 1 }, { page = current + 1 })
}

@Composable internal fun RecordListContent(rows: List<ActivityRecord>, filter: String, eyebrow: String, loading: Boolean,
    error: String?, weeklyText: String?, storage: String, zone: ZoneId, playIcon: (String) -> String, retry: () -> Unit,
    onFilter: (String) -> Unit, onOpen: (String) -> Unit, onPlay: (() -> Unit)?, onMemory: (() -> Unit)?, onReport: () -> Unit,
    onFindOutings: (() -> Unit)?) {
    if (loading && rows.isEmpty()) { Intro("기억을 불러오고 있어요", "함께한 순간을 잠시만 기다려 주세요."); SkeletonRows(); return }
    if (loading) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        androidx.compose.material3.CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
        AText("새 기록을 확인하고 있어요", 12)
    }
    error?.let { ErrorNotice(it, retry) }
    if (error != null && rows.isEmpty()) return
    if (rows.isEmpty() && filter == "전체") {
        Intro("첫 순간을 기다리고 있어요", "우리 가족의 기록은 여기 모여요.")
        Feature("오늘의 작은 놀이부터", "짧아도 괜찮아요.\n함께한 순간 하나를 남겨보세요.", "record", 128.dp)
        if (onPlay != null) PrimaryButton("지금 맞는 놀이 찾기", onPlay)
        if (onMemory != null) PrimaryButton("기억 직접 남기기", onMemory, secondary = true)
        PrimaryButton("한 주의 기록 모아보기", onReport, secondary = true)
        return
    }
    val emptyOutings = rows.isEmpty() && filter == "나들이"
    if (emptyOutings) Intro("아직 나들이 기록이 없어요", "가족이 다녀온 장소를 기록하면 여기에 모여요.", eyebrow)
    else Intro("함께한 순간이\n차곡차곡", "작은 하루도 소중한 기억이 돼요.", eyebrow)
    Choices(listOf("전체", "놀이", "동화", "나들이", "기억"), filter, onFilter)
    if (emptyOutings && onFindOutings != null) PrimaryButton("나들이 장소 찾기", onFindOutings)
    if (weeklyText != null) Notice("이번 주 우리 가족", weeklyText)
    PrimaryButton("한 주의 기록 모아보기", onReport, secondary = true)
    if (rows.isEmpty()) {
        if (!emptyOutings) Notice("아직 ${filter} 기록이 없어요", "전체 기록에서 함께한 순간을 확인해 보세요.")
        PrimaryButton("전체 기록 보기", { onFilter("전체") }, secondary = true)
    }
    rows.groupBy { dateOf(it.createdAt, zone) }.forEach { (date, records) ->
        AText((if (date == LocalDate.now(zone)) "오늘 · " else "") + date.format(DateTimeFormatter.ofPattern("M월 d일")), 12, true)
        records.forEach { r ->
            key(r.id) {
                ContentRow(r.title, if (r.memo.isBlank()) recordSummary(r) else "“${r.memo}”",
                    if (r.kind == "기억") "${r.authorName} · 가족 기억" else "${r.authorName} · ${if (r.kind == "나들이") "방문 기록" else activityDurationLabel(r.durationSeconds)} · ${r.reaction} · $storage", if (r.kind == "동화") "book" else if (r.kind == "나들이") "pin" else playIcon(r.playId), if (loading) null else ({ onOpen(r.id) }))
            }
        }
    }
}

/** What a record without a memo says about itself: who it was with and what kind of time it was. */
internal fun recordSummary(r: ActivityRecord): String {
    val child = r.childName.trim().takeIf { it.isNotEmpty() }?.withParticle("과", "와")
    val together = child?.let { "$it 함께 " } ?: "함께 "
    return when (r.kind) {
        "놀이" -> if (r.durationSeconds > 0) "$together${activityDurationLabel(r.durationSeconds)} 동안 놀았어요." else "${together}놀았어요."
        "동화" -> "${together}끝까지 들었어요."
        "나들이" -> "${together}다녀왔어요."
        else -> "함께한 순간을 남겼어요."
    }
}

@Composable fun RecordDetailScreen(s: AppState, vm: AirangViewModel) {
    val r = s.record
    if (r == null) {
        when {
            s.recordsLoading -> SkeletonRows()
            s.recordsError != null -> ErrorNotice(s.recordsError.orEmpty(), vm::loadRecords)
            else -> { Notice("기록을 찾을 수 없어요", "삭제된 기록이거나 이 기기에 없는 기록이에요."); PrimaryButton("기록 목록으로", { vm.tab(Screen.RECORDS) }) }
        }
        return
    }
    RecordDetailContent(r, PlayCatalog.find(r.playId)?.icon ?: "play", ZoneId.systemDefault(), "기본 이야기 · 이 기기에 저장된 가족 기록이에요.") {
        if (r.photoUri.isNotEmpty()) LocalPhoto(r.photoUri)
    }
    if (r.authorId == s.authorId) {
        val edit: (() -> Unit)? = when {
            r.kind == "기억" -> ({ vm.openExtra(Screen.MEMORY) })
            r.kind == "놀이" && PlayCatalog.find(r.playId) != null -> vm::editRecord
            else -> null
        }
        RecordActions(true, edit) { vm.dialog("delete") }
    }
}

@Composable internal fun RecordActions(enabled: Boolean, edit: (() -> Unit)?, delete: () -> Unit) {
    if (edit != null) PrimaryButton("기록 수정", edit, enabled = enabled, secondary = true)
    WhiteCard(onClick = delete.takeIf { enabled }) {
        Row(Modifier.fillMaxWidth().heightIn(min = 24.dp), verticalAlignment = Alignment.CenterVertically) {
            AText("기록 삭제", modifier = Modifier.weight(1f))
            AText("›", color = AirangColors.Muted)
        }
    }
}

@Composable internal fun RecordDetailContent(r: ActivityRecord, playIcon: String, zone: ZoneId, storage: String,
    photos: @Composable () -> Unit) {
    Feature(r.title, "${dateOf(r.createdAt, zone).format(DateTimeFormatter.ofPattern("yyyy.MM.dd"))} · ${r.authorName.withParticle("과", "와")} ${r.childName}", if (r.kind == "동화") "book" else if (r.kind == "나들이") "pin" else playIcon, 88.dp, assetFile = when (r.kind) { "동화" -> "auth_book_88"; "나들이" -> "outing_pin_88"; else -> null })
    if (r.kind != "기억") Choices(if (r.kind == "나들이") listOf("나들이", r.reaction) else listOf(activityDurationLabel(r.durationSeconds), r.reaction), null)
    if (r.kind == "나들이" && r.visitedOn.isNotBlank()) Notice("방문 기억", "방문일 · ${dayLabel(r.visitedOn)}\n유모차 경험 · ${r.strollerExperience.ifBlank { "기록 없음" }}")
    Notice("기억할 한 줄", r.memo.ifBlank { "한 줄 대신 함께한 마음을 남겼어요." })
    photos()
    if (r.kind != "기억") Notice("우리의 작은 이야기", TemplateStoryProvider().summarize(r))
    AText(storage, 12, color = AirangColors.Secondary)
}
