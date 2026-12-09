package com.airang.app.hosted

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import com.airang.app.domain.IdentityRules
import com.airang.app.ui.*
import com.airang.app.data.ActivityType
import org.json.JSONObject
import androidx.activity.compose.LocalActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle

@Composable internal fun FavoriteButton(my: MyServices, id: String, busy: Boolean) {
    var attempt by remember(my, id) { mutableIntStateOf(0) }
    var checking by remember(my, id) { mutableStateOf(true) }
    var failed by remember(my, id) { mutableStateOf(false) }
    var unavailable by remember(my, id) { mutableStateOf(false) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(my, id, attempt, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            checking = true
            failed = false
            unavailable = false
            try {
                my.check(id)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                failed = true
                unavailable = e is ApiError && e.status == 404
            } finally {
                checking = false
            }
        }
    }
    val selected = my.saved[id]
    when {
        checking -> PrimaryButton("찜 상태 확인 중", {}, enabled = false, loading = true)
        unavailable || failed || selected == null -> PrimaryButton(
            if (unavailable) "찜할 수 없는 콘텐츠예요 · 다시 확인" else "찜 상태 다시 확인",
            { attempt++ }, enabled = !busy, secondary = true)
        else -> FavoriteToggle(selected, familyPlace = my.familyId != null, enabled = !busy) {
            my.toggle(id, !selected)
        }
    }
}
private val favoriteTypes = mapOf("play" to ActivityType.PLAY, "story" to ActivityType.STORY, "place" to ActivityType.OUTING)

@Composable internal fun SavedActivities(vm: HostedAccountModel, busy: Boolean, open: ((String, String) -> Unit)?) {
    val selected = vm.favoriteTab
    FavoriteTabs(selected) { if (!busy) vm.favoriteTab = it }
    key(selected, vm.desk) {
        if (selected == ActivityType.OUTING) {
            val shared = vm.desk?.sharedPlaces
            if (shared == null) Notice("가족을 연결해주세요", "가족을 만들거나 초대로 참여하면 장소를 함께 찜할 수 있어요.")
            else Favorites(shared, busy, explore = { vm.openDesk { it.outings.conditions() } }, open = open)
            Favorites(vm.my, busy, kind = "place", legacy = true, open = open)
        } else {
            Favorites(vm.my, busy, kind = favoriteTypes.entries.first { it.value == selected }.key, explore = { vm.form("together") }, open = open)
        }
    }
}

/** [reloadButton] is for places that cannot be pulled down, such as a dialog. */
@Composable internal fun Favorites(my: MyServices, busy: Boolean, kind: String? = null, legacy: Boolean = false,
    explore: (() -> Unit)? = null, reloadButton: Boolean = false, open: ((String, String) -> Unit)? = null) {
    val shared = my.familyId != null
    var expanded by remember { mutableStateOf(false) }
    var removed by remember { mutableStateOf<JSONObject?>(null) }
    var more by remember { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    var loading by remember { mutableStateOf(true) }
    var failed by remember { mutableStateOf(false) }
    fun load(append: Boolean) {
        more = append
        attempt++
    }
    LaunchedEffect(my, kind, attempt) {
        loading = true
        failed = false
        try { my.list(more, kind) }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (e: Exception) { failed = true }
        finally { loading = false }
    }
    val items = my.items.takeIf { my.listKind == kind }
    if (legacy) {
        // The section stays while an "undo" for the place just removed is on offer.
        if (items.isNullOrEmpty() && !failed && removed == null) return
        LinkButton(if (expanded) "이전에 나만 찜한 장소 접기" else "이전에 나만 찜한 장소 보기",
            { expanded = !expanded }, enabled = !busy)
        if (!expanded) return
        if (open != null) AText("이전에 저장한 장소예요. 장소 상세에서 가족 찜을 선택할 수 있고, 여기서 지울 수도 있어요.", 13)
    } else {
        if (shared) Intro("가족이 찜한 장소", "가족 누구나 장소를 담거나 뺄 수 있어요.")
        ScreenRefresh(loading, enabled = !busy) { load(false) }
    }
    removed?.let { row ->
        if (my.saved[row.getString("id")] == false) WhiteCard {
            MyRow("찜을 해제했어요", "되돌리기", !busy) { my.restore(row) }
        }
    }
    if (loading && items == null) SkeletonRows()
    if (failed) ErrorNotice("찜 목록을 불러오지 못했어요.") { load(more) }
    if (!loading && !failed && items?.isEmpty() == true && !legacy) {
        FavoriteEmpty(shared, explore, enabled = !busy)
    }
    items.orEmpty().forEach { row ->
        val id = row.getString("id")
        val itemKind = row.getString("kind")
        val type = favoriteTypes[itemKind] ?: return@forEach
        FavoriteCard(type, row.getString("title"), row.optString("description"),
            open?.let { navigate -> { navigate(itemKind, id) } }, !busy,
            remove = { removed = row; my.toggle(id, false) })
    }
    if (items != null && my.cursor != null) PrimaryButton("찜 더 보기", { load(true) }, enabled = !busy && !loading, arrow = false)
    if (reloadButton && !failed) LinkButton("목록 다시 불러오기", { load(false) }, Modifier.fillMaxWidth(), enabled = !busy && !loading)
}

@Composable internal fun Withdraw(vm: HostedAccountModel, busy: Boolean) {
    val activity = checkNotNull(LocalActivity.current)
    val state by vm.state.collectAsState()
    var password by remember { mutableStateOf("") }
    var consent by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
    var confirm by remember { mutableStateOf(false) }
    val needsPassword = state.data?.me?.passwordEnabled != false
    WithdrawPage({ vm.form("settings") }, busy,
        "재인증 후 내 계정과 목소리 삭제를 요청해요. 접수 후 처리 상태를 확인할 수 있어요.",
        "내가 남긴 기록·사진·녹음과 내 목소리는 함께 삭제돼요. 다른 구성원이 남긴 가족 기록은 그대로 남고, 나 혼자인 가족은 가족 정보도 삭제돼요.",
        submit = {
            PrimaryButton("계정 탈퇴 요청", { confirm = true }, enabled = !busy && consent && (!needsPassword || IdentityRules.validPassword(password)), arrow = false)
            if (confirm) ConfirmDialog("계정 탈퇴를 요청할까요?", "복구할 수 없는 작업이에요.", "계정 탈퇴 요청", {
                confirm = false
                if (needsPassword) vm.withdraw(password) else vm.google(activity, "delete")
                password = ""
            }, { confirm = false })
        }) {
        if (needsPassword) IdentityPassword("현재 비밀번호", password, { password = it }, !busy, "withdraw_password")
        ConsentRow("계정 탈퇴와 데이터 처리 안내를 확인했어요.", consent, !busy) { consent = it }
        AccountFeedback(vm)
    }
}

@Composable internal fun DeletionStatus(vm: HostedAccountModel, s: AccountUi) {
    val done = s.deletion == "completed"
    Intro(if (done) "계정 삭제 완료" else "계정 삭제 요청 접수", if (done) "서버에서 데이터 정리를 완료했어요." else "서버에서 정리 상태를 확인할 수 있어요.")
    if (s.deletion == "failed") Notice("정리가 지연되고 있어요", "서버에서 재처리한 뒤 상태를 다시 확인해주세요.")
    ScreenRefresh(s.busy, onRefresh = vm::deletionStatus)
    // Pulling down is not something a person finds on their own, and the notice above asks to check again.
    if (!done) PrimaryButton("상태 다시 확인", vm::deletionStatus, enabled = !s.busy, secondary = true, arrow = false)
    if (done) PrimaryButton("로그인으로", vm::finishDeletion, enabled = !s.busy)
    else ConfirmWrite("로그인으로 돌아가기", "이 기기의 접수증을 지우면 삭제 상태를 다시 조회할 수 없어요. 계속할까요?", s.busy, vm::finishDeletion)
}
