package com.airang.app.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.dp
import com.airang.app.data.ActivityType
import com.airang.app.domain.Screen
import java.time.LocalDate
import java.time.format.DateTimeFormatter

@Composable internal fun MemoryForm(dirty: Boolean, busy: Boolean, back: () -> Unit, save: @Composable () -> Unit,
    fields: @Composable () -> Unit, photos: @Composable () -> Unit, message: @Composable () -> Unit) {
    EditorFrame(Screen.MEMORY, dirty, busy, back, save) {
        Intro("오늘의 작은 순간", "특별한 일이 아니어도 괜찮아요.")
        fields()
        photos()
        Notice("우리 가족만 볼 수 있어요", "성장 기록은 가족 안에서만 나눠요. 나들이 후기는 별도로 확인한 뒤 공유해요.")
        message()
    }
}

@Composable internal fun WeekReportFrame(monday: LocalDate, previous: () -> Unit, next: () -> Unit,
    canGoNext: Boolean, busy: Boolean, back: () -> Unit, records: () -> Unit, content: @Composable () -> Unit) {
    val format = DateTimeFormatter.ofPattern("MM.dd")
    ScreenFrame(Screen.REPORT, back, { PrimaryButton("활동 기록 보기", records, enabled = !busy) }, backEnabled = !busy) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = previous, enabled = !busy) { AText("이전 주") }
            AText("${monday.format(format)} – ${monday.plusDays(6).format(format)}", 14, true)
            TextButton(onClick = next, enabled = !busy && canGoNext) { AText("다음 주", color = if (canGoNext) AirangColors.Primary else AirangColors.Muted) }
        }
        Intro("작은 순간이 모여\n우리 가족의 한 주가 됐어요", "기록된 순간을 가볍게 돌아봐요.")
        content()
    }
}

@Composable internal fun WeekMetrics(metrics: List<Pair<String, String>>) {
    metrics.chunked(2).forEach { pair ->
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            pair.forEach { (label, value) -> WhiteCard(Modifier.weight(1f)) {
                AText(value, 23, true, AirangColors.Primary)
                AText(label, 13)
            } }
        }
    }
}

/**
 * The week as seven columns, Monday first: a bar as tall as the day's share of the busiest day, the count
 * above it and the weekday under it. Each column is announced as one sentence, e.g. "11월 23일 월요일 2회".
 */
@Composable internal fun WeekDayBars(monday: LocalDate, counts: List<Int>, today: LocalDate = LocalDate.now()) {
    val most = counts.maxOrNull()?.coerceAtLeast(1) ?: 1
    WhiteCard {
        AText("요일별 기록", 14, true)
        Row(Modifier.fillMaxWidth().testTag("week_bars"), horizontalArrangement = Arrangement.spacedBy(4.dp),
            verticalAlignment = Alignment.Bottom) {
            repeat(7) { index ->
                val day = monday.plusDays(index.toLong())
                val count = counts.getOrElse(index) { 0 }
                Column(Modifier.weight(1f).semantics(mergeDescendants = true) {
                    contentDescription = "${dayLabel(day, today)} ${weekdayLabel(day)}요일 ${count}회"
                }, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    // The count sits on its bar; the columns share one height so the weekdays stay on one line.
                    Column(Modifier.heightIn(min = 88.dp), horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.Bottom)) {
                        if (count > 0) AText("$count", 11, true, AirangColors.Primary)
                        // A day without records keeps a short stub, so the row still reads as seven days.
                        Box(Modifier.width(20.dp).height(if (count > 0) (12 + 52 * count / most).dp else 4.dp)
                            .background(if (count > 0) AirangColors.Primary else AirangColors.Line, RoundedCornerShape(6.dp)))
                    }
                    AText(weekdayLabel(day), 12, day == today, if (day == today) AirangColors.Primary else AirangColors.Muted)
                }
            }
        }
    }
}

@Composable internal fun MyOverview(name: String, family: String, memberCount: String, child: String,
    supplies: String, voice: String, enabled: Boolean, profile: () -> Unit, household: () -> Unit,
    children: () -> Unit, materials: () -> Unit, voices: () -> Unit, favorites: () -> Unit, settings: () -> Unit) {
    // Every row here opens a page, so every row ends with the arrow, whatever its value says.
    fun opens(value: String) = if (value.endsWith("›")) value else "$value ›".trim()
    Feature(name, family, "user", 64.dp, assetFile = "my_profile")
    WhiteCard(padding = 0.dp) {
        MyRow("내 프로필", "›", enabled, profile)
        MyRow("우리 가족", opens(memberCount), enabled, household)
        MyRow("아이 프로필", opens(child), enabled, children)
        MyRow("우리 집 준비물", opens(supplies), enabled, materials)
    }
    WhiteCard(padding = 0.dp) {
        MyRow("내 목소리", opens(voice), enabled, voices)
        MyRow("찜 목록", "›", enabled, favorites)
        MyRow("앱 설정", "›", enabled, settings)
    }
    Notice("오늘도 함께해줘서 고마워요", "아이와 나, 더 가까워지는 하루.\nAIRANG이 우리 가족 곁에 있을게요.")
}

@Composable internal fun ProfileForm(dirty: Boolean, busy: Boolean, valid: Boolean, back: () -> Unit, save: () -> Unit,
    fields: @Composable () -> Unit, extra: @Composable () -> Unit) {
    EditorFrame(Screen.PROFILE, dirty, busy, back, {
        PrimaryButton("프로필 저장", save, enabled = dirty && valid && !busy, loading = busy)
    }) {
        Intro("가족에게 나는", "가족 안에서 불릴 이름을 알려주세요.")
        fields()
        Notice("공개되는 정보는 따로 확인해요", "공개 후기에 사용할 닉네임과 동네는 공유 전 확인할 수 있어요.")
        extra()
    }
}

@Composable internal fun SettingsPage(back: () -> Unit, content: @Composable () -> Unit) {
    ScreenFrame(Screen.SETTINGS, back) {
        Intro("우리 가족에게 편하게", "원하는 방식으로 AIRANG을 이용해요.")
        content()
    }
}

@Composable internal fun WithdrawPage(back: () -> Unit, busy: Boolean, voiceMessage: String, familyMessage: String,
    submit: @Composable () -> Unit, content: @Composable () -> Unit) {
    ScreenFrame(Screen.WITHDRAW, back, submit, backEnabled = !busy) {
        Intro("떠나기 전에\n확인해주세요", "탈퇴하면 이 계정으로 다시 볼 수 없어요.")
        Notice("내 계정과 목소리", voiceMessage)
        Notice("함께 남긴 가족 기록", familyMessage, background = AirangColors.Peach)
        content()
        PrimaryButton("계속 함께할게요", back, enabled = !busy, secondary = true)
    }
}

@Composable internal fun FavoriteTabs(selected: ActivityType, onSelect: (ActivityType) -> Unit) {
    val tabs = mapOf("놀이" to ActivityType.PLAY, "동화" to ActivityType.STORY, "장소" to ActivityType.OUTING)
    Choices(tabs.keys.toList(), tabs.entries.first { it.value == selected }.key,
        onSelect = { label -> onSelect(tabs.getValue(label)) })
}

@Composable internal fun FavoriteEmpty(familyPlaces: Boolean, explore: (() -> Unit)?, enabled: Boolean = true) {
    Notice(if (familyPlaces) "아직 가족이 찜한 장소가 없어요" else "아직 찜한 활동이 없어요",
        if (familyPlaces) "장소 상세에서 하트를 눌러 가족과 함께 갈 곳을 담아보세요." else "마음에 드는 활동에서 하트를 눌러보세요.")
    explore?.let { PrimaryButton(if (familyPlaces) "나들이 장소 찾기" else "함께하기 둘러보기", it, enabled = enabled) }
}

@Composable internal fun FavoriteCard(type: ActivityType, title: String, description: String,
    detail: (() -> Unit)?, enabled: Boolean = true, remove: (() -> Unit)? = null) {
    val (art, label) = when (type) {
        ActivityType.PLAY -> "record_play" to "놀이 살펴보기"
        ActivityType.STORY -> "record_book" to "동화 소개 보기"
        ActivityType.OUTING -> "record_pin" to "장소 살펴보기"
    }
    WhiteCard(onClick = detail.takeIf { enabled }) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(56.dp).background(AirangColors.Soft, RoundedCornerShape(16.dp)), contentAlignment = Alignment.Center) {
                SvgAsset(art, 40.dp)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                AText(title, 16, true)
                AText(description, 12, color = AirangColors.Secondary)
            }
        }
        // One row of actions under the content: opening it on the left, taking it off the list quietly on the right.
        if (detail != null || remove != null) Row(Modifier.fillMaxWidth().heightIn(min = 24.dp), verticalAlignment = Alignment.CenterVertically) {
            if (detail != null) {
                AText(label, 12, true, if (enabled) AirangColors.Primary else AirangColors.Muted)
                Spacer(Modifier.width(4.dp))
                SvgAsset("hm01_icon_chevron", 12.dp)
            }
            Spacer(Modifier.weight(1f))
            if (remove != null) TextButton(onClick = remove, enabled = enabled) { AText("찜 해제", 12, color = AirangColors.Secondary) }
        }
    }
}
