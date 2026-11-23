package com.airang.app.hosted

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.airang.app.domain.Screen
import com.airang.app.ui.*
import kotlinx.coroutines.CancellationException
import java.time.LocalDate

@Composable internal fun HostedHomeTabs(s: AccountUi, data: AccountData, vm: HostedAccountModel, tabs: @Composable (Screen) -> Unit) {
    val screen = if (s.form == "together") Screen.TOGETHER else Screen.HOME
    val family = data.selected
    val name = family?.children?.singleOrNull()?.name ?: family?.family?.name ?: "우리 가족"
    val enabled = !s.busy
    val desk = vm.desk
    val onPlay: (() -> Unit)? = if (enabled && family?.children?.isNotEmpty() == true) ({ vm.openPlay(false) }) else null
    val onStories: (() -> Unit)? = if (enabled && family != null) ({ vm.openStories(false) }) else null
    val onOutings: (() -> Unit)? = if (enabled && desk != null) ({ vm.openDesk { it.outings.conditions() } }) else null
    BackHandler(screen == Screen.TOGETHER) { vm.form(null) }
    Box(Modifier.fillMaxSize().background(AirangColors.Surface).windowInsetsPadding(WindowInsets.safeDrawing).imePadding(), contentAlignment = Alignment.TopCenter) {
        Column(Modifier.widthIn(max = 600.dp).fillMaxSize().background(AirangColors.Canvas).testTag("screen_${screen.specId}")) {
            if (screen == Screen.HOME) {
                HomeAppBar(null, family?.family?.name ?: "가족 연결", enabled,
                    onProfile = { vm.form("household") }, onBell = { vm.form("settings") }, bellLabel = "알림 설정")
            } else {
                Box(Modifier.fillMaxWidth().heightIn(min = 56.dp).background(AirangColors.TopBar).padding(horizontal = 20.dp), contentAlignment = Alignment.CenterStart) {
                    AText(screen.title, 18, true)
                }
            }
            RevealViewport(Modifier.weight(1f).fillMaxWidth().background(AirangColors.Background)) {
                key(screen, desk) {
                    Column(Modifier.fillMaxSize().screenEntrance(screen).verticalScroll(rememberScrollState())
                        .padding(horizontal = 24.dp).padding(top = 12.dp, bottom = 24.dp),
                        verticalArrangement = Arrangement.spacedBy(if (screen == Screen.HOME) 20.dp else 16.dp)) {
                        s.message?.let { Notice("안내", it) }
                        if (screen == Screen.TOGETHER || desk == null || desk.dashboard != null) {
                            s.error?.let { Notice("확인해주세요", it) }
                        }
                        if (screen == Screen.TOGETHER) {
                            TogetherContent(name, onPlay, onStories, onOutings) { FamilyPrerequisites(family, vm, enabled) }
                        } else {
                            if (desk == null) ScreenRefresh(s.busy, onRefresh = vm::reload)
                            HomeIntro(name)
                            FamilyPrerequisites(family, vm, enabled)
                            if (desk != null) FamilyDraftButtons(desk, enabled) { slot -> vm.openDesk { it.resumeEntry(slot) } }
                            HomePlayCard(onPlay)
                            HomeShortcuts(onPlay, onStories, onOutings, if (enabled && family != null) ({ vm.openPlay(true) }) else null)
                            if (desk != null) {
                                var attempt by remember(desk) { mutableIntStateOf(0) }
                                var dashboardError by remember(desk) { mutableStateOf(false) }
                                var dashboardLoading by remember(desk) { mutableStateOf(true) }
                                val refreshDashboard: () -> Unit = {
                                    if (enabled && !dashboardLoading) {
                                        dashboardLoading = true
                                        attempt++
                                    }
                                }
                                ScreenRefresh(dashboardLoading, enabled, refreshDashboard)
                                LaunchedEffect(desk, attempt) {
                                    dashboardError = false
                                    try { desk.dashboard = desk.get("${desk.familyPath}/dashboard") }
                                    catch (e: CancellationException) { throw e }
                                    catch (e: Exception) { dashboardError = true }
                                    finally { dashboardLoading = false }
                                }
                                val weekly = desk.dashboard?.getJSONObject("weekly")
                                HomeWeekCard(if (enabled && weekly != null) ({ vm.openDesk { it.weekly(LocalDate.now(korea)) } }) else null) {
                                    when {
                                        dashboardError -> ErrorNotice("이번 주 기록을 불러오지 못했어요.", refreshDashboard)
                                        weekly != null -> {
                                            val counts = weekly.getJSONObject("byKind")
                                            HomeWeekCounts(counts.getInt("play"), counts.getInt("story"), weekly.getInt("activityCount"))
                                        }
                                        else -> HomeWeekLoading()
                                    }
                                }
                                HomeStoryCard(onOpen = onStories)
                                MyRow("오늘의 활동과 최근 기록", "›", enabled = enabled) { vm.openDesk { } }
                                MyRow("가족 목소리", "›", enabled = enabled) { vm.openStories(true) }
                            }
                        }
                    }
                }
            }
            tabs(screen)
        }
    }
}

@Composable private fun FamilyPrerequisites(family: FamilyDetails?, vm: HostedAccountModel, enabled: Boolean) {
    if (family == null) {
        Notice("가족을 연결해주세요", "가족을 만들거나 초대로 참여하면 함께한 활동을 기록할 수 있어요.")
        PrimaryButton("새 가족 만들기", { vm.form("newFamily") }, enabled = enabled)
        PrimaryButton("초대로 가족 참여", { vm.form("join") }, enabled = enabled, secondary = true)
    } else if (family.children.isEmpty()) {
        Notice("아이 프로필이 필요해요", if (family.family.owner) "아이를 등록하면 맞춤 놀이를 추천받을 수 있어요." else "가족 관리자에게 아이 프로필 등록을 요청해주세요.")
        if (family.family.owner) PrimaryButton("아이 추가", { vm.form("child/") }, enabled = enabled, secondary = true)
    }
}
