package com.airang.app.ui

import android.app.DatePickerDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.core.net.toUri
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

@Composable internal fun PlaceDetailContent(title: String, description: String, labels: List<String>,
    facts: List<Pair<String, String>>, address: String?, source: String?, checkedOn: String?, sourceUrl: String?,
    message: (String) -> Unit, favorite: @Composable () -> Unit) {
    val context = LocalContext.current
    PlaceFeature(title, description, 96)
    if (labels.isNotEmpty()) Choices(labels, null)
    WhiteCard { facts.forEach { (label, value) -> PlaceFact(label, value) } }
    Notice("가기 전에 확인해주세요", "운영시간·요금은 달라질 수 있어요.\n정보 확인일 · ${checkedOn ?: "미확인"}")
    favorite()
    WhiteCard {
        PlaceFact("주소", address ?: "정보 없음")
        PlaceFact("출처", source ?: "확인 필요")
        if (address != null) PrimaryButton("주소 복사", {
            (context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager)
                .setPrimaryClip(ClipData.newPlainText("장소 주소", address))
            message("주소를 복사했어요.")
        }, secondary = true)
        if (sourceUrl?.startsWith("https://") == true) PrimaryButton("출처에서 확인", {
            runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, sourceUrl.toUri())) }
                .onFailure { message("출처 링크를 열 수 없어요.") }
        }, secondary = true)
        else AText("확인된 출처 링크가 없어요.", 11, color = AirangColors.Muted)
    }
}

@Composable internal fun VisitContent(title: String, day: String, onDate: (String) -> Unit, reactions: List<String>,
    reaction: String, onReaction: (String) -> Unit, memo: String, onMemo: (String) -> Unit, enabled: Boolean,
    fields: @Composable () -> Unit = {}, photo: @Composable () -> Unit) {
    val context = LocalContext.current
    Intro("다녀온 기억을 담아요", title)
    val date = runCatching { LocalDate.parse(day) }.getOrDefault(LocalDate.now())
    val chooseDate = {
        DatePickerDialog(context, { _, year, month, selectedDay ->
            onDate(LocalDate.of(year, month + 1, selectedDay).toString())
        }, date.year, date.monthValue - 1, date.dayOfMonth).apply {
            datePicker.maxDate = LocalDate.now().atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
            show()
        }
        Unit
    }
    AText("다녀온 날", 14, true)
    WhiteCard(modifier = Modifier.testTag("outing_date"), onClick = if (enabled) chooseDate else null) {
        AText(date.format(DateTimeFormatter.ofPattern("yyyy년 MM월 dd일")), color = AirangColors.Secondary)
    }
    AText("실제로 방문한 날짜를 선택해주세요.", 11, color = AirangColors.Muted)
    Choices(reactions, reaction, if (enabled) onReaction else null, "우리 가족에게 어땠나요?")
    AirangField("기억할 한 줄 · 선택", memo, { onMemo(it.take(200)) }, "${memo.length} / 200자", enabled = enabled, tag = "outing_memo")
    fields()
    photo()
    AText("먼저 우리 가족에게만 저장해요. 공개 후기는 별도로 선택해요.", 12, color = AirangColors.Secondary)
}

@Composable internal fun SavedVisitContent(place: String, explanation: String, enabled: Boolean, records: () -> Unit) {
    Feature("우리 가족의 추억에\n잘 담았어요", "$place · 나들이 기록 저장 완료", "record", 88.dp, celebrate = true, assetFile = "outing_record_88")
    Notice("다른 부모에게도 알려줄까요?", explanation)
    ContentRow("공유할 수 있는 내용", "장소 · 연령대 · 짧은 후기", "사진은 자동으로 첨부하지 않아요.", "pin", illustrationFile = "outing_pin_40")
    PrimaryButton("우리 가족만 간직할게요", records, enabled = enabled, secondary = true)
}

@Composable internal fun ShareContent(subtitle: String, title: String, author: String, detail: String, content: @Composable () -> Unit) {
    Intro("이 내용만 공유해요", subtitle)
    ContentRow(title, author, detail, "pin", illustrationFile = "outing_pin_40")
    content()
    Notice("아이의 정보는 담지 않아요", "이름·생년월·가족 관계·목소리는 자동으로 담지 않아요. 직접 쓴 글과 고른 사진도 확인해주세요.")
}

internal data class ReviewCard(val id: String, val title: String, val body: String, val author: String)
@Composable internal fun ReviewFeedContent(label: String, rows: List<ReviewCard>, enabled: Boolean, open: (String) -> Unit,
    filters: @Composable () -> Unit, empty: @Composable () -> Unit) {
    Intro("다녀와서 좋았던 곳", "다른 부모들의 작은 팁을 만나보세요.", label)
    filters()
    if (rows.isEmpty()) empty()
    rows.forEachIndexed { index, row ->
        if (index == 0) {
            PlaceFeature(row.title, "“${row.body.lineSequence().first()}”\n${row.author}", 72)
            PrimaryButton("나들이 후기 읽기", { open(row.id) }, enabled = enabled)
        } else ContentRow(row.title, "“${row.body}”", row.author, "book", if (enabled) ({ open(row.id) }) else null, "story_book_40")
    }
}

@Composable internal fun ReviewDetailContent(author: String, title: String, description: String, body: String, actions: @Composable () -> Unit) {
    AText(author, 12, true, AirangColors.Primary)
    PlaceFeature(title, description, 88)
    Notice("다녀와 보니 좋았어요", body)
    actions()
}
