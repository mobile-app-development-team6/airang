package com.airang.app.hosted

import androidx.core.net.toUri
import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.airang.app.domain.PlayConditions
import com.airang.app.domain.activityDurationLabel
import com.airang.app.domain.Screen
import com.airang.app.ui.*
import kotlinx.coroutines.delay
import java.time.Instant
import java.time.LocalDate
import java.time.Period
import java.time.format.DateTimeFormatter

@Composable internal fun HostedPlayScreens(flow: HostedPlayFlow, state: AccountUi, vm: HostedAccountModel, tabs: @Composable (Screen) -> Unit) {
    val desk = vm.desk ?: return
    val me = state.data?.me ?: return
    val busy = state.busy
    val screen = flow.screen
    val d = flow.draft
    val f = flow.filters
    val child = flow.family.children.find { it.id == f.child }
    val age = child?.let { Period.between(LocalDate.parse(it.birthDate), LocalDate.now(korea)).years }
    val eyebrow = if (f.additionalChildren.isNotEmpty()) flow.family.children.filter { it.id == f.child || it.id in f.additionalChildren }.joinToString(" · ") { it.name } else listOfNotNull(child?.name, age?.let { "${it}세 맞춤" }).joinToString(" · ")
    val holder = rememberSaveableStateHolder()
    var dialog by rememberSaveable(flow.family.family.id) { mutableStateOf<String?>(null) }
    val back: () -> Unit = {
        // A slow load is dropped by the first back press; a save in flight is left to finish.
        if (busy) { vm.interruptRead() }
        else {
            vm.clearPlayError()
            when (screen) {
                Screen.TIMER -> dialog = "stop"
                Screen.REFLECTION -> if (d?.submitted == true) flow.back() else dialog = "draft"
                else -> flow.back()
            }
        }
    }
    BackHandler(onBack = back)
    val shelf = { vm.openStories(false) }
    val addMemory = { vm.openDesk { it.editor(false) } }
    val report = { vm.openDesk { it.weekly(LocalDate.now(korea)) } }
    val hasChild = flow.family.children.isNotEmpty()
    val primary: Pair<String, () -> Unit>? = when (screen) {
        Screen.CONDITIONS -> "우리에게 맞는 놀이 찾기" to flow::recommend
        Screen.PLAY_DETAIL -> if (d != null) "진행 중인 놀이 이어가기" to flow::resumeDraft else "함께 놀이 시작" to flow::start
        Screen.TIMER -> "놀이 마치고 기록" to flow::finish
        Screen.REFLECTION -> (if (d?.submitted == true) "저장 결과 확인" else "우리 가족 기록에 저장") to {
            flow.submit { uri, key -> desk.attachPhoto(uri.toUri(), key) }
        }
        Screen.COMPLETE -> "전체 기록 보기" to { flow.records(selectedKind = null) }
        Screen.RECORDS -> if (hasChild) "새로운 기억 남기기" to addMemory else null
        else -> null
    }

    Box(Modifier.fillMaxSize().background(AirangColors.Surface).windowInsetsPadding(WindowInsets.safeDrawing).imePadding(), contentAlignment = Alignment.TopCenter) {
        Column(Modifier.widthIn(max = 600.dp).fillMaxSize().background(AirangColors.Canvas).testTag("screen_${screen.specId}")) {
            ActivityAppBar(screen, canLeave(busy), back, { dialog = "favorites"; vm.my.openList() })
            RevealViewport(Modifier.weight(1f).fillMaxWidth().background(AirangColors.Background)) {
                holder.SaveableStateProvider(screen.name) {
                    Column(Modifier.fillMaxSize().screenEntrance(screen).verticalScroll(rememberScrollState())
                        .padding(horizontal = 24.dp).padding(top = 12.dp, bottom = 24.dp),
                        verticalArrangement = Arrangement.spacedBy(16.dp)) {
                        if (screen == Screen.PLAY_DETAIL || screen == Screen.RECORD_DETAIL) {
                            state.error?.let { ErrorNotice(it, errorTitle(it), flow::retryDetail) }
                            if (busy && ((screen == Screen.PLAY_DETAIL && flow.play == null) ||
                                    (screen == Screen.RECORD_DETAIL && flow.record == null))) SkeletonRows()
                        } else if (screen !in setOf(Screen.RECOMMENDATIONS, Screen.RECORDS)) {
                            state.error?.let { Notice("확인해주세요", it) }
                        }
                        when (screen) {
                            Screen.CONDITIONS -> HostedConditions(flow, eyebrow, busy) { dialog = "materials" }
                            Screen.RECOMMENDATIONS -> RecommendationContent(eyebrow, f.minutes, f.space,
                                flow.recommendations.map { it.suggestion() }, busy, flow.loadedRecommendations, state.error,
                                { if (!busy) { vm.clearPlayError(); flow.conditions() } }, flow::reloadRecommendations, flow::recommend, flow::detail)
                            Screen.PLAY_DETAIL -> flow.play?.let { p ->
                                val labels = listOfNotNull("${p.minutes}분", p.space, p.minMonths?.let {
                                    if (it % 12 == 0) "${it / 12}세부터" else "${it}개월부터"
                                })
                                PlayDetailContent(p.title, p.summary, p.suggestion().icon, labels, p.suggestion().materialLabel, p.steps, p.safety)
                                if (flow.favoriteDetail && d == null) PlayParticipants(flow, busy)
                                FavoriteButton(vm.my, p.id, busy)
                            }
                            Screen.TIMER -> if (d != null) HostedTimer(flow, d)
                            Screen.REFLECTION -> if (d != null) {
                                val name = flow.family.children.filter { it.id == d.child || it.id in d.additionalChildren }.joinToString(" · ") { it.name }
                                HostedReflection(flow, desk, d, name, me.name, !busy && !d.submitted)
                            }
                            Screen.COMPLETE -> flow.saved?.let { r ->
                                CompletionArt()
                                CompletedRecord(r.display(), "가족 기록에 저장했어요.")
                                BedtimeStoryLink(false, shelf)
                            }
                            Screen.RECORDS -> {
                                FamilyDraftButtons(desk, !busy) { slot -> vm.openDesk { it.resumeEntry(slot) } }
                                HostedRecords(flow, busy, state.error, { vm.openPlay(false) }, addMemory, report) {
                                    vm.openDesk { it.outings.conditions() }
                                }
                            }
                            Screen.RECORD_DETAIL -> flow.record?.let { r ->
                                HostedRecordDetail(r, desk, busy, { vm.editPlayRecord(r.id) }, flow::deleteRecord)
                                if (r.kind == "outing" && r.authorId == me.id)
                                    PrimaryButton("사진·기록 관리", { vm.openDesk { it.detail(r.id) } }, enabled = !busy, secondary = true)
                            }
                            else -> Unit
                        }
                    }
                }
            }
            primary?.let { (label, click) ->
                val enabled = !busy && when (screen) {
                    Screen.CONDITIONS -> child != null && (f.materials?.size ?: 0) <= 50
                    Screen.PLAY_DETAIL -> d != null || (flow.play != null && child != null)
                    Screen.REFLECTION -> d?.valid == true
                    else -> true
                }
                // "Start" and "finish" sit in the same place on consecutive screens. A second tap meant for
                // "start" must not end the play it has just begun, so the timer's button waits a moment.
                val settled = rememberSettled(screen, enabled = screen == Screen.TIMER)
                Box(Modifier.fillMaxWidth().background(AirangColors.Surface).padding(horizontal = 24.dp, vertical = 16.dp)) {
                    PrimaryButton(label, { if (settled()) click() }, enabled = enabled, loading = busy && screen == Screen.REFLECTION, tag = "primary_action")
                }
            }
            if (screen == Screen.RECORDS || screen == Screen.RECOMMENDATIONS) tabs(screen)
        }
    }
    when (dialog) {
        "materials" -> PlayOptionsDialog("우리 집 준비물", { dialog = null }) {
            val available = flow.family.supplies.filter { it.available }.map { it.name }
            val selected = f.materials ?: available
            if (available.isEmpty()) AText("준비물 없이 할 수 있는 놀이를 찾아요.")
            available.forEach { name ->
                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(name in selected, role = Role.Checkbox) { checked ->
                    val next = if (checked) selected + name else selected - name
                    flow.filter(f.copy(materials = next.takeUnless { it.toSet() == available.toSet() }))
                }, verticalAlignment = Alignment.CenterVertically) { Checkbox(name in selected, null); AText(name) }
            }
        }
        "favorites" -> PlayOptionsDialog("찜한 놀이", { dialog = null }) {
            state.error?.let { Notice("확인해주세요", it) }
            Favorites(vm.my, busy, kind = "play", reloadButton = true, open = { _, id ->
                dialog = null
                flow.detail(id)
            })
        }
        "stop" -> ConfirmDialog("놀이를 잠시 그만할까요?", "중단한 놀이는 기록으로 저장되지 않아요.",
            "놀이 중단하기", { dialog = null; flow.discard() }, { dialog = null }, "계속 놀이하기")
        "draft" -> PlayOptionsDialog("작성 중인 기록", { dialog = null }) {
            PrimaryButton("나중에 이어서 작성", { dialog = null; flow.back() })
            PrimaryButton("저장하지 않고 나가기", { dialog = null; flow.discard() }, secondary = true)
        }
    }
}

@Composable private fun HostedConditions(flow: HostedPlayFlow, eyebrow: String, busy: Boolean, openMaterials: () -> Unit) {
    val f = flow.filters
    val supplies = f.materials ?: flow.family.supplies.filter { it.available }.map { it.name }
    ConditionsContent(eyebrow, PlayConditions(f.minutes, f.mood, f.space, supplies.toSet()),
        { if (!busy) flow.filter(f.copy(minutes = it.minutes, mood = it.mood, space = it.space)) },
        { if (!busy) openMaterials() }) {
        PlayParticipants(flow, busy)
    }
}

@Composable private fun PlayParticipants(flow: HostedPlayFlow, busy: Boolean) {
    val filters = flow.filters
    if (flow.family.children.size > 1) ParticipantPicker(flow.family.children, filters.child, filters.additionalChildren, !busy) { first, others ->
        flow.filter(filters.copy(child = first, additionalChildren = others))
    }
}

@Composable private fun HostedRecords(flow: HostedPlayFlow, busy: Boolean, error: String?, startPlay: () -> Unit,
    addMemory: () -> Unit, report: () -> Unit, findOutings: () -> Unit) {
    val hasChild = flow.family.children.isNotEmpty()
    val page = flow.page
    RecordListContent(page?.items.orEmpty().map { it.display() }, kindLabels[flow.kind] ?: "전체",
        flow.family.family.name, busy, error, flow.weekly, "가족 기록", korea, { "play" },
        flow::retryPage, { label -> if (!busy) flow.selectKind(kindLabels.entries.find { it.value == label }?.key) },
        flow::openRecord, if (hasChild) startPlay else null, if (hasChild) addMemory else null, report,
        onFindOutings = findOutings.takeUnless { busy })
    if (flow.weekUnavailable) ErrorNotice("주간 집계를 불러오지 못했어요.", flow::refreshWeekly)
    if (flow.recordPage > 0 || page?.next != null) PlacePager(flow.recordPage, page?.next != null, !busy, flow::previousPage) { flow.loadPage(true) }
    ScreenRefresh(busy) { flow.loadPage(false) }
}

private fun ServerPlay.suggestion(): PlaySuggestion {
    val icon = when (category) {
        "몸짓" -> "smile"
        "이야기" -> "book"
        else -> "play"
    }
    return PlaySuggestion(id, title, summary, minutes, materials.joinToString(" · ").ifBlank { "준비물 없음" },
        icon, cups = "종이컵" in materials)
}

@Composable private fun PlayOptionsDialog(title: String, close: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    AirangDialog(title, close, confirm = { DialogButton("닫기", close) },
        text = { Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp), content = content) })
}

@Composable private fun HostedTimer(flow: HostedPlayFlow, d: HostedPlayDraft) {
    var elapsed by remember(d.timer) { mutableLongStateOf(d.timer.elapsed(SystemClock.elapsedRealtime())) }
    LaunchedEffect(d.timer) {
        while (d.timer.running) {
            elapsed = d.timer.elapsed(SystemClock.elapsedRealtime())
            if (elapsed - d.timer.accumulatedMs >= 15_000) flow.checkpoint()
            delay(250)
        }
    }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { flow.checkpoint() }
    TimerContent(d.title, d.plannedMinutes, elapsed / 1000, d.timer.running, d.steps, d.step, flow::step, flow::toggle)
}

@Composable private fun HostedReflection(flow: HostedPlayFlow, desk: FamilyWorkspace, d: HostedPlayDraft, child: String, author: String, enabled: Boolean) {
    val measured = if (d.editedMinutes == null) activityDurationLabel(d.seconds.toLong()) else null
    val dateLabel = Instant.parse(d.finishedAt).atZone(korea).format(DateTimeFormatter.ofPattern("yyyy.MM.dd"))
    ReflectionContent(child, author, d.title, "play", dateLabel, d.reaction, d.minutesInput, d.memo, enabled,
        { flow.reflect(it, d.memo) }, flow::minutes, { flow.reflect(d.reaction, it) },
        if (measured != null) "타이머로 잰 시간은 ${measured}입니다. 분 단위로 수정할 수 있어요."
        else "수정한 시간으로 저장해요.", measuredDuration = measured)
    var unavailable by rememberSaveable { mutableStateOf(false) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) {
            unavailable = try {
                flow.photo(uri.toString(), fromPicker = true)
                false
            } catch (_: SecurityException) { true }
        }
    }
    val hasPhoto = d.photoUri.isNotEmpty() || d.photoMediaId.isNotEmpty()
    if (hasPhoto) {
        if (d.photoMediaId.isNotEmpty()) ServerPhoto(d.photoMediaId, desk) else LocalPhoto(d.photoUri)
        PrimaryButton("사진 빼기", { flow.photo("") }, enabled = enabled, secondary = true)
    }
    if (unavailable) Notice("사진을 열 수 없어요", "다른 사진을 선택하거나 사진 없이 저장할 수 있어요.")
    PrimaryButton(if (hasPhoto) "사진 바꾸기" else "사진 추가 · 선택",
        { picker.launch(arrayOf("image/jpeg", "image/png", "image/webp")) }, enabled = enabled, secondary = true)
    if (d.submitted) AText("전송한 내용으로 다시 확인해요. 이미 저장됐다면 같은 기록을 열어요.")
}

@Composable internal fun HostedRecordDetail(r: ServerActivity, desk: FamilyWorkspace, busy: Boolean, edit: () -> Unit, delete: () -> Unit) {
    RecordDetailContent(r.display(), "play", korea, "가족 기록에 저장했어요.") {
        r.photos.forEach { ServerPhoto(it, desk) }
    }
    if (r.authorId == desk.user) {
        var confirm by rememberSaveable(r.id) { mutableStateOf(false) }
        RecordActions(!busy, edit) { confirm = true }
        if (confirm) ConfirmDialog("기록을 삭제할까요?", "‘${r.title}’ 기록은 삭제 후 복구할 수 없어요.", "기록 삭제",
            { confirm = false; delete() }, { confirm = false })
    }
}
