package com.airang.app.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.core.net.toUri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.text.style.TextAlign
import com.airang.app.domain.withObjectParticle
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import java.time.LocalDate

@Composable internal fun PlaceDetailContent(title: String, description: String, labels: List<String>,
    facts: List<Pair<String, String>>, address: String?, source: String?, checkedOn: String?, sourceUrl: String?,
    message: (String) -> Unit, favorite: @Composable () -> Unit) {
    val context = LocalContext.current
    PlaceFeature(title, description, 96)
    if (labels.isNotEmpty()) PlaceTags(labels)
    WhiteCard { facts.forEach { (label, value) -> PlaceFact(label, value) } }
    Notice("가기 전에 확인해주세요", "운영시간·요금은 달라질 수 있어요.\n정보 확인일 · ${checkedOn?.let { dayLabel(it) } ?: "미확인"}")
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

/** Short properties of a place ("실내", "24–72개월") as small tags that take only the room they need. */
@OptIn(ExperimentalLayoutApi::class)
@Composable internal fun PlaceTags(labels: List<String>) {
    FlowRow(Modifier.fillMaxWidth().testTag("place_tags"), horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)) {
        labels.forEach { label ->
            Box(Modifier.clip(RoundedCornerShape(100.dp)).background(AirangColors.Surface).padding(horizontal = 14.dp, vertical = 8.dp)) {
                AText(label, 12, color = AirangColors.Secondary)
            }
        }
    }
}

/**
 * Splits a fact at the separators the place data already uses: ";" between groups and " / " between the
 * items of a group. Only the separators go; every word stays as it was written.
 */
internal fun placeFactLines(value: String): List<List<String>> =
    value.split(';').map { group -> group.split(" / ").map(String::trim).filter(String::isNotEmpty) }.filter { it.isNotEmpty() }

private val daysThenTime = Regex("^(\\S+)\\s+(\\d{1,2}:\\d{2}.*)$")

/** "월~금 09:50~11:50" → the days and the first time, so several times of the same days can line up. */
internal fun leadingDays(first: String): Pair<String, String>? =
    daysThenTime.find(first)?.let { it.groupValues[1] to it.groupValues[2] }

/** One fact of a place: a small label with the value under it, at the full width of the card. */
@Composable internal fun PlaceFact(label: String, value: String) {
    val groups = remember(value) { placeFactLines(value) }
    // Read as one item, in the original wording, however many lines it is drawn on.
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp).testTag("place_fact_$label")
        .semantics(mergeDescendants = true) { contentDescription = "$label, $value" }, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        AText(label, 12, color = AirangColors.Secondary)
        groups.forEach { lines ->
            val days = lines.takeIf { it.size > 1 }?.let { leadingDays(it.first()) }
            if (days == null) lines.forEach { AText(it, 14) }
            else Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                AText(days.first, 14, true, modifier = Modifier.widthIn(min = 48.dp))
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    (listOf(days.second) + lines.drop(1)).forEach { AText(it, 14) }
                }
            }
        }
    }
}

@Composable internal fun VisitContent(title: String, day: String, onDate: (String) -> Unit, reactions: List<String>,
    reaction: String, onReaction: (String) -> Unit, memo: String, onMemo: (String) -> Unit, enabled: Boolean,
    latestDate: LocalDate, fields: @Composable () -> Unit = {}, earliestDate: LocalDate? = null, photo: @Composable () -> Unit) {
    Intro("다녀온 기억을 담아요", title)
    val date = runCatching { LocalDate.parse(day) }.getOrDefault(latestDate)
    ActivityDateField("다녀온 날", date, latestDate, enabled, { onDate(it.toString()) }, Modifier.testTag("outing_date"), earliestDate)
    if (earliestDate != null && date < earliestDate) AText("아이가 태어난 날 이후로 선택해주세요.", 11, color = AirangColors.Error)
    AText("실제로 방문한 날짜를 선택해주세요.", 11, color = AirangColors.Muted)
    Choices(reactions, reaction, if (enabled) onReaction else null, "우리 가족에게 어땠나요? · 필수")
    AirangField("기억할 한 줄 · 선택", memo, { onMemo(it.take(200)) }, "${memo.length} / 200자", enabled = enabled, tag = "outing_memo")
    fields()
    photo()
    AText("먼저 우리 가족에게만 저장해요. 공개 후기는 별도로 선택해요.", 12, color = AirangColors.Secondary)
}

/** "방문 시간, 가족의 반응을 남기면 저장할 수 있어요." for the names of what a form still needs. */
internal fun missingHint(items: List<String>): String? =
    if (items.isEmpty()) null else items.joinToString(", ").withObjectParticle() + " 남기면 저장할 수 있어요."

/** Shown right above a save button that is not active yet, so the grey button is never a dead end. */
@Composable internal fun MissingHint(text: String?) {
    if (text == null) return
    AText(text, 12, color = AirangColors.Secondary, modifier = Modifier.fillMaxWidth().testTag("missing_hint")
        .semantics { liveRegion = LiveRegionMode.Polite }, align = TextAlign.Center)
}

/**
 * Keeping the visit in the family is the screen's main button, in the footer. Sharing is the smaller choice here,
 * and [share] is null where nothing can be shared: the screen then only confirms the saved visit.
 */
@Composable internal fun SavedVisitContent(place: String, explanation: String, enabled: Boolean, share: (() -> Unit)?) {
    Feature("우리 가족의 추억에\n잘 담았어요", "$place · 나들이 기록 저장 완료", "record", 88.dp, celebrate = true, assetFile = "outing_record_88")
    if (share == null) return
    Notice("다른 부모에게도 알려줄까요?", explanation)
    ContentRow("공유할 수 있는 내용", "장소 · 연령대 · 짧은 후기", "사진은 자동으로 첨부하지 않아요.", "pin", illustrationFile = "outing_pin_40")
    PrimaryButton("공유할 내용 고르기", share, enabled = enabled, secondary = true, arrow = true)
}

@Composable internal fun ShareContent(subtitle: String, title: String, author: String, detail: String, content: @Composable () -> Unit) {
    Intro("이 내용만 공유해요", subtitle)
    ContentRow(title, author, detail, "pin", illustrationFile = "outing_pin_40")
    content()
    Notice("아이의 정보는 담지 않아요", "이름·생년월·가족 관계·목소리는 자동으로 담지 않아요. 직접 쓴 글과 고른 사진도 확인해주세요.")
}

@Composable internal fun ReviewStatusCard(title: String, body: String, actionLabel: String, enabled: Boolean,
    onAction: () -> Unit) {
    RevealOnScroll {
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(AirangColors.Feature).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            BoxWithConstraints(Modifier.fillMaxWidth()) {
                // Keep Korean titles legible when the available space cannot accommodate the illustration alongside them.
                if (maxWidth < 340.dp || LocalDensity.current.fontScale > 1.2f) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        SvgAsset("outing_pin_96", 80.dp)
                        AText(title, 22, true, modifier = Modifier.semantics { heading() })
                    }
                } else {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        AText(title, 22, true, modifier = Modifier.weight(1f).semantics { heading() })
                        SvgAsset("outing_pin_96", 96.dp)
                    }
                }
            }
            AText(body, 14, color = AirangColors.Secondary)
            PrimaryButton(actionLabel, onAction, enabled = enabled)
        }
    }
}

@Composable internal fun PausedReviewsCard(actionLabel: String, enabled: Boolean, onAction: () -> Unit) {
    ReviewStatusCard("공개 후기를 준비 중이에요", "가족이 다녀온 곳은 기록으로 남기고, 공유할 글과 사진도 미리 볼 수 있어요.",
        actionLabel, enabled, onAction)
}

@Composable internal fun EmptyReviewFeed(filtered: Boolean, enabled: Boolean, resetFilters: () -> Unit, openRecords: () -> Unit) {
    if (filtered) {
        ReviewStatusCard("조건에 맞는 후기가 없어요", "다른 동네나 연령대를 선택하거나, 전체 후기를 둘러보세요.",
            "전체 후기 보기", enabled, resetFilters)
        LinkButton("우리 가족 나들이 기록 보기", openRecords, Modifier.fillMaxWidth(), enabled = enabled)
    } else {
        ReviewStatusCard("아직 공개된 후기가 없어요", "다른 부모들이 남긴 나들이 후기가 이곳에 모여요. 우리 가족이 다녀온 곳은 기록에서 볼 수 있어요.",
            "우리 가족 나들이 기록 보기", enabled, openRecords)
    }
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
