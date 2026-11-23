package com.airang.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.airang.app.*
import com.airang.app.domain.*

@Composable fun AirangRoot(identity: IdentityViewModel, createStoryModel: ((FamilyPlayContext, AirangViewModel) -> StoryViewModel)? = null, createOutingModel: ((FamilyPlayContext, AirangViewModel) -> OutingViewModel)? = null, createPlayModel: (FamilyPlayContext) -> AirangViewModel) {
    if (!BuildConfig.MOCK_MODE) {
        IdentityStatus {
            Intro("서비스 연결을 준비하고 있어요", "실제 연동 모드")
            Notice("연동 설정이 필요해요", "현재 설치된 앱은 실제 연동 모드입니다. 로컬 화면을 확인하려면 AIRANG · 로컬 앱을 실행해 주세요.")
        }
        return
    }
    val s by identity.state.collectAsStateWithLifecycle()
    val family = s.data.family
    val context = if (s.data.account != null && family?.child != null && family.step == SetupStep.DONE)
        FamilyPlayContext(family.id, s.data.account!!.id, family.child, s.data.member!!.name, family.supplies) else null
    val holder = rememberSaveableStateHolder()
    if (context != null) {
        key(context.familyId, context.userId) {
            val store = remember { ViewModelStore() }
            val play = remember {
                ViewModelProvider(store, object : ViewModelProvider.Factory {
                    @Suppress("UNCHECKED_CAST")
                    override fun <T : ViewModel> create(modelClass: Class<T>): T = createPlayModel(context) as T
                })[AirangViewModel::class.java]
            }
            val story = remember {
                createStoryModel?.let { factory -> ViewModelProvider(store, object : ViewModelProvider.Factory {
                    @Suppress("UNCHECKED_CAST")
                    override fun <T : ViewModel> create(modelClass: Class<T>): T = factory(context, play) as T
                })[StoryViewModel::class.java] }
            }
            val outing = remember {
                createOutingModel?.let { factory -> ViewModelProvider(store, object : ViewModelProvider.Factory {
                    @Suppress("UNCHECKED_CAST")
                    override fun <T : ViewModel> create(modelClass: Class<T>): T = factory(context, play) as T
                })[OutingViewModel::class.java] }
            }
            val outingState = outing?.state?.collectAsStateWithLifecycle()?.value
            val storyState = story?.state?.collectAsStateWithLifecycle()?.value
            val voiceLabel: (String) -> String = { id ->
                val profile = storyState?.library?.voices?.get(id)
                when { profile?.status == VoiceJobState.DELETING -> "목소리 삭제 중"; profile?.selectable == true -> "Mock 목소리 준비됨"
                    profile?.status in setOf(VoiceJobState.QUEUED, VoiceJobState.PROCESSING) -> "목소리 준비 중"; else -> "목소리 등록 전" }
            }
            val lifecycle = LocalLifecycleOwner.current.lifecycle
            DisposableEffect(play, lifecycle) {
                val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_STOP) { play.checkpoint(); story?.background() } }
                lifecycle.addObserver(observer)
                onDispose { story?.background(); play.checkpoint(); lifecycle.removeObserver(observer); store.clear() }
            }
            LaunchedEffect(storyState?.screen) { if (story != null && storyState?.screen == null) play.loadRecords() }
            LaunchedEffect(outingState?.screen) { if (outing != null && outingState?.screen == null) play.loadRecords() }
            LaunchedEffect(context, family) { play.syncFamily(context); story?.syncFamily(context, family!!.members); outing?.syncFamily(context) }
            when {
                s.loading || s.loadError != null -> IdentityLoading(s, identity)
                outing != null && outingState?.screen != null -> OutingHost(outing, s.data.account, filterRecords = play::filter) { tab ->
                    identity.open(IdentityScreen.MAIN)
                    play.tab(tab)
                }
                story != null && storyState?.screen != null -> StoryHost(story,
                    navigateTab = { identity.open(IdentityScreen.MAIN); play.tab(it) },
                    viewRecord = { id -> story.show(null); identity.open(IdentityScreen.MAIN); play.loadRecords(); play.openRecord(id) })
                s.screen == IdentityScreen.MAIN -> holder.SaveableStateProvider("main_${context.familyId}_${context.userId}") {
                    AirangApp(play, onProfile = { identity.open(IdentityScreen.CHILD) }, myContent = { MyScreen(s, identity, story?.let { it::openVoice }, if (story == null) "준비 중" else voiceLabel(context.userId), play::openExtra, play.connection?.state?.collectAsStateWithLifecycle()?.value?.count ?: 0) }, onStories = story?.let { it::openShelf }, onOutings = outing?.let { it::open }, identity = identity, story = story, outing = outing)
                }
                else -> IdentityScreenContent(s, identity, story?.let { it::openVoice }, if (story == null) null else voiceLabel)
            }
        }
    } else if (s.loading || s.loadError != null) IdentityLoading(s, identity)
    else IdentityScreenContent(s, identity)
}

@Composable private fun IdentityLoading(s: IdentityState, vm: IdentityViewModel) {
    BackHandler { if (!s.loading) vm.retry() }
    IdentityStatus {
        Intro("우리 가족을 만나고 있어요", "기기에 저장된 정보를 확인해요.")
        if (s.loadError != null) ErrorNotice(s.loadError, vm::retry) else SkeletonRows()
    }
}

@Composable private fun IdentityStatus(content: @Composable ColumnScope.() -> Unit) {
    Box(Modifier.fillMaxSize().background(AirangColors.Surface).windowInsetsPadding(WindowInsets.safeDrawing), contentAlignment = Alignment.TopCenter) {
        Column(Modifier.widthIn(max = 600.dp).fillMaxSize().background(AirangColors.Background).verticalScroll(rememberScrollState()).padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp), content = content)
    }
}
