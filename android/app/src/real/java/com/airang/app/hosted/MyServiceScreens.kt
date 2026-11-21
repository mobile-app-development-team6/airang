package com.airang.app.hosted

import androidx.compose.runtime.*
import com.airang.app.domain.IdentityRules
import com.airang.app.ui.*
import com.airang.app.data.ActivityType
import org.json.JSONObject
import androidx.activity.compose.LocalActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle

@Composable internal fun FavoriteButton(my: MyServices, id: String, busy: Boolean, label: String = "찜") {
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
    val action = when {
        checking -> "$label 상태 확인 중"
        unavailable -> "이 콘텐츠의 ${label}을 확인할 수 없어요 · 다시 조회"
        failed || selected == null -> "$label 상태 다시 확인"
        selected -> "$label 해제"
        else -> "$label 추가"
    }
    PrimaryButton(action, {
        if (failed || selected == null) attempt++ else my.toggle(id, !selected)
    }, enabled = !busy && !checking, secondary = true)
}
private val favoriteTypes = mapOf("play" to ActivityType.PLAY, "story" to ActivityType.STORY, "place" to ActivityType.OUTING)

@Composable internal fun Favorites(my: MyServices, busy: Boolean, explore: (() -> Unit)? = null, open: ((String, String) -> Unit)? = null) {
    val personal = my.familyId == null
    var removed by remember(my) { mutableStateOf<JSONObject?>(null) }
    var kind by remember(my) { mutableStateOf(my.listKind) }
    var more by remember(my) { mutableStateOf(false) }
    var attempt by remember(my) { mutableIntStateOf(0) }
    var loading by remember(my) { mutableStateOf(true) }
    var failed by remember(my) { mutableStateOf(false) }
    fun load(filter: String?, append: Boolean) {
        kind = filter
        more = append
        attempt++
    }
    LaunchedEffect(my, attempt) {
        loading = true
        failed = false
        try { my.list(more, kind) }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (e: Exception) {
            failed = true
        } finally { loading = false }
    }
    if (personal) FavoritesIntro(favoriteTypes[my.listKind]?.label ?: "전체") { label ->
        if (!busy) load(favoriteTypes.entries.find { it.value.label == label }?.key, false)
    } else Intro("가족이 찜한 장소", "우리 가족이 함께 저장한 장소예요.")
    removed?.let { row ->
        if (my.saved[row.getString("id")] == false) WhiteCard {
            MyRow("찜을 해제했어요", "되돌리기", !busy) { my.restore(row) }
        }
    }
    if (loading && my.items == null) SkeletonRows()
    if (failed) ErrorNotice("찜 목록을 불러오지 못했어요.") { load(kind, more) }
    if (my.items?.isEmpty() == true) {
        Notice("아직 찜한 활동이 없어요", "함께하고 싶은 활동을 발견하면 찜해보세요.")
        explore?.let { PrimaryButton("함께하기 둘러보기", it, enabled = !busy) }
    }
    my.items.orEmpty().forEach { row ->
        val id = row.getString("id")
        val kind = row.getString("kind")
        val type = favoriteTypes[kind] ?: return@forEach
        FavoriteCard(type, row.getString("title"), row.optString("description"),
            open?.let { navigate -> { navigate(kind, id) } }, !busy) { removed = row; my.toggle(id, false) }
    }
    if (my.cursor != null) PrimaryButton("찜 더 보기", { load(my.listKind, true) }, enabled = !busy && !loading, arrow = false)
    PrimaryButton("찜 새로고침", { load(my.listKind, false) }, enabled = !busy && !loading, secondary = true)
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
    PrimaryButton("삭제 상태 확인", vm::deletionStatus, enabled = !s.busy, secondary = true)
    if (done) PrimaryButton("로그인으로", vm::finishDeletion, enabled = !s.busy)
    else ConfirmWrite("로그인으로 돌아가기", "이 기기의 접수증을 지우면 삭제 상태를 다시 조회할 수 없어요. 계속할까요?", s.busy, vm::finishDeletion)
}
