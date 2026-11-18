package com.airang.app.ui

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.airang.app.*
import com.airang.app.domain.*

@Composable internal fun AccountScreen(screen: Screen, identity: IdentityViewModel, vm: AirangViewModel) {
    val state by identity.state.collectAsStateWithLifecycle()
    val account = state.data.account ?: return
    val member = state.data.member ?: return
    when (screen) {
        Screen.PROFILE -> ProfileEditor(account, member, state, identity, vm::back)
        Screen.WITHDRAW -> Withdrawal(state, vm::back)
        else -> SettingsScreen(account, member, state, identity, vm)
    }
}

@Composable private fun SettingsScreen(account: LocalAccount, member: FamilyMember, s: IdentityState, identity: IdentityViewModel, vm: AirangViewModel) {
    val context = LocalContext.current
    val prefs = vm.preferences
    var ai by remember { mutableStateOf(prefs.getBoolean("allowAI", true)) }
    var notice by remember { mutableStateOf(prefs.getBoolean("timerNotice", true)) }
    var districtOpen by rememberSaveable { mutableStateOf(false) }
    var permissionError by rememberSaveable { mutableStateOf(false) }
    ScreenFrame(Screen.SETTINGS, vm::back) {
        Intro("우리 가족에게 편하게", "원하는 방식으로 AIRANG을 이용해요.")
        WhiteCard(padding = 0.dp) {
            Row(Modifier.fillMaxWidth().toggleable(ai, role = Role.Switch) { ai = it; prefs.edit().putBoolean("allowAI", it).apply() }.padding(16.dp),
                verticalAlignment = Alignment.CenterVertically) {
                AText("AI 가족 음성 사용", modifier = Modifier.weight(1f)); Switch(ai, null)
            }
            MyRow("놀이 종료 알림", if (notice) "조용하게" else "끔") {
                notice = !notice
                prefs.edit().putBoolean("timerNotice", notice).apply()
            }
            Row(Modifier.fillMaxWidth().padding(16.dp)) { AText("화면 테마", modifier = Modifier.weight(1f)); AText("기본", 12) }
        }
        if (!ai) Notice("새 AI 음성 생성이 꺼져 있어요", "기본 음성과 직접 녹음을 이용할 수 있어요. 기존 목소리는 내 목소리에서 관리해요.")
        WhiteCard(padding = 0.dp) {
            if (vm.connection != null) MyRow("로컬 연결 상태", "확인하기 ›") { vm.openExtra(Screen.CONNECTION) }
            MyRow("선택한 동네", account.district.ifEmpty { "선택하기" }) { districtOpen = true }
            MyRow("권한 안내", "마이크·사진 ›") {
                permissionError = runCatching { context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))) }.isFailure
            }
        }
        if (permissionError) Notice("권한 설정", "기기의 설정에서 앱 → AIRANG → 권한을 선택해주세요.")
        WhiteCard(padding = 0.dp) {
            MyRow("이용약관", "›") { identity.dialog("terms") }
            MyRow("개인정보 처리 안내", "›") { identity.dialog("privacy") }
            MyRow("로그아웃", "›") { identity.dialog("logout") }
            MyRow("계정 탈퇴", "›") { vm.openExtra(Screen.WITHDRAW) }
        }
        AText("AIRANG · 버전 ${BuildConfig.VERSION_NAME} · 로컬 체험", 12, color = AirangColors.Muted)
        s.error?.let { Notice("다시 확인해주세요", it) }
    }
    if (districtOpen) DistrictPicker({ districtOpen = false }) {
        districtOpen = false
        identity.saveProfile(account.name, member.name, it) {}
    }
    IdentityDialogs(s, identity, vm.connection?.state?.collectAsStateWithLifecycle()?.value?.count ?: 0)
}

@Composable private fun DistrictPicker(cancel: () -> Unit, choose: (String) -> Unit) {
    AlertDialog(onDismissRequest = cancel, title = { AText("동네 선택", 20, true) }, text = {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            IdentityRules.districts.forEach { district -> MyRow(district.ifEmpty { "선택 안 함" }, "") { choose(district) } }
        }
    }, confirmButton = { TextButton(onClick = cancel) { AText("닫기") } })
}

@Composable private fun ProfileEditor(account: LocalAccount, member: FamilyMember, state: IdentityState, identity: IdentityViewModel, back: () -> Unit) {
    var name by rememberSaveable { mutableStateOf(account.name) }
    var addressAs by rememberSaveable { mutableStateOf(member.name) }
    var district by rememberSaveable { mutableStateOf(account.district) }
    var picking by rememberSaveable { mutableStateOf(false) }
    val dirty = name.trim() != account.name || addressAs.trim() != member.name || district != account.district
    val validName = IdentityRules.validProfileName(name)
    val validAddress = IdentityRules.validProfileName(addressAs)
    EditorFrame(Screen.PROFILE, dirty, state.busy, back, {
        PrimaryButton("프로필 저장", { identity.saveProfile(name, addressAs, district, back) },
            enabled = dirty && validName && validAddress && !state.busy, loading = state.busy)
    }) {
        Intro("가족에게 나는", "가족 안에서 불릴 이름을 알려주세요.")
        AirangField("닉네임", name, { name = it }, if (validName) "공개 후기에서 사용할 이름이에요." else "글자·숫자·공백으로 1~20자를 입력해주세요.", singleLine = true, enabled = !state.busy, error = !validName)
        AirangField("가족 안 호칭", addressAs, { addressAs = it }, if (validAddress) "가족 동화와 기록에 사용해요." else "글자·숫자·공백으로 1~20자를 입력해주세요.", singleLine = true, enabled = !state.busy, error = !validAddress)
        WhiteCard(padding = 0.dp) { MyRow("동네 · 선택", district.ifEmpty { "선택하기" }) { if (!state.busy) picking = true } }
        Notice("공개되는 정보는 따로 확인해요", "공개 후기에 사용할 닉네임과 동네는 공유 전 확인할 수 있어요.")
        state.error?.let { Notice("저장하지 못했어요", it) }
    }
    if (picking) DistrictPicker({ picking = false }) { district = it; picking = false }
}

@Composable private fun Withdrawal(s: IdentityState, back: () -> Unit) {
    var checked by rememberSaveable { mutableStateOf(false) }
    var preview by rememberSaveable { mutableStateOf(false) }
    val soleOwner = s.data.canManage && s.data.family?.members?.count { it.role == FamilyRole.OWNER } == 1
    ScreenFrame(Screen.WITHDRAW, back, {
        PrimaryButton("계속 함께할게요", back, secondary = true)
        PrimaryButton("계정 탈퇴 요청", { preview = true }, enabled = checked && !soleOwner)
    }) {
        Intro("떠나기 전에\n확인해주세요", "탈퇴하면 이 계정으로 다시 볼 수 없어요.")
        Notice("내 계정과 목소리", "실제 서비스에서는 재인증 후 삭제를 요청하고, 계정과 AI 목소리의 처리 상태를 각각 확인해요.")
        WhiteCard { AText("함께 남긴 가족 기록", 16, true); AText("공동 기록의 보존·익명화, 공개 후기와 보관 기간은 출시 전에 안내할 예정이에요.") }
        if (soleOwner) Notice("우리 가족의 유일한 관리자예요", "탈퇴 전에 관리자 권한을 이관하거나 가족 정리가 필요해요.")
        Row(Modifier.fillMaxWidth().toggleable(checked, role = Role.Checkbox) { checked = it }.padding(vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically) {
            Checkbox(checked, null); Spacer(Modifier.width(12.dp)); AText("계정 탈퇴와 데이터 처리 안내를 확인했어요.")
        }
        if (preview) Notice("재인증이 필요해요", "현재는 로컬 체험이에요. 실제 계정 재인증과 삭제 요청은 서비스 연결 후 진행할 수 있어요.")
    }
}
