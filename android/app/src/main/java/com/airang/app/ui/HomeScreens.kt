package com.airang.app.ui

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.airang.app.*
import com.airang.app.domain.*
import java.time.*


fun weeklyRecords(records: List<ActivityRecord>): List<ActivityRecord> {
    return RecordReport.forWeek(records, LocalDate.now()).week
}

@Composable fun HomeScreen(s: AppState, vm: AirangViewModel, onStories: ((Boolean) -> Unit)? = null, onOutings: (() -> Unit)? = null, story: StoryViewModel? = null) {
    RevealOnScroll {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            AText("${s.childName}와 함께하는 오늘", 12, color = AirangColors.Muted)
            AText("오늘도, 한 뼘 더 가까이", 22, true)
        }
    }
    RevealOnScroll(delayMillis = 70) {
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(AirangColors.Feature).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (LocalDensity.current.fontScale > 1.2f) {
                HomePlayCopy(Modifier.fillMaxWidth())
                SvgAsset("hm01_illustration_heart", 94.dp, Modifier.align(Alignment.End))
            } else {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    HomePlayCopy(Modifier.weight(1f))
                    SvgAsset("hm01_illustration_heart", 94.dp)
                }
            }
            PrimaryButton("우리에게 맞는 놀이 찾기", vm::openConditions)
        }
    }
    val connection = vm.connection?.state?.collectAsStateWithLifecycle()?.value
    if (connection != null && (connection.offline || connection.count > 0)) {
        WhiteCard(onClick = { vm.openExtra(Screen.CONNECTION) }) {
            AText("로컬 연결 상태 · 대기 ${connection.count}건", 14, true)
            AText("기기에 보관한 작업 확인하기 ›", 12)
        }
    }
    s.draft?.let {
        Notice(if (!it.finished && !it.editing && it.minutesInput.isBlank()) "함께하던 놀이가 있어요" else "작성 중인 기록이 있어요", "진행 상황을 기기에 남겨두었어요.")
        PrimaryButton("이어서 하기", vm::resumeDraft, secondary = true)
    }
    RevealOnScroll(delayMillis = 140) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            listOf(Triple("함께 놀이", "play", Color(0xFFEAE0FE)), Triple("목소리 동화", "book", Color(0xFFFFE9D7)),
                Triple("주말 나들이", "pin", Color(0xFFDDF4E7)), Triple("성장 기록", "record", Color(0xFFFBE2EC))).forEach { (label, icon, tint) ->
                Column(Modifier.weight(1f).clickable { when (icon) {
                    "play" -> vm.openConditions(); "record" -> vm.tab(Screen.RECORDS); "book" -> onStories?.invoke(false) ?: vm.comingSoon(label); else -> onOutings?.invoke() ?: vm.comingSoon(label)
                } }.padding(vertical = 4.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Box(Modifier.size(48.dp).clip(RoundedCornerShape(16.dp)).background(Brush.linearGradient(listOf(Color.White, tint))), contentAlignment = Alignment.Center) {
                        SvgAsset(illustration(icon, 34.dp), 34.dp)
                    }
                    AText(label, 11, align = TextAlign.Center)
                }
            }
        }
    }
    WhiteCard(onClick = { vm.openExtra(Screen.REPORT) }) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            AText("이번 주, 함께한 순간", 16, true, modifier = Modifier.weight(1f))
            AText("모아보기 ›", 11, color = AirangColors.Muted)
        }
        when {
            s.recordsError != null -> ErrorNotice(s.recordsError.orEmpty(), vm::loadRecords)
            s.recordsLoading && s.records.isEmpty() -> AText("함께한 순간을 불러오고 있어요.", 12, color = AirangColors.Muted)
            else -> {
                val weekly = weeklyRecords(s.records)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    listOf("놀이 ${weekly.count { it.kind == "놀이" }}번" to "hm01_icon_play1", "동화 ${weekly.count { it.kind == "동화" }}편" to "hm01_icon_book",
                        "추억 ${weekly.size}개" to "hm01_icon_heart1").forEach { (label, icon) ->
                        Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                            SvgAsset(icon, 16.dp); AText(label, 13, color = AirangColors.Secondary)
                        }
                    }
                }
                AText(if (s.records.isEmpty()) "오늘의 작은 놀이부터 함께 시작해볼까요?" else "함께한 시간이 차곡차곡 쌓이고 있어요.", 11, color = AirangColors.Muted)
            }
        }
    }
    val library = story?.state?.collectAsStateWithLifecycle()?.value
    val lastPlayed = library?.reader?.let { reader ->
        reader.lastPlayedBook.ifBlank { reader.readings.values.filter { it.elapsedMs > 0 || it.complete }.maxByOrNull { it.startedAt }?.bookId.orEmpty() }
    }
    val recentBook = library?.books?.find { it.id == lastPlayed }
    WhiteCard(onClick = { if (recentBook != null) story.openBook(recentBook.id) else onStories?.invoke(false) ?: vm.comingSoon("가족 목소리 동화") }, padding = 12.dp) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(52.dp, 60.dp).clip(RoundedCornerShape(12.dp)).background(AirangColors.Peach), contentAlignment = Alignment.Center) {
                SvgAsset("hm01_icon_book1", 36.dp)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                AText("잠들기 전, 우리 가족 목소리", 10, color = AirangColors.Muted)
                AText(if (recentBook != null) "최근에 들은 동화" else "함께 듣는 포근한 동화", 14, true)
                AText(recentBook?.title ?: "책장에서 첫 동화를 골라보세요.", 11, color = AirangColors.Muted)
            }
            SvgAsset("hm01_icon_chevron", 14.dp)
        }
    }
}

@Composable private fun HomePlayCopy(modifier: Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        AText("오늘의 함께 놀이", 11, true, AirangColors.Primary)
        AText("퇴근 후 딱 10분,\n뭐 하고 놀까요?", 21, true, lineHeight = 32)
        AText("집에 있는 준비물로 가볍게", 11, color = AirangColors.Secondary)
    }
}

@Composable fun TogetherScreen(vm: AirangViewModel, childName: String = "지우", onStories: ((Boolean) -> Unit)? = null, onOutings: (() -> Unit)? = null) {
    Intro("오늘은 무엇을 해볼까요?", "놀이도, 동화도, 나들이도 함께해요.", "${childName}와 함께")
    TogetherActivityCard("함께 놀이", "시간과 준비물에 맞춰\n가볍게 시작해요.", "지금 맞는 놀이 찾기", "play_40",
        onClick = vm::openConditions)
    TogetherActivityCard("가족 목소리 동화", "익숙한 가족의 목소리로\n이야기를 함께 들어요.", "책장 열기", "hm02_airang_ui_icon_book",
        comingSoon = onStories == null, onClick = { onStories?.invoke(false) ?: vm.comingSoon("가족 목소리 동화") })
    TogetherActivityCard("주말 나들이", "함께 가고 싶은 곳과\n부모들의 후기를 찾아요.", "장소와 후기 둘러보기", "hm02_airang_ui_icon_pin",
        comingSoon = onOutings == null, onClick = { onOutings?.invoke() ?: vm.comingSoon("주말 나들이") })
    AText("짧아도 괜찮아요. 함께하는 게 중요하니까요.", 12, color = AirangColors.Secondary)
}

/** HM-02: all three activities share the same hierarchy and one card-wide action. */
@Composable private fun TogetherActivityCard(title: String, body: String, action: String, illustrationFile: String,
    comingSoon: Boolean = false, onClick: () -> Unit) {
    WhiteCard(onClick = onClick, padding = 20.dp) {
        Row(Modifier.fillMaxWidth().heightIn(min = 64.dp), horizontalArrangement = Arrangement.spacedBy(16.dp),
            verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(56.dp).clip(RoundedCornerShape(16.dp))
                .background(Brush.linearGradient(listOf(Color.White, AirangColors.Soft))), contentAlignment = Alignment.Center) {
                SvgAsset(illustrationFile, 40.dp)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                AText(title, 16, true)
                AText(body, 12, color = AirangColors.Secondary)
            }
        }
        Row(Modifier.fillMaxWidth().heightIn(min = 24.dp), horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically) {
            AText(action, 12, true, AirangColors.Primary, Modifier.weight(1f))
            if (comingSoon) AText("준비 중", 11, color = AirangColors.Muted)
            SvgAsset("hm01_icon_chevron", 14.dp)
        }
    }
}
