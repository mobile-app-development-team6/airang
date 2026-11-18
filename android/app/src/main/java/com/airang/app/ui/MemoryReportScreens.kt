package com.airang.app.ui

import android.content.Intent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.airang.app.*
import com.airang.app.domain.*
import java.time.*
import java.time.format.DateTimeFormatter
import java.util.UUID

@Composable internal fun MemoryEditor(s: AppState, vm: AirangViewModel) {
    val original = s.record
    val id = rememberSaveable { original?.id ?: UUID.randomUUID().toString() }
    val initialDay = rememberSaveable { (original?.let { Instant.ofEpochMilli(it.createdAt).atZone(ZoneId.systemDefault()).toLocalDate() } ?: LocalDate.now()).toString() }
    var title by rememberSaveable { mutableStateOf(original?.title.orEmpty()) }
    var day by rememberSaveable { mutableStateOf(initialDay) }
    var memo by rememberSaveable { mutableStateOf(original?.memo.orEmpty()) }
    var photo by rememberSaveable { mutableStateOf(original?.photoUri.orEmpty()) }
    var photoError by rememberSaveable { mutableStateOf(false) }
    val context = LocalContext.current
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) runCatching { context.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
            .onSuccess { photo = uri.toString(); photoError = false }.onFailure { photoError = true }
    }
    val date = remember(day) { runCatching { LocalDate.parse(day) }.getOrNull() }
    val validDay = date != null && date <= LocalDate.now()
    val dirty = title != original?.title.orEmpty() || day != initialDay || memo != original?.memo.orEmpty() || photo != original?.photoUri.orEmpty()
    EditorFrame(Screen.MEMORY, dirty, s.saving, vm::back, {
        PrimaryButton("기억 저장하기", { date?.let { vm.saveMemory(id, title, it, memo, photo) } },
            enabled = dirty && title.isNotBlank() && validDay && !s.saving, loading = s.saving)
    }) {
        Intro("오늘의 작은 순간", "특별한 일이 아니어도 괜찮아요.", if (original == null) "새 기억" else "기억 수정")
        AirangField("제목", title, { title = it.take(80) }, "가족에게 보여줄 짧은 제목", singleLine = true, enabled = !s.saving)
        AirangField("날짜", day, { day = it.take(10) }, if (validDay) "YYYY-MM-DD" else "오늘까지의 날짜를 YYYY-MM-DD로 입력해주세요.", error = !validDay, singleLine = true, enabled = !s.saving)
        AirangField("기억할 이야기", memo, { memo = it.take(200) }, "${memo.length} / 200자", placeholder = "오늘 아이와 어떤 시간을 보냈나요?", enabled = !s.saving)
        if (photo.isNotBlank()) { LocalPhoto(photo); PrimaryButton("사진 빼기", { photo = "" }, secondary = true, enabled = !s.saving) }
        PrimaryButton(if (photo.isBlank()) "사진 추가 · 선택" else "사진 바꾸기", { runCatching { picker.launch(arrayOf("image/*")) }.onFailure { photoError = true } }, secondary = true, enabled = !s.saving)
        if (photoError) Notice("사진을 불러오지 못했어요", "다른 사진을 선택하거나 글만 저장할 수 있어요.")
        Notice("우리 가족만 볼 수 있어요", "성장 기록은 가족 안에서만 나눠요.")
        s.saveError?.let { Notice("저장하지 못했어요", it) }
    }
}

@Composable internal fun WeeklyReport(s: AppState, vm: AirangViewModel, members: List<FamilyMember>) {
    var offset by rememberSaveable { mutableLongStateOf(0L) }
    val monday = weekStart(LocalDate.now()).plusWeeks(offset)
    val report = remember(monday, s.records) { RecordReport.forWeek(s.records, monday) }
    val format = DateTimeFormatter.ofPattern("MM.dd")
    ScreenFrame(Screen.REPORT, vm::back, { PrimaryButton("활동 기록 보기", { vm.tab(Screen.RECORDS) }) }) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = { offset-- }) { AText("‹ 이전 주") }
            AText("${monday.format(format)} – ${monday.plusDays(6).format(format)}", 14, true)
            TextButton(onClick = { offset++ }, enabled = offset < 0) { AText("다음 주 ›", color = if (offset < 0) AirangColors.Primary else AirangColors.Muted) }
        }
        Intro("작은 순간이 모여\n우리 가족의 한 주가 됐어요", "기록된 순간을 가볍게 돌아봐요.")
        when {
            s.recordsError != null -> ErrorNotice(s.recordsError, vm::loadRecords)
            s.recordsLoading && s.records.isEmpty() -> SkeletonRows()
            else -> {
                val metrics = listOf("함께한 놀이" to "${report.playCount}번", "완독한 동화" to "${report.stories}편",
                    "놀이한 시간" to "${report.playMinutes}분", "전체 가족 기록" to "${report.week.size}개")
                metrics.chunked(2).forEach { pair -> Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    pair.forEach { (label, value) -> WhiteCard(Modifier.weight(1f)) { AText(label, 13); AText(value, 23, true, AirangColors.Primary) } }
                } }
                if (report.week.isEmpty()) Notice("첫 순간을 기다리고 있어요", "짧은 놀이 하나도 우리 가족의 소중한 기억이 돼요.")
                else {
                    Notice("많이 웃었던 놀이", report.favoritePlay?.let { "${it.key} · 즐거워요 반응 ${it.value}회" } ?: "이 주에 즐거워요로 남긴 놀이가 없어요.")
                    Notice("가족의 목소리로 들었어요", report.voices.entries.joinToString("\n") { (id, count) ->
                        "${members.find { it.userId == id }?.name ?: "가족"} 목소리로 ${count}편"
                    }.ifEmpty { "이 주에 확인할 수 있는 가족 목소리 참여 기록이 없어요." })
                    Notice("함께한 만큼, 천천히", "기록하지 않은 순간도 소중해요. 다음 주에도 우리 속도로 함께해요.")
                }
            }
        }
    }
}
