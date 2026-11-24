package com.airang.app.ui

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.airang.app.*
import com.airang.app.domain.*
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.airang.app.data.ActivityType
import java.util.Locale

@Composable fun ConditionsScreen(s: AppState, vm: AirangViewModel) {
    ConditionsContent("${s.childName} · ${s.conditions.age}세 맞춤", s.conditions, vm::conditions, { vm.dialog("materials") })
}

@Composable internal fun ConditionsContent(eyebrow: String, conditions: PlayConditions, change: (PlayConditions) -> Unit,
    openMaterials: () -> Unit, chooseChild: @Composable () -> Unit = {}) {
    Intro("지금, 얼마나\n함께할 수 있나요?", "오늘의 시간과 아이 상태를 알려주세요.", eyebrow)
    chooseChild()
    Choices(listOf("10분", "20분", "30분"), "${conditions.minutes}분", { change(conditions.copy(minutes = it.removeSuffix("분").toInt())) }, "함께할 시간")
    Choices(listOf("차분", "보통", "활발"), conditions.mood, { change(conditions.copy(mood = it)) }, "지금 아이 상태")
    Choices(listOf("실내", "실외"), conditions.space, { change(conditions.copy(space = it)) }, "놀이할 공간")
    WhiteCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            AText("우리 집 준비물", 16, true, modifier = Modifier.weight(1f))
            LinkButton("자세히 보기", openMaterials)
        }
        AText("선택한 준비물 ${conditions.materials.size}개", 13)
    }
    Notice("작은 시간도 괜찮아요", "준비물과 아이 나이에 맞는 놀이를\n서로 다른 종류로 골라드릴게요.")
}

@Composable fun RecommendationsScreen(s: AppState, vm: AirangViewModel) {
    RecommendationContent("${s.childName} · ${s.conditions.age}세 맞춤", s.conditions.minutes, s.conditions.space,
        s.recommendations.map { PlaySuggestion(it.id, it.title, it.description, it.minutes, it.materialLabel, it.icon, it.id == "cups") },
        s.loadingRecommendations, s.recommendationsLoaded, s.recommendationError,
        vm::openConditions, { vm.recommend(refresh = s.recommendations.isNotEmpty(), reroll = false) },
        { vm.recommend(refresh = true) }, vm::openPlay)
}

internal data class PlaySuggestion(val id: String, val title: String, val description: String, val minutes: Int,
    val materialLabel: String, val icon: String = "play", val cups: Boolean = false)

@Composable internal fun RecommendationContent(eyebrow: String, minutes: Int, space: String, plays: List<PlaySuggestion>,
    loading: Boolean, loaded: Boolean, error: String?, conditions: () -> Unit, reload: () -> Unit, reroll: () -> Unit,
    open: (String) -> Unit) {
    // A pull reads the same suggestions again. A different set is asked for with the button under the list,
    // so nobody loses the play they were looking at to an accidental pull.
    ScreenRefresh(loading, onRefresh = reload)
    val firstLoading = loading && plays.isEmpty()
    Intro(if (firstLoading) "지금 맞는 놀이를 찾고 있어요" else "지금 우리에게 맞는 놀이",
        if (firstLoading) "잠시만 기다려주세요." else "시간과 준비물에 맞춰 골라봤어요.", eyebrow, size = 22)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        listOf("${minutes}분 이내", space, "간단한 준비물").forEachIndexed { i, label ->
            Row(Modifier.weight(if (i == 2) 1.25f else 1f).heightIn(min = 40.dp).clip(RoundedCornerShape(100.dp))
                .background(if (i == 0) AirangColors.Soft else AirangColors.Surface).clickable { conditions() }
                .padding(horizontal = 8.dp, vertical = 10.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                AText(label, 11, color = if (i == 0) AirangColors.Primary else AirangColors.Secondary, modifier = Modifier.weight(1f, false), align = TextAlign.Center)
                Spacer(Modifier.width(4.dp)); SvgAsset(if (i == 0) "pl02_icon_down1" else "pl02_icon_down", 14.dp)
            }
        }
    }
    if (firstLoading) { SkeletonRows(); Notice("선택한 조건은 유지해요", "목록을 불러오면 바로 보여드릴게요."); return }
    error?.let { ErrorNotice(it) { reload() } }
    if (plays.isEmpty()) {
        if (loaded && error == null) {
            Feature("조건에 맞는 놀이가 없어요", "시간이나 장소, 준비물을 바꿔볼까요?", "play")
            Notice("선택한 조건을 확인해 주세요", "나이와 필수 준비물 조건은 그대로 지켜요. 지금 선택한 값은 유지했어요.")
            PrimaryButton("조건 바꾸기", conditions)
        }
        return
    }
    Row(verticalAlignment = Alignment.CenterVertically) {
        AText("오늘의 추천 ${plays.size}", 16, true, modifier = Modifier.weight(1f))
        if (loading) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
    }
    if (plays.size < 3) AText("지금 조건에 맞는 ${plays.size}개 놀이를 찾았어요. 나이와 준비물 조건은 유지했어요.", 12, color = AirangColors.Secondary)
    val first = plays.first()
    key(first.id) {
        WhiteCard(onClick = if (loading) null else ({ open(first.id) })) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    AText(first.title, 17, true)
                    AText(first.description, 12, color = AirangColors.Secondary)
                    AText("${first.minutes}분 · ${first.materialLabel}", 11, color = AirangColors.Primary)
                }
                Box(Modifier.size(100.dp, 94.dp).clip(RoundedCornerShape(16.dp)).background(AirangColors.Feature), contentAlignment = Alignment.Center) {
                    if (first.cups) SvgAsset("pl02_illustration_cups", 96.dp, height = 86.dp)
                    else SvgAsset(illustration(first.icon, 72.dp), 72.dp)
                }
            }
            PrimaryButton("이 놀이 해보기", { open(first.id) }, enabled = !loading)
        }
    }
    plays.drop(1).forEach { play ->
        key(play.id) {
            ContentRow(play.title, play.description, "${play.minutes}분 · ${play.materialLabel}", play.icon,
                if (loading) null else ({ open(play.id) }), large = true, chevron = true)
        }
    }
    PrimaryButton("다시 추천", reroll, enabled = !loading, secondary = true, arrow = false, tag = "reroll_plays")
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
        SvgAsset("pl02_icon_heart", 14.dp); Spacer(Modifier.width(6.dp))
        AText("짧아도 괜찮아요. 함께하는 게 중요하니까요.", 10, color = AirangColors.Muted, modifier = Modifier.weight(1f, false))
    }
}

@Composable fun PlayDetailScreen(s: AppState, vm: AirangViewModel) {
    val p = s.play
    if (p == null) { Notice("이 놀이를 볼 수 없어요", "다른 놀이를 함께 찾아볼까요?"); PrimaryButton("추천으로 돌아가기", { vm.recommend() }); return }
    PlayDetailContent(p.title, p.description.replace('\n', ' '), p.icon, listOf("${p.minutes}분", p.space, "${p.minAge}세부터"),
        p.materialLabel, p.steps, p.tips)
    val favorites = vm.favorites.entries.collectAsStateWithLifecycle().value
    val selected = favorites.any { it.type == ActivityType.PLAY && it.id == p.id }
    FavoriteToggle(selected) { vm.favorites.set(ActivityType.PLAY, p.id, !selected) }
}

@Composable internal fun PlayDetailContent(title: String, description: String, icon: String, labels: List<String>,
    materials: String, steps: List<String>, tip: String) {
    Feature(title, description, icon, 72.dp)
    // Facts about the play, not a choice: none of them is shown as selected.
    Choices(labels, null)
    AText("준비물 · $materials", 14, true)
    if (steps.isNotEmpty()) WhiteCard {
        steps.forEachIndexed { i, text ->
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(28.dp).clip(RoundedCornerShape(12.dp)).background(AirangColors.Soft), contentAlignment = Alignment.Center) { AText("${i+1}", 12, true, AirangColors.Primary) }
                AText(text, 14, color = AirangColors.Secondary, modifier = Modifier.weight(1f))
            }
        }
    }
    if (tip.isNotBlank()) Notice("부모에게 작은 팁", tip)
}

@Composable fun TimerScreen(s: AppState, vm: AirangViewModel) {
    val d = s.draft ?: return
    val p = PlayCatalog.find(d.playId) ?: return
    val elapsed = d.timer.elapsed(s.tick) / 1000
    TimerContent(p.title, p.minutes, elapsed, d.timer.running, p.steps, d.step, vm::step, vm::toggleTimer,
        vm.preferences.getBoolean("timerNotice", true))
}

@Composable internal fun TimerContent(title: String, minutes: Int?, elapsed: Long, running: Boolean, steps: List<String>,
    step: Int, onStep: (Int) -> Unit, onToggle: () -> Unit, showNotice: Boolean = true) {
    Intro("같이 노는 시간", "아이의 속도에 맞춰 천천히 해봐요.", title)
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(AirangColors.Soft).padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        AText(String.format(Locale.ROOT, "%02d:%02d", elapsed/60, elapsed%60), 48, true, AirangColors.Primary, Modifier.testTag("timer_value"))
        AText(listOfNotNull(minutes?.let { "${it}분 놀이" }, if (running) "함께하는 중" else "잠시 쉬는 중").joinToString(" · "), 12, color = AirangColors.Secondary)
    }
    if (minutes != null && elapsed >= minutes * 60 && showNotice) Notice("충분히 함께했어요", "원하면 조금 더 놀아도 괜찮아요. 준비되면 놀이를 마치고 기록해 주세요.")
    if (steps.isNotEmpty()) {
        val current = step.coerceIn(steps.indices)
        val stage = when (current) {
            steps.lastIndex -> "마지막 단계"
            0 -> "마음을 열어요"
            else -> "함께 즐겨요"
        }
        Notice("${current + 1}/${steps.size}단계 · $stage", steps[current],
            Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        // Both buttons keep their slot on every step. When one disappeared, the other slid under the finger
        // and a second tap on "next" at the last step went back instead.
        if (steps.size > 1) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            StepButton("이전 단계", { onStep(-1) }, Modifier.weight(1f), enabled = current > 0)
            StepButton("다음 단계", { onStep(1) }, Modifier.weight(1f), enabled = current < steps.lastIndex)
        }
    }
    PrimaryButton(if (running) "잠깐 멈추기" else "계속하기", onToggle, secondary = true, tag = "toggle_timer")
    AText("시간이 끝나도 자동으로 기록되지 않아요.", 12, color = AirangColors.Secondary)
}

@Composable fun ReflectionScreen(s: AppState, vm: AirangViewModel, pickPhoto: () -> Unit) {
    val d = s.draft ?: return
    val p = PlayCatalog.find(d.playId) ?: return
    ReflectionContent(s.childName, vm.authorName, p.title, p.icon, if (d.editing) "기록 수정" else "오늘",
        d.reaction, d.minutesInput, d.memo, !s.saving, vm::reaction, vm::minutes, vm::memo)
    if (d.photoUri.isNotEmpty()) { LocalPhoto(d.photoUri); PrimaryButton("사진 빼기", { vm.photo("") }, secondary = true, enabled = !s.saving) }
    PrimaryButton(if (d.photoUri.isEmpty()) "사진 추가 · 선택" else "사진 바꾸기", pickPhoto, secondary = true, enabled = !s.saving)
    s.saveError?.let { Notice("저장하지 못했어요", it, Modifier.testTag("save_error")) }
}

@Composable internal fun ReflectionContent(childName: String, author: String, title: String, icon: String,
    contextLabel: String, reaction: String, minutes: String, memo: String, enabled: Boolean,
    onReaction: (String) -> Unit, onMinutes: (String) -> Unit, onMemo: (String) -> Unit,
    timeHint: String = "실제로 함께한 시간으로 바꿀 수 있어요.", measuredDuration: String? = null) {
    Intro("${childName.withParticle("은", "는")} 어땠나요?", "작은 반응 하나만 남겨도 충분해요.")
    ContentRow(title, "${author.withParticle("과", "와")} 함께", "$contextLabel · ${measuredDuration ?: "${minutes.ifEmpty { "0" }}분"}", icon)
    Choices(PlayDraft.reactions, reaction, if (enabled) onReaction else null, "아이의 반응 · 필수")
    val invalidTime = minutes.toIntOrNull() !in 1..1440
    AirangField("함께한 시간", minutes, onMinutes,
        if (invalidTime) "1~1440분 사이로 입력해 주세요." else timeHint, numeric = true, enabled = enabled, error = invalidTime, tag = "duration_input")
    AirangField("기억할 한 줄 · 선택", memo, onMemo, "${memo.length} / 200자", enabled = enabled, tag = "memo_input")
}

@Composable private fun StepButton(label: String, onClick: () -> Unit, modifier: Modifier, enabled: Boolean) {
    Box(modifier.heightIn(min = 48.dp).clip(RoundedCornerShape(12.dp)).background(if (enabled) AirangColors.Surface else AirangColors.Line)
        .clickable(enabled = enabled, role = Role.Button, onClick = onClick).padding(12.dp),
        contentAlignment = Alignment.Center) {
        AText(label, 12, color = if (enabled) AirangColors.Secondary else AirangColors.Muted, align = TextAlign.Center)
    }
}
