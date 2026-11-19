package com.airang.app.hosted

import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Checkbox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.airang.app.domain.PlayDraft
import com.airang.app.domain.Screen
import com.airang.app.ui.*
import kotlinx.coroutines.delay
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private val activityDate = DateTimeFormatter.ofPattern("yyyy.MM.dd HH:mm").withZone(ZoneId.systemDefault())
private fun duration(seconds: Int) = "${seconds / 60}분 ${seconds % 60}초"

@Composable internal fun HostedPlayScreens(flow: HostedPlayFlow, busy: Boolean, my: MyServices, recordTools: @Composable () -> Unit, manage: (String) -> Unit) {
    BackHandler { if (!busy) flow.back() }
    when (flow.screen) {
        Screen.CONDITIONS -> Filters(flow, busy)
        Screen.RECOMMENDATIONS -> {
            Intro("지금 우리에게 맞는 놀이", "시간과 준비물에 맞춰 골랐어요.")
            if (flow.recommendations.isEmpty()) Notice("조건에 맞는 놀이가 없어요", "시간·공간·준비물을 바꿔보세요.")
            flow.recommendations.forEach { p ->
                ContentRow(p.title, p.summary, "${p.minutes}분", "play", { if (!busy) flow.detail(p.id) }, chevron = true)
            }
            PrimaryButton("조건 바꾸기", flow::back, secondary = true, enabled = !busy)
        }
        Screen.PLAY_DETAIL -> flow.play?.let { p ->
            Feature(p.title, p.summary, "play", 72.dp)
            AText("${p.minutes}분 · ${p.materials.joinToString().ifEmpty { "준비물 없음" }}")
            if (p.steps.isNotEmpty()) WhiteCard { p.steps.forEachIndexed { index, text -> AText("${index + 1}. $text") } }
            if (p.safety.isNotBlank()) Notice("함께할 때 기억해요", p.safety)
            FavoriteButton(my, p.id, "play", busy)
            PrimaryButton("놀이 시작", flow::start)
        }
        Screen.TIMER -> flow.draft?.let { d ->
            var elapsed by remember(d.timer) { mutableLongStateOf(d.timer.elapsed(SystemClock.elapsedRealtime())) }
            LaunchedEffect(d.timer) {
                while (d.timer.running) {
                    elapsed = d.timer.elapsed(SystemClock.elapsedRealtime())
                    if (elapsed - d.timer.accumulatedMs >= 15_000) flow.checkpoint()
                    delay(250)
                }
            }
            LifecycleEventEffect(Lifecycle.Event.ON_STOP) { flow.checkpoint() }
            Intro("같이 노는 시간", d.title)
            WhiteCard { AText(duration((elapsed / 1000).toInt()), 36, true, AirangColors.Primary) }
            PrimaryButton(if (d.timer.running) "잠깐 멈추기" else "계속하기", flow::toggle, secondary = true)
            PrimaryButton("놀이 마치기", flow::finish)
        }
        Screen.REFLECTION -> flow.draft?.let { d ->
            Intro("아이의 반응은 어땠나요?", "${d.title} · ${duration(d.seconds)}")
            Choices(PlayDraft.reactions, d.reaction, { if (!busy && !d.submitted) flow.reflect(it, d.memo) }, "아이의 반응")
            AirangField("기억할 한 줄", d.memo, { flow.reflect(d.reaction, it) }, "${d.memo.length} / 200자",
                enabled = !busy && !d.submitted)
            if (d.submitted) AText("전송한 내용으로 다시 확인해요. 이미 저장됐다면 같은 기록을 열어요.")
            PrimaryButton(if (d.submitted) "저장 결과 확인" else "활동 기록 저장", flow::submit,
                enabled = !busy && d.reaction in PlayDraft.reactions)
            if (!d.submitted) {
                var discard by remember { mutableStateOf(false) }
                PrimaryButton("작성 취소", { discard = true }, enabled = !busy, secondary = true)
                if (discard) ConfirmDialog("작성 중인 기록을 지울까요?", "이번 놀이의 시간과 메모가 지워져요.",
                    "지우기", flow::discard, { discard = false })
            }
        }
        Screen.COMPLETE -> flow.saved?.let { r ->
            Feature("놀이 기록을 남겼어요", "${r.child} · ${r.title}", "smile", 72.dp)
            PrimaryButton("저장한 기록 보기", { flow.openRecord(r.id) }, enabled = !busy)
            PrimaryButton("활동 기록 목록", flow::records, enabled = !busy, secondary = true)
        }
        Screen.RECORDS -> {
            Intro("가족 활동 기록", flow.family.family.name)
            recordTools()
            val page = flow.page
            if (page != null && page.items.isEmpty()) Notice("아직 활동 기록이 없어요", "놀이를 마치고 첫 기록을 남겨보세요.")
            page?.items?.forEach { r ->
                ContentRow(r.title, "${r.child} · ${r.reaction}", activityDate.format(r.happenedAt), "heart",
                    { if (!busy) flow.openRecord(r.id) }, chevron = true)
            }
            if (page?.next != null) PrimaryButton("더 보기", { flow.loadPage(true) }, enabled = !busy)
            PrimaryButton("목록 새로고침", { flow.loadPage(false) }, enabled = !busy, secondary = true)
        }
        Screen.RECORD_DETAIL -> flow.record?.let { r ->
            PrimaryButton("사진·기록 관리", { manage(r.id) }, enabled = !busy, secondary = true)
            Intro(r.title, activityDate.format(r.happenedAt))
            WhiteCard {
                AText("${r.child} · ${r.author}와 함께", 16, true)
                AText("함께한 시간 · ${duration(r.seconds)}")
                AText("아이의 반응 · ${r.reaction}")
                if (r.memo.isNotBlank()) AText(r.memo)
            }
        }
        else -> Unit
    }
    if (busy) SkeletonRows()
    if (flow.screen != Screen.RECOMMENDATIONS) PrimaryButton("돌아가기", flow::back, enabled = !busy, secondary = true)
}

@Composable private fun Filters(flow: HostedPlayFlow, busy: Boolean) {
    val f = flow.filters
    Intro("지금, 얼마나 함께할 수 있나요?", "함께할 아이와 오늘의 놀이 조건을 선택해주세요.")
    if (flow.family.children.size == 1) AText(flow.family.children.first().name, 16, true)
    else flow.family.children.forEach { c ->
        PrimaryButton(c.name, { flow.filter(f.copy(child = c.id)) }, enabled = !busy, secondary = c.id != f.child)
    }
    Choices(listOf("10분", "20분", "30분"), "${f.minutes}분",
        { if (!busy) flow.filter(f.copy(minutes = it.removeSuffix("분").toInt())) }, "함께할 시간")
    Choices(listOf("차분", "보통", "활발"), f.mood, { if (!busy) flow.filter(f.copy(mood = it)) }, "아이 상태")
    Choices(listOf("실내", "실외"), f.space, { if (!busy) flow.filter(f.copy(space = it)) }, "놀이할 공간")
    val available = flow.family.supplies.filter { it.available }.map { it.name }
    val selected = f.materials ?: available
    WhiteCard {
        AText("우리 집 준비물", 16, true)
        if (available.isEmpty()) AText("준비물 없이 할 수 있는 놀이를 찾아요.")
        available.forEach { name ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(name in selected, { checked ->
                    val next = if (checked) selected + name else selected - name
                    flow.filter(f.copy(materials = if (next.toSet() == available.toSet()) null else next))
                }, enabled = !busy)
                AText(name)
            }
        }
    }
    PrimaryButton("놀이 추천받기", flow::recommend, enabled = !busy && f.child.isNotBlank() && (f.materials?.size ?: 0) <= 50)
}
