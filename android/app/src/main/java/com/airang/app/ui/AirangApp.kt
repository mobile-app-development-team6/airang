package com.airang.app.ui

import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.airang.app.*
import com.airang.app.data.Simulation
import com.airang.app.domain.*

@Composable fun AirangApp(vm: AirangViewModel, onProfile: (() -> Unit)? = null, myContent: (@Composable () -> Unit)? = null, onStories: ((Boolean) -> Unit)? = null, onOutings: (() -> Unit)? = null, identity: IdentityViewModel? = null, story: StoryViewModel? = null, outing: OutingViewModel? = null) {
    val state by vm.state.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }
    val holder = rememberSaveableStateHolder()
    val context = LocalContext.current
    val photoPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) runCatching {
            context.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            vm.photo(uri.toString())
        }.onFailure { vm.showMessage("사진을 가져오지 못했어요. 사진 없이도 기록을 저장할 수 있어요.") }
    }
    LaunchedEffect(state.message) { state.message?.let { snackbar.showSnackbar(it); vm.clearMessage(it) } }
    BackHandler(BuildConfig.MOCK_MODE && (state.screen != Screen.HOME || state.dialog != null)) { vm.back() }

    Box(Modifier.fillMaxSize().background(Color.White).windowInsetsPadding(WindowInsets.safeDrawing).imePadding(), contentAlignment = Alignment.TopCenter) {
        if (!BuildConfig.MOCK_MODE) {
            Column(Modifier.widthIn(max = 600.dp).fillMaxSize().verticalScroll(rememberScrollState())
                .padding(AirangSpacing.Screen), verticalArrangement = Arrangement.spacedBy(AirangSpacing.Lg)) {
                Intro("서비스 연결을 준비하고 있어요", "실제 연동 모드")
                Notice("연동 설정이 필요해요", "현재 설치된 앱은 실제 연동 모드입니다. 로컬 화면을 확인하려면 AIRANG · 로컬 앱을 실행해 주세요.")
            }
            return@Box
        }
        if (state.screen in extraScreens) {
            key(state.screen) { ExtraScreen(state, vm, identity, story, outing) }
            return@Box
        }
        Column(Modifier.widthIn(max = 600.dp).fillMaxSize().background(AirangColors.Canvas).testTag("screen_${state.screen.specId}")) {
            AppBar(state, vm, onProfile)
            RevealViewport(Modifier.weight(1f).fillMaxWidth().background(AirangColors.Background)) {
                holder.SaveableStateProvider(state.screen.name) {
                    Column(Modifier.fillMaxSize().screenEntrance(state.screen).verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).padding(top = 12.dp, bottom = 24.dp),
                        verticalArrangement = Arrangement.spacedBy(if (state.screen == Screen.HOME) 20.dp else 16.dp)) {
                        when (state.screen) {
                            Screen.HOME -> HomeScreen(state, vm, onStories, onOutings, story)
                            Screen.TOGETHER -> TogetherScreen(vm, state.childName, onStories, onOutings)
                            Screen.CONDITIONS -> ConditionsScreen(state, vm)
                            Screen.RECOMMENDATIONS -> RecommendationsScreen(state, vm)
                            Screen.PLAY_DETAIL -> PlayDetailScreen(state, vm)
                            Screen.TIMER -> TimerScreen(state, vm)
                            Screen.REFLECTION -> ReflectionScreen(state, vm) { photoPicker.launch(arrayOf("image/*")) }
                            Screen.COMPLETE -> CompleteScreen(state, vm, onStories)
                            Screen.RECORDS -> RecordsScreen(state, vm, onFindOutings = onOutings)
                            Screen.RECORD_DETAIL -> RecordDetailScreen(state, vm)
                            Screen.MY -> if (myContent != null) myContent() else PreparingScreen(vm)
                            else -> Unit
                        }
                    }
                }
            }
            if (state.message != null) {
                SnackbarHost(snackbar, Modifier.fillMaxWidth().padding(horizontal = AirangSpacing.Lg, vertical = AirangSpacing.Sm))
            }
            FixedAction(state, vm, onStories)
            if (state.screen in listOf(Screen.HOME, Screen.TOGETHER, Screen.RECOMMENDATIONS, Screen.RECORDS, Screen.MY)) BottomTabs(state.screen, navigate = vm::tab)
        }
    }
    state.dialog?.let { AppDialog(it, state, vm) }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable private fun AppBar(state: AppState, vm: AirangViewModel, onProfile: (() -> Unit)?) {
    if (state.screen == Screen.HOME) {
        HomeAppBar("로컬", "${state.childName} · ${state.conditions.age}세",
            onProfile = { if (onProfile != null) onProfile() else vm.comingSoon("가족 프로필") },
            onBell = { vm.comingSoon("알림") }, onDebug = { vm.dialog("debug") })
        return
    }
    ActivityAppBar(state.screen, true, vm::back, vm::toggleBookmark) { vm.dialog("debug") }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable internal fun ActivityAppBar(screen: Screen, enabled: Boolean, back: () -> Unit, bookmarks: () -> Unit,
    debug: (() -> Unit)? = null) {
    val root = screen in listOf(Screen.TOGETHER, Screen.RECORDS, Screen.MY)
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp)
        .background(if (screen == Screen.RECOMMENDATIONS) Color.White else AirangColors.Canvas)
        .padding(horizontal = if (root) 20.dp else 8.dp), verticalAlignment = Alignment.CenterVertically) {
        if (!root) IconButton(onClick = back, modifier = Modifier.testTag("back"), enabled = enabled) { SvgAsset(if (screen == Screen.RECOMMENDATIONS) "pl02_icon_back" else "pl01_icon_back",
            if (screen == Screen.RECOMMENDATIONS) 22.dp else 24.dp, description = "뒤로") }
        AText(screen.title, if (screen == Screen.RECOMMENDATIONS) 17 else 18, true,
            align = if (screen == Screen.RECOMMENDATIONS) TextAlign.Center else null,
            modifier = Modifier.weight(1f).then(if (debug == null) Modifier else Modifier.combinedClickable(onClick = {}, onLongClick = debug)))
        if (screen == Screen.RECOMMENDATIONS) IconButton(onClick = bookmarks, enabled = enabled) {
            SvgAsset("pl02_icon_bookmark", 22.dp, description = "찜 목록")
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable internal fun HomeAppBar(mode: String?, profile: String, enabled: Boolean = true,
    onProfile: () -> Unit, onBell: () -> Unit, bellLabel: String = "알림", onDebug: (() -> Unit)? = null) {
    val stacked = LocalDensity.current.fontScale > 1.2f || profile.length > 16
    val brand: @Composable (Modifier) -> Unit = { modifier ->
        Row(modifier.then(if (onDebug != null) Modifier.combinedClickable(onClick = {}, onLongClick = onDebug) else Modifier),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SvgAsset("hm01_icon_heart", 22.dp)
            AText("AIRANG", 20, true)
            if (mode != null) AText(mode, 10, color = AirangColors.Muted)
        }
    }
    val actions: @Composable RowScope.() -> Unit = {
        Box(Modifier.weight(1f), contentAlignment = if (stacked) Alignment.CenterStart else Alignment.CenterEnd) {
            Row(Modifier.clip(RoundedCornerShape(100.dp)).background(AirangColors.Canvas)
                .clickable(enabled = enabled, onClick = onProfile).padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically) {
                AText(profile, 11, color = AirangColors.Secondary, modifier = Modifier.weight(1f, fill = false))
                Spacer(Modifier.width(4.dp))
                SvgAsset("hm01_icon_down", 12.dp)
            }
        }
        IconButton(onClick = onBell, enabled = enabled) { SvgAsset("hm01_icon_bell", 22.dp, description = bellLabel) }
    }
    val bar = Modifier.fillMaxWidth().background(Color.White).padding(horizontal = 20.dp)
    if (stacked) {
        Column(bar.padding(top = 8.dp)) {
            brand(Modifier.fillMaxWidth())
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, content = actions)
        }
    } else {
        Row(bar.heightIn(min = 60.dp), verticalAlignment = Alignment.CenterVertically) {
            brand(Modifier)
            Spacer(Modifier.width(8.dp))
            actions()
        }
    }
}

@Composable internal fun BottomTabs(screen: Screen, enabled: Boolean = true, navigate: (Screen) -> Unit) {
    val active = if (screen == Screen.RECOMMENDATIONS) Screen.TOGETHER else screen
    val prefix = when (active) { Screen.HOME -> "hm01"; Screen.TOGETHER -> "hm02"; else -> "rc01" }
    val tabs = listOf(Triple(Screen.HOME, "홈", "home"), Triple(Screen.TOGETHER, "함께하기", "play"),
        Triple(Screen.RECORDS, "기록", "record"), Triple(Screen.MY, "마이", "user"))
    Row(Modifier.fillMaxWidth().background(Color.White).padding(horizontal = 8.dp, vertical = 8.dp)) {
        tabs.forEach { (destination, label, icon) ->
            Column(Modifier.weight(1f).heightIn(min = 48.dp).clickable(enabled = enabled, role = Role.Tab) { navigate(destination) }
                .semantics { selected = active == destination }.testTag("tab_$label").padding(vertical = 2.dp),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                val asset = when {
                    active == Screen.MY && icon == "user" -> "my_icon_user"
                    active == Screen.MY && icon == "record" -> "my_tab_record"
                    else -> "${prefix}_icon_$icon"
                }
                SvgAsset(asset, 22.dp)
                AText(label, 12, active == destination, if (active == destination) AirangColors.Primary else AirangColors.Muted, align = TextAlign.Center)
            }
        }
    }
}

@Composable private fun FixedAction(s: AppState, vm: AirangViewModel, onStories: ((Boolean) -> Unit)? = null) {
    val action: Pair<String, () -> Unit>? = when (s.screen) {
        Screen.CONDITIONS -> "우리에게 맞는 놀이 찾기" to { vm.recommend() }
        Screen.PLAY_DETAIL -> if (s.play != null) "함께 놀이 시작" to vm::startPlay else null
        Screen.TIMER -> "놀이 마치고 기록" to vm::finishPlay
        Screen.REFLECTION -> (if (s.saving) "기록을 저장하고 있어요" else if (s.draft?.editing == true) "수정한 기록 저장" else "우리 가족 기록에 저장") to vm::save
        Screen.COMPLETE -> "가족 목소리 동화 듣기" to { onStories?.invoke(true) ?: vm.comingSoon("가족 목소리 동화") }
        Screen.RECORDS -> "새로운 기억 남기기" to { vm.openExtra(Screen.MEMORY) }
        else -> null
    }
    action?.let { (label, onClick) ->
        Box(Modifier.fillMaxWidth().background(Color.White).padding(horizontal = 24.dp, vertical = 16.dp)) {
            PrimaryButton(label, onClick, enabled = s.screen != Screen.REFLECTION || s.draft?.valid == true,
                loading = s.screen == Screen.REFLECTION && s.saving, tag = "primary_action")
        }
    }
}

@Composable private fun AppDialog(kind: String, s: AppState, vm: AirangViewModel) {
    Dialog(onDismissRequest = { if (!s.saving) vm.dialog(null) }) {
        Column(Modifier.widthIn(max = 390.dp).fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(Color.White)
            .verticalScroll(rememberScrollState()).padding(24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            when(kind) {
                "stop" -> {
                    AText("놀이를 잠시\n그만할까요?", 24, true)
                    AText("중단한 놀이는 완료 기록으로 저장하지 않아요.", color = AirangColors.Secondary)
                    PrimaryButton("계속 놀이하기", { vm.dialog(null) })
                    PrimaryButton("놀이 중단하기", vm::discard, secondary = true)
                }
                "draft" -> {
                    AText("작성 중인 내용을\n남겨둘까요?", 24, true)
                    AText("나중에 이어 쓰거나, 작성 중인 내용을 버릴 수 있어요.", color = AirangColors.Secondary)
                    PrimaryButton("계속 작성하기", { vm.dialog(null) })
                    PrimaryButton("나중에 이어서 작성", vm::keepDraft, secondary = true)
                    PrimaryButton("저장하지 않고 나가기", vm::discard, secondary = true)
                }
                "delete" -> {
                    AText("기록을 삭제할까요?", 22, true)
                    AText("‘${s.record?.title}’ 기록을 삭제하면 되돌릴 수 없어요.", color = AirangColors.Secondary)
                    PrimaryButton("기록 남겨두기", { vm.dialog(null) }, enabled = !s.saving)
                    PrimaryButton("삭제하기", vm::deleteRecord, secondary = true, loading = s.saving)
                }
                "existing" -> {
                    AText("이어 할 놀이가 있어요", 22, true)
                    AText("진행 중인 놀이 또는 작성 중인 기록을 이어갈 수 있어요.")
                    PrimaryButton("이어서 하기", vm::resumeDraft)
                    PrimaryButton("이전 놀이 버리고 새로 시작", vm::startFresh, secondary = true)
                }
                "existing_edit" -> {
                    AText("작성 중인 내용이 있어요", 22, true)
                    AText("기존 내용을 이어 쓰거나, 버린 뒤 이 기록을 수정할 수 있어요.")
                    PrimaryButton("이어서 하기", vm::resumeDraft)
                    PrimaryButton("작성 중인 내용을 버리고 수정", vm::replaceDraftWithRecord, secondary = true)
                }
                "materials" -> {
                    AText("우리 집 준비물", 22, true)
                    AText("지금 사용할 수 있는 준비물을 골라요.", 12, color = AirangColors.Secondary)
                    listOf("종이컵", "블록", "신문지").forEach { item ->
                        Row(Modifier.fillMaxWidth().clickable {
                            val selected = s.conditions.materials
                            vm.conditions(s.conditions.copy(materials = if (item in selected) selected - item else selected + item))
                        }, verticalAlignment = Alignment.CenterVertically) {
                            Checkbox(item in s.conditions.materials, onCheckedChange = null)
                            AText(item)
                        }
                    }
                    PrimaryButton("선택 완료", { vm.dialog(null) })
                }
                "debug" -> {
                    AText("로컬 상태 확인", 22, true)
                    AText("선택한 상태가 다음 요청에 한 번 적용됩니다.", 12)
                    listOf("정상" to Simulation.NORMAL, "추천 실패" to Simulation.RECOMMENDATION_ERROR,
                        "추천 없음" to Simulation.EMPTY_RESULTS, "저장 실패" to Simulation.SAVE_ERROR,
                        "기록 조회 실패" to Simulation.RECORDS_ERROR).forEach { (title, value) ->
                        PrimaryButton(title, { vm.simulate(value); vm.dialog(null) }, secondary = true)
                    }
                    PrimaryButton("닫기", { vm.dialog(null) })
                }
            }
        }
    }
}

@Composable private fun PreparingScreen(vm: AirangViewModel) {
    Intro("우리 가족 공간을 준비하고 있어요", "가족 정보와 설정을 한곳에서 만나요.")
    Notice("준비 중", "가족 연결과 계정 설정은 다음 단계에서 만나요.")
    PrimaryButton("홈으로 돌아가기", { vm.tab(Screen.HOME) }, secondary = true)
}
