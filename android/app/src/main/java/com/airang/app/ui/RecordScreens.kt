package com.airang.app.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.airang.app.*
import com.airang.app.domain.*
import java.time.*
import java.time.format.DateTimeFormatter

private fun dateOf(epoch: Long): LocalDate = Instant.ofEpochMilli(epoch).atZone(ZoneId.systemDefault()).toLocalDate()

@Composable fun CompleteScreen(s: AppState, vm: AirangViewModel, onStories: ((Boolean) -> Unit)? = null) {
    Feature("오늘도, 한 뼘 더 가까이", "함께한 순간을 가족의 기억에 담았어요.", "record", 104.dp, celebrate = true)
    val r = s.record
    if (r != null) {
        Notice("우리의 작은 이야기", TemplateStoryProvider().summarize(r))
        AText("기본 이야기 · 이 기기에 저장했어요.", 12, color = AirangColors.Secondary)
        PrimaryButton("오늘의 기록 보기", { vm.openRecord(r.id) }, secondary = true)
    } else if (s.recordsLoading) SkeletonRows()
    else if (s.recordsError != null) ErrorNotice(s.recordsError.orEmpty(), vm::loadRecords)
    else { Notice("기록을 확인해 주세요", "기록 목록에서 함께한 순간을 확인할 수 있어요."); PrimaryButton("기록 목록 보기", { vm.tab(Screen.RECORDS) }, secondary = true) }
    ContentRow("이제 포근한 이야기 어때요?", "가족 목소리로 듣는 잠자리 동화", if (onStories == null) "짧고 차분한 이야기부터 · 준비 중" else "짧고 차분한 이야기부터", "book",
        { onStories?.invoke(true) ?: vm.comingSoon("가족 목소리 동화") }, "pl06_airang_ui_icon_book")
}

@Composable fun RecordsScreen(s: AppState, vm: AirangViewModel) {
    if (s.recordsLoading && s.records.isEmpty()) { Intro("기억을 불러오고 있어요", "함께한 순간을 잠시만 기다려 주세요."); SkeletonRows(); return }
    if (s.recordsLoading) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        androidx.compose.material3.CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
        AText("새 기록을 확인하고 있어요", 12)
    }
    s.recordsError?.let { ErrorNotice(it, vm::loadRecords) }
    if (s.recordsError != null && s.records.isEmpty()) return
    if (s.records.isEmpty() && s.recordFilter == "전체") {
        Intro("첫 순간을 기다리고 있어요", "우리 가족의 기록은 여기 모여요.")
        Feature("오늘의 작은 놀이부터", "짧아도 괜찮아요.\n함께한 순간 하나를 남겨보세요.", "record", 128.dp)
        PrimaryButton("지금 맞는 놀이 찾기", vm::openConditions)
        PrimaryButton("기억 직접 남기기", { vm.openExtra(Screen.MEMORY) }, secondary = true)
        PrimaryButton("한 주의 기록 모아보기", { vm.openExtra(Screen.REPORT) }, secondary = true)
        return
    }
    Intro("함께한 순간이\n차곡차곡", "작은 하루도 소중한 기억이 돼요.", "${s.childName}와 우리 가족")
    Choices(listOf("전체", "놀이", "동화", "나들이", "기억"), s.recordFilter, vm::filter)
    val weekly = weeklyRecords(s.records)
    Notice("이번 주 우리 가족", "놀이 ${weekly.count { it.kind == "놀이" }}번 · 동화 ${weekly.count { it.kind == "동화" }}편 · 소중한 추억 ${weekly.size}개")
    PrimaryButton("한 주의 기록 모아보기", { vm.openExtra(Screen.REPORT) }, secondary = true)
    val filtered = s.records.filter { s.recordFilter == "전체" || it.kind == s.recordFilter }
    if (filtered.isEmpty()) {
        Notice("아직 ${s.recordFilter} 기록이 없어요", "전체 기록에서 함께한 순간을 확인해 보세요.")
        PrimaryButton("전체 기록 보기", { vm.filter("전체") }, secondary = true)
    }
    filtered.groupBy { dateOf(it.createdAt) }.forEach { (date, records) ->
        AText((if (date == LocalDate.now()) "오늘 · " else "") + date.format(DateTimeFormatter.ofPattern("M월 d일")), 12, true)
        records.forEach { r ->
            key(r.id) {
                ContentRow(r.title, if (r.memo.isBlank()) "함께한 순간을 남겼어요." else "“${r.memo}”",
                    if (r.kind == "기억") "${r.authorName} · 가족 기억" else "${r.authorName} · ${if (r.kind == "나들이") "방문 기록" else "${r.minutes}분"} · ${r.reaction} · 기기 저장", if (r.kind == "동화") "book" else if (r.kind == "나들이") "pin" else PlayCatalog.find(r.playId)?.icon ?: "play", if (s.recordsLoading) null else ({ vm.openRecord(r.id) }))
            }
        }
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
    Feature(r.title, "${dateOf(r.createdAt).format(DateTimeFormatter.ofPattern("yyyy.MM.dd"))} · ${r.authorName}와 ${r.childName}", if (r.kind == "동화") "book" else if (r.kind == "나들이") "pin" else PlayCatalog.find(r.playId)?.icon ?: "play", 88.dp, assetFile = when (r.kind) { "동화" -> "auth_book_88"; "나들이" -> "outing_pin_88"; else -> null })
    if (r.kind != "기억") Choices(if (r.kind == "나들이") listOf("나들이", r.reaction) else listOf("${r.minutes}분", r.reaction), null)
    if (r.kind == "나들이") Notice("방문 기억", "방문일 · ${r.visitedOn}\n유모차 경험 · ${r.strollerExperience.ifBlank { "기록 없음" }}")
    Notice("기억할 한 줄", r.memo.ifBlank { "한 줄 대신 함께한 마음을 남겼어요." })
    if (r.photoUri.isNotEmpty()) LocalPhoto(r.photoUri)
    if (r.kind != "기억") Notice("우리의 작은 이야기", TemplateStoryProvider().summarize(r))
    AText("기본 이야기 · 이 기기에 저장된 가족 기록이에요.", 12, color = AirangColors.Secondary)
    if (r.authorId == s.authorId) {
        if (r.kind == "기억") PrimaryButton("기록 수정", { vm.openExtra(Screen.MEMORY) }, secondary = true)
        if (r.kind == "놀이" && PlayCatalog.find(r.playId) != null)
            PrimaryButton("기록 수정", vm::editRecord, secondary = true)
        WhiteCard(onClick = { vm.dialog("delete") }) {
            Row(Modifier.fillMaxWidth().heightIn(min = 24.dp), verticalAlignment = Alignment.CenterVertically) {
                AText("기록 삭제", modifier = Modifier.weight(1f)); AText("›", color = AirangColors.Muted)
            }
        }
    }
}
