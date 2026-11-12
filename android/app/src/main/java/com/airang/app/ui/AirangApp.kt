package com.airang.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.airang.app.*
import com.airang.app.domain.Screen

@Composable fun AirangApp(vm: AirangViewModel) {
    val state by vm.state.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }
    val holder = rememberSaveableStateHolder()
    LaunchedEffect(state.message) {
        state.message?.let { message -> snackbar.showSnackbar(message); vm.clearMessage(message) }
    }
    BackHandler(BuildConfig.MOCK_MODE && state.screen != Screen.HOME) { vm.back() }

    Box(Modifier.fillMaxSize().background(Color.White).windowInsetsPadding(WindowInsets.safeDrawing).imePadding(),
        contentAlignment = Alignment.TopCenter) {
        if (!BuildConfig.MOCK_MODE) {
            Column(Modifier.widthIn(max = 600.dp).fillMaxSize().verticalScroll(rememberScrollState())
                .padding(AirangSpacing.Screen), verticalArrangement = Arrangement.spacedBy(AirangSpacing.Lg)) {
                Intro("서비스 연결을 준비하고 있어요", "실제 연동 모드")
                Notice("연동 설정이 필요해요", "현재 설치된 앱은 실제 연동 모드입니다. 로컬 화면을 확인하려면 AIRANG · 로컬 앱을 실행해 주세요.")
            }
            return@Box
        }
        Column(Modifier.widthIn(max = 600.dp).fillMaxSize().background(AirangColors.Canvas)
            .testTag("screen_${state.screen.specId}")) {
            AppBar(state, vm)
            Box(Modifier.weight(1f).fillMaxWidth().background(AirangColors.Background)) {
                holder.SaveableStateProvider(state.screen.name) {
                    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())
                        .padding(horizontal = AirangSpacing.Screen).padding(top = AirangSpacing.Md, bottom = AirangSpacing.Screen),
                        verticalArrangement = Arrangement.spacedBy(if (state.screen == Screen.HOME) AirangSpacing.Xl else AirangSpacing.Lg)) {
                        when (state.screen) {
                            Screen.HOME -> HomeScreen(state, vm)
                            Screen.TOGETHER -> TogetherScreen(vm)
                            else -> PreparingScreen(state.screen, vm)
                        }
                    }
                }
            }
            // Reserve space so a multiline notice cannot cover card actions at large font sizes.
            if (state.message != null) {
                SnackbarHost(snackbar, Modifier.fillMaxWidth().padding(horizontal = AirangSpacing.Lg, vertical = AirangSpacing.Sm))
            }
            BottomTabs(state.screen, vm::tab)
        }
    }
}

@Composable private fun PreparingScreen(screen: Screen, vm: AirangViewModel) {
    val records = screen == Screen.RECORDS
    Intro(if (records) "성장 기록을 준비하고 있어요" else "우리 가족 공간을 준비하고 있어요",
        if (records) "함께한 순간을 모아볼 수 있도록 준비 중이에요." else "가족 정보와 설정을 한곳에서 만나요.")
    Notice("준비 중", if (records) "기록 목록과 상세 화면은 다음 작업에서 연결됩니다. 기기에 저장된 기록은 그대로 보관돼요."
        else "가족 연결과 계정 설정은 다음 단계에서 만나요.")
    PrimaryButton("홈으로 돌아가기", { vm.tab(Screen.HOME) }, secondary = true)
}

@Composable private fun AppBar(state: AppState, vm: AirangViewModel) {
    if (state.screen == Screen.HOME && LocalDensity.current.fontScale > 1.2f) {
        Column(Modifier.fillMaxWidth().background(Color.White).padding(horizontal = 24.dp, vertical = 8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SvgAsset("hm01_icon_heart", 22.dp); AText("AIRANG", 20, true); AText("로컬", 10, color = AirangColors.Muted)
            }
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                AText("지우 · 4세", 12, color = AirangColors.Secondary,
                    modifier = Modifier.weight(1f).clickable { vm.comingSoon("가족 프로필") })
                IconButton(onClick = { vm.comingSoon("알림") }) { SvgAsset("hm01_icon_bell", 22.dp, description = "알림") }
            }
        }
        return
    }
    Row(Modifier.fillMaxWidth().heightIn(min = if (state.screen == Screen.HOME) 60.dp else 56.dp)
        .background(if (state.screen == Screen.HOME) Color.White else AirangColors.Canvas)
        .padding(horizontal = AirangSpacing.Xl), verticalAlignment = Alignment.CenterVertically) {
        if (state.screen == Screen.HOME) {
            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SvgAsset("hm01_icon_heart", 22.dp); AText("AIRANG", 20, true); AText("로컬", 9, color = AirangColors.Muted)
            }
            Row(Modifier.clip(RoundedCornerShape(100.dp)).background(AirangColors.Canvas)
                .clickable { vm.comingSoon("가족 프로필") }.padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically) {
                AText("지우 · 4세", 11, color = AirangColors.Secondary)
                Spacer(Modifier.width(4.dp)); SvgAsset("hm01_icon_down", 12.dp)
            }
            IconButton(onClick = { vm.comingSoon("알림") }) { SvgAsset("hm01_icon_bell", 22.dp, description = "알림") }
        } else {
            AText(state.screen.title, 18, true)
        }
    }
}

@Composable private fun BottomTabs(screen: Screen, navigate: (Screen) -> Unit) {
    val prefix = when (screen) { Screen.HOME -> "hm01"; Screen.TOGETHER -> "hm02"; else -> "rc01" }
    val tabs = listOf(Triple(Screen.HOME, "홈", "home"), Triple(Screen.TOGETHER, "함께하기", "play"),
        Triple(Screen.RECORDS, "기록", "record"), Triple(Screen.MY, "마이", "user"))
    Row(Modifier.fillMaxWidth().background(Color.White).padding(horizontal = 24.dp, vertical = 8.dp)) {
        tabs.forEach { (destination, label, icon) ->
            Column(Modifier.weight(1f).heightIn(min = 48.dp).clickable(role = Role.Tab) { navigate(destination) }
                .semantics { selected = screen == destination }.testTag("tab_$label").padding(vertical = 2.dp),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                val asset = when {
                    screen == Screen.MY && icon == "user" -> "my_icon_user"
                    screen == Screen.MY && icon == "record" -> "hm01_icon_record"
                    else -> "${prefix}_icon_$icon"
                }
                SvgAsset(asset, 22.dp)
                AText(label, 10, screen == destination, if (screen == destination) AirangColors.Primary else AirangColors.Muted)
            }
        }
    }
}
