package com.airang.app.hosted

import android.content.Intent
import android.net.Uri
import android.provider.Settings as AndroidSettings
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.airang.app.BuildConfig
import com.airang.app.domain.Screen
import com.airang.app.ui.*

@Composable internal fun AccountFeedback(vm: HostedAccountModel) {
    val state by vm.state.collectAsState()
    if (state.googleError == null) state.error?.let { Notice("확인해주세요", it) }
    GoogleNotice(state)
    state.message?.let { Notice("안내", it) }
}

@Composable internal fun HostedMyPage(form: String, state: AccountUi, data: AccountData, vm: HostedAccountModel,
    tabs: @Composable () -> Unit) {
    val busy = state.busy
    val family = data.selected
    val me = data.me
    val back = { vm.form("my") }
    when (form) {
        "my" -> ScreenFrame(Screen.MY, { vm.form(null) }, tabs) {
            val household = { vm.form("household") }
            MyOverview(me.name, listOfNotNull(family?.family?.name ?: "가족 연결 전", me.addressAs.takeIf(String::isNotBlank)).joinToString(" · "),
                family?.let { "${it.members.size}명 ›" } ?: "가족 연결 ›", family?.children?.joinToString { it.name }.orEmpty().ifEmpty { "등록 ›" },
                family?.supplies?.let { "${it.count { supply -> supply.available }}개 ›" } ?: "가족 연결 ›",
                if (family == null) "가족 연결 ›" else "관리 ›", !busy, { vm.form("profile") }, household,
                { if (family?.children?.size == 1) vm.form("child/${family.children.single().id}") else household() }, household,
                { if (family != null) vm.openStories(true) else household() },
                { vm.form("favorites"); vm.my.openList() }, { vm.form("settings") })
            if (family != null) WhiteCard(padding = 0.dp) {
                MyRow("가족이 찜한 장소", "›", !busy) { vm.form("familyFavorites"); vm.desk?.sharedPlaces?.openList() }
            }
            LogoutButton(vm)
            AccountFeedback(vm)
        }
        "profile" -> Profile(me, vm, !busy)
        "settings" -> SettingsPage(back) {
            val context = LocalContext.current
            val device = remember(me.id) { DeviceVoiceSetting(context, me.id) }
            var ai by remember(device) { mutableStateOf(device.enabled) }
            WhiteCard {
                Toggle("AI 가족 음성 사용", ai, !busy) { value -> device.enabled = value; ai = value }
                AText("이 기기에서 새 가족 목소리 동화를 생성할 때 적용해요.", 12)
            }
            SettingsForm(me.settings, vm, !busy)
            // Right under the save button: at the end of the page a failed save was below the fold and looked like nothing happened.
            AccountFeedback(vm)
            var permissionError by remember { mutableStateOf(false) }
            WhiteCard(padding = 0.dp) {
                MyRow("선택한 동네", me.neighborhood.ifEmpty { "선택하기" }, !busy) { vm.form("profile") }
                MyRow("권한 안내", "마이크·사진 ›", !busy) {
                    permissionError = runCatching { context.startActivity(Intent(AndroidSettings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.fromParts("package", context.packageName, null))) }.isFailure
                }
                MyRow("약관 문서·동의 내역", "›", !busy) { vm.policies() }
            }
            if (permissionError) Notice("권한 설정", "기기 설정에서 AIRANG의 앱 권한을 확인해주세요.")
            WhiteCard(padding = 0.dp) { MyRow("계정 탈퇴", "›", !busy) { vm.form("withdraw") } }
            LogoutButton(vm)
            AText("AIRANG · 버전 ${BuildConfig.VERSION_NAME}", 12, color = AirangColors.Muted)
        }
        "withdraw" -> Withdraw(vm, busy)
        "favorites", "familyFavorites" -> {
            val personal = form == "favorites"
            val list = if (personal) vm.my else vm.desk?.sharedPlaces
            ScreenFrame(if (personal) Screen.FAVORITES.specId else "familyFavorites",
                if (personal) Screen.FAVORITES.title else "가족이 찜한 장소", back) {
                if (list != null) Favorites(list, busy, explore = { vm.form("together") }, open = if (family == null) null else { kind, id ->
                    when (kind) {
                        "play" -> vm.openPlay(false, favoriteId = id)
                        "story" -> vm.openStories(false, favoriteId = id)
                        "place" -> vm.openDesk { it.outings.detail(id, fromFavorite = true) }
                    }
                })
                AccountFeedback(vm)
            }
        }
    }
}
