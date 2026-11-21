package com.airang.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.airang.app.*
import com.airang.app.domain.*

internal val extraScreens = setOf(Screen.CONNECTION, Screen.MEMORY, Screen.REPORT, Screen.SETTINGS, Screen.PROFILE, Screen.WITHDRAW, Screen.FAVORITES)

@Composable internal fun ExtraScreen(s: AppState, vm: AirangViewModel, identity: IdentityViewModel?, story: StoryViewModel?, outing: OutingViewModel?) {
    when (s.screen) {
        Screen.CONNECTION -> ConnectionScreen(vm, story)
        Screen.MEMORY -> if (s.selectedRecordId != null && s.record == null) ScreenFrame(s.screen, vm::back) {
            when {
                s.recordsLoading -> SkeletonRows()
                s.recordsError != null -> ErrorNotice(s.recordsError, vm::loadRecords)
                else -> Notice("기록을 찾을 수 없어요", "목록에서 다른 기록을 확인해주세요.")
            }
        } else MemoryEditor(s, vm)
        Screen.REPORT -> WeeklyReport(s, vm, identity?.state?.collectAsStateWithLifecycle()?.value?.data?.family?.members.orEmpty())
        Screen.FAVORITES -> FavoritesScreen(vm, story, outing)
        else -> if (identity != null) AccountScreen(s.screen, identity, vm) else ScreenFrame(s.screen, vm::back) {
            Notice("가족 연결이 필요해요", "가족 프로필에서 계정을 연결해주세요.")
        }
    }
}

@Composable internal fun ScreenFrame(screen: Screen, back: () -> Unit, footer: (@Composable () -> Unit)? = null, backEnabled: Boolean = true, content: @Composable ColumnScope.() -> Unit) {
    ScreenFrame(screen.specId, screen.title, back, footer, backEnabled, content)
}

@Composable internal fun ScreenFrame(specId: String, title: String, back: () -> Unit, footer: (@Composable () -> Unit)? = null, backEnabled: Boolean = true, content: @Composable ColumnScope.() -> Unit) {
    BackHandler { if (backEnabled) back() }
    Column(Modifier.widthIn(max = 600.dp).fillMaxSize().background(AirangColors.Background).testTag("screen_$specId")) {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).background(Color.White), verticalAlignment = Alignment.CenterVertically) {
            if (specId == Screen.MY.specId) Spacer(Modifier.width(20.dp)) else IconButton(onClick = back, enabled = backEnabled, modifier = Modifier.testTag("back")) { SvgAsset("pl01_icon_back", 24.dp, description = "뒤로") }
            AText(title, 18, true)
        }
        RevealViewport(Modifier.weight(1f).fillMaxWidth()) {
            Column(Modifier.fillMaxSize().screenEntrance(specId).verticalScroll(rememberScrollState()).padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp), content = content)
        }
        if (specId == Screen.MY.specId && footer != null) footer()
        else if (footer != null) Column(Modifier.fillMaxWidth().background(Color.White).padding(horizontal = 24.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)) { footer() }
    }
}

@Composable internal fun ConfirmDialog(title: String, body: String, confirmLabel: String, confirm: () -> Unit, cancel: () -> Unit, cancelLabel: String = "취소") {
    val safeFocus = remember { FocusRequester() }
    AlertDialog(onDismissRequest = cancel, title = { AText(title, 20, true) }, text = { AText(body) },
        confirmButton = { TextButton(onClick = confirm) { AText(confirmLabel, color = AirangColors.Primary) } },
        dismissButton = {
            TextButton(onClick = cancel, modifier = Modifier.focusRequester(safeFocus)) { AText(cancelLabel) }
            LaunchedEffect(Unit) { safeFocus.requestFocus() }
        })
}

@Composable internal fun EditorFrame(screen: Screen, dirty: Boolean, busy: Boolean, back: () -> Unit, footer: @Composable () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    var confirm by rememberSaveable { mutableStateOf(false) }
    ScreenFrame(screen, { if (!busy) { if (dirty) confirm = true else back() } }, footer, !busy, content)
    // The question and its confirming button say the same thing: leaving discards what was typed.
    if (confirm) ConfirmDialog("저장하지 않고 나갈까요?", "나가면 작성 중인 내용을 잃게 돼요.", "저장하지 않고 나가기",
        { confirm = false; back() }, { confirm = false }, "계속 작성")
}
