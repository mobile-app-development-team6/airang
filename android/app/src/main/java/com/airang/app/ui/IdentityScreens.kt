@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)

package com.airang.app.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import com.airang.app.*
import com.airang.app.data.IdentityOperation
import com.airang.app.domain.*
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

@Composable fun IdentityScreenContent(s: IdentityState, vm: IdentityViewModel, onVoice: (() -> Unit)? = null, voiceLabel: ((String) -> String)? = null) {
    val holder = rememberSaveableStateHolder()
    val keyboard = LocalSoftwareKeyboardController.current
    val context = LocalContext.current
    BackHandler(s.screen != IdentityScreen.START || s.dialog != null) { vm.back() }
    Box(Modifier.fillMaxSize().background(Color.White).windowInsetsPadding(WindowInsets.safeDrawing).imePadding(), contentAlignment = Alignment.TopCenter) {
        Column(Modifier.widthIn(max = 600.dp).fillMaxSize().background(AirangColors.Canvas).testTag("screen_${s.screen.specId}")) {
            Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = if (s.screen == IdentityScreen.START) 20.dp else 8.dp), verticalAlignment = Alignment.CenterVertically) {
                if (s.screen != IdentityScreen.START) IconButton(onClick = { vm.back() }, enabled = !s.busy, modifier = Modifier.testTag("identity_back")) {
                    SvgAsset("pl01_icon_back", 24.dp, description = "뒤로")
                }
                AText(s.screen.title, 18, true, modifier = Modifier.weight(1f).combinedClickable(onClick = {}, onLongClick = { vm.dialog("debug") }))
                AText("로컬", 10, color = AirangColors.Muted, modifier = Modifier.padding(end = 12.dp))
            }
            RevealViewport(Modifier.weight(1f).fillMaxWidth().background(AirangColors.Background)) {
                holder.SaveableStateProvider(s.screen.name) {
                    Column(Modifier.fillMaxSize().screenEntrance(s.screen).verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).padding(top = 12.dp, bottom = 24.dp),
                        verticalArrangement = Arrangement.spacedBy(if (s.screen == IdentityScreen.FAMILY) 12.dp else 16.dp)) {
                        when(s.screen) {
                            IdentityScreen.START -> {
                                Feature("아이와 나, 더 가까워지는 하루", "함께 놀고, 목소리를 나누고,\n작은 순간을 가족의 기억으로 담아요.", "smile", 128.dp, assetFile = "auth_smile_128")
                                ContentRow("짧아도 충분한 함께 놀이", "지금 우리에게 맞는 활동을 찾아요.", "2–6세 아이와 보호자를 위한 AIRANG", "play")
                                PrimaryButton("Google로 계속하기", { vm.dialog("google") }, enabled = s.ready, secondary = true)
                                TextButton(onClick = { vm.go(IdentityScreen.LOGIN) }, enabled = s.ready) { AText("이미 계정이 있나요?  이메일 로그인", 12, color = AirangColors.Primary) }
                                Notice("로컬 체험 모드", "실제 계정 인증이나 메일 발송 없이 화면을 체험해요. 입력한 비밀번호는 저장하지 않아요.")
                            }
                            IdentityScreen.LOGIN -> {
                                Intro("다시 만나 반가워요", "우리 가족의 하루를 이어가요.")
                                IdentityEmail("이메일", s.draft.loginEmail, { vm.edit { d -> d.copy(loginEmail = it.take(254)) } }, "가입한 이메일을 입력해주세요.", s, "login_email")
                                IdentityPassword("비밀번호", s.password, { vm.password(it) }, s, "login_password")
                                PrimaryButton("비밀번호를 잊으셨나요?", { vm.edit { it.copy(resetEmail = it.loginEmail) }; vm.go(IdentityScreen.RESET) }, enabled = s.ready, secondary = true)
                                PrimaryButton("아직 계정이 없어요 · 회원가입", { vm.go(IdentityScreen.SIGNUP) }, enabled = s.ready, secondary = true)
                            }
                            IdentityScreen.SIGNUP -> {
                                Intro("우리 가족의 첫걸음", "보호자 계정으로 시작해주세요.")
                                IdentityEmail("이메일", s.draft.signupEmail, { vm.edit { d -> d.copy(signupEmail = it.take(254)) } }, "로그인과 계정 안내에 사용해요.", s, "signup_email")
                                IdentityPassword("비밀번호", s.password, { vm.password(it) }, s, "signup_password")
                                IdentityPassword("비밀번호 확인", s.confirmation, { vm.password(it, true) }, s, "signup_confirmation", confirmation = true)
                                Column {
                                    Consent("성인 보호자입니다. (필수)", s.draft.adult, s.ready, "consent_adult", { vm.edit { it.copy(adult = !it.adult) } })
                                    Consent("이용약관에 동의합니다. (필수)", s.draft.terms, s.ready, "consent_terms", { vm.edit { it.copy(terms = !it.terms) } }, { vm.dialog("terms") })
                                    Consent("개인정보 처리 안내를 확인했습니다. (필수)", s.draft.privacy, s.ready, "consent_privacy", { vm.edit { it.copy(privacy = !it.privacy) } }, { vm.dialog("privacy") })
                                }
                            }
                            IdentityScreen.RESET -> {
                                Feature("다시 만날 준비를 해요", "가입한 이메일로\n비밀번호 재설정 안내를 보내드려요.", "record", 96.dp, assetFile = "auth_record_96")
                                IdentityEmail("가입한 이메일", s.draft.resetEmail, { vm.edit { d -> d.copy(resetEmail = it.take(254)) } }, "이메일 주소를 확인해주세요.", s, "reset_email")
                                if (s.resetSent) Notice("메일 발송 흐름을 확인했어요", "로컬 체험에서는 실제 메일을 보내지 않아요.\n계정 등록 여부와 관계없이 같은 안내를 표시해요.")
                                if (s.remainingResetSeconds > 0) AText("${s.remainingResetSeconds}초 뒤 다시 요청할 수 있어요.", 12, color = AirangColors.Secondary)
                                PrimaryButton("로그인으로 돌아가기", { vm.go(IdentityScreen.LOGIN) }, enabled = s.ready, secondary = true)
                            }
                            IdentityScreen.CONNECT -> {
                                Intro("같이 돌보는 가족을\n연결해요", "새로 시작하거나, 초대받은 가족에 참여해요.")
                                Feature("우리 가족의 공간", "아이의 하루와 함께한 기억을 나눠요.", "smile", 72.dp, assetFile = "auth_smile_72")
                                PrimaryButton("새 가족 만들기", vm::createFamily, enabled = s.ready)
                                AirangField("초대받은 코드", s.draft.inviteCode, { value -> vm.edit { it.copy(inviteCode = value.take(32)) } },
                                    if (s.errorField == "code") s.error.orEmpty() else "가족이 보내준 코드를 입력해주세요.", enabled = s.ready, error = s.errorField == "code", tag = "invite_code", singleLine = true, placeholder = "AIR 240")
                                s.preview?.let { preview -> Notice("참여할 가족 · ${preview.familyName}", "초대 역할 · ${preview.invite.role.label}\n가족과 역할을 확인한 뒤 참여해주세요.") }
                                if (s.preview?.invite?.let { it.expiresAt <= s.now } == true) {
                                    Notice("초대가 만료됐어요", "가족에게 새 코드를 요청한 뒤 다시 확인해주세요.")
                                    PrimaryButton("코드 다시 확인", vm::previewInvite, enabled = s.ready, secondary = true)
                                }
                            }
                            IdentityScreen.CHILD -> {
                                Intro("아이를 알려주세요", "연령에 맞는 놀이와 이야기를 찾아드려요.", if (s.draft.editing) null else "우리 가족 설정  1 / 3")
                                Feature(if (s.draft.childName.isBlank()) "아이의 하루를 함께해요" else "${s.draft.childName.trim()}의 하루를 함께해요", "사진은 나중에 추가해도 괜찮아요.", "smile", 64.dp, assetFile = "auth_smile_64")
                                AirangField("아이 이름 / 별명", s.draft.childName, { value -> vm.edit { it.copy(childName = value.take(40)) } }, "가족 안에서 보여요.", enabled = s.ready && s.data.canManage, tag = "child_name", singleLine = true, placeholder = "아이 이름 또는 별명")
                                val month = IdentityRules.birth(s.draft.birthMonth)
                                val childError = if (s.draft.birthMonth.isNotBlank()) IdentityRules.childError(s.draft.childName, s.draft.birthMonth) else null
                                AirangField("태어난 연월", s.draft.birthMonth, { value ->
                                    val digits = value.filter(Char::isDigit).take(6)
                                    vm.edit { it.copy(birthMonth = if (digits.length > 4) digits.take(4) + "-" + digits.drop(4) else digits) }
                                }, childError ?: if (month != null) "만 ${ChildProfile(s.draft.childName, month.toString()).age()}세 · 나이에 맞는 활동 추천에 사용해요." else "YYYY-MM 형식으로 입력해주세요.",
                                    enabled = s.ready && s.data.canManage, error = childError != null, tag = "child_birth", singleLine = true, keyboardType = KeyboardType.Number, placeholder = "2022-06")
                                if (!s.data.canManage) Notice("아이 정보 보기", "아이 정보는 가족 관리자가 수정할 수 있어요.")
                            }
                            IdentityScreen.SUPPLIES -> {
                                Intro("집에 있는 것으로\n가볍게 시작해요", "가능한 놀이를 고르는 데 참고할게요.", if (s.draft.editing) null else "우리 가족 설정  2 / 3")
                                IdentityRules.supplyGroups.forEach { (group, options) ->
                                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                        AText(group, 14, true)
                                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            options.forEach { option ->
                                                val checked = option in s.draft.supplies
                                                Box(Modifier.weight(1f).heightIn(min = 48.dp).clip(RoundedCornerShape(12.dp)).background(if (checked) AirangColors.Soft else Color.White)
                                                    .toggleable(checked, enabled = s.ready && s.data.canManage, role = Role.Checkbox) {
                                                        vm.edit { d -> d.copy(supplies = if (checked) d.supplies - option else d.supplies + option) }
                                                    }.testTag("supply_$option").padding(12.dp), contentAlignment = Alignment.Center) {
                                                    AText((if (checked) "✓ " else "") + option, 12, checked, if (checked) AirangColors.Primary else AirangColors.Secondary)
                                                }
                                            }
                                        }
                                    }
                                }
                                Notice("여러 개를 선택할 수 있어요", "준비물이 없어도 가능한 놀이가 있어요.\n마이에서 언제든 바꿀 수 있어요.")
                                if (!s.draft.editing) PrimaryButton("지금은 건너뛰기", { vm.saveSupplies(true) }, enabled = s.ready, secondary = true)
                                if (!s.data.canManage) Notice("준비물 보기", "준비물은 가족 관리자가 수정할 수 있어요.")
                            }
                            IdentityScreen.WELCOME -> {
                                Intro("함께하는 사람이\n더 많아질수록", "같이 돌보는 가족을 초대해보세요.", "우리 가족 설정  3 / 3")
                                Feature("떨어져 있어도, 목소리는 가까이", "초대받은 가족도 자신의 목소리로\n아이에게 이야기를 들려줄 수 있어요.", "book", 88.dp, assetFile = "auth_book_88")
                                PrimaryButton("가족 초대하기", vm::openInvite, enabled = s.ready)
                                Notice("초대는 나중에도 할 수 있어요", "마이 → 우리 가족에서 언제든 초대해요.\n목소리는 각자의 계정에서 등록해요.")
                            }
                            IdentityScreen.FAMILY -> FamilyContent(s, vm, onVoice, voiceLabel)
                            IdentityScreen.INVITE -> {
                                Intro("가족을 초대해요", "함께 돌볼 분에게 코드를 전해주세요.")
                                Choices(listOf("부모", "조부모"), s.draft.inviteRole.label, if (s.ready) ({ role -> vm.edit { it.copy(inviteRole = if (role == "부모") FamilyRole.PARENT else FamilyRole.GRANDPARENT) } }) else null, "초대할 가족의 역할")
                                val invite = s.invite
                                val expiry = invite?.let { Instant.ofEpochMilli(it.expiresAt).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("M월 d일 HH:mm")) }
                                Feature(invite?.code ?: "초대 코드를 만들어요", if (invite == null) "역할을 선택하고 코드를 발급해주세요." else "${s.data.family?.name} 가족 · ${invite.role.label}\n$expiry 까지 · ${if (invite.expiresAt > s.now) "발급 후 24시간" else "만료됨"}", "record", 64.dp, assetFile = "auth_record_64")
                                PrimaryButton("초대 코드 복사", {
                                    if (vm.state.value.inviteUsable && vm.state.value.invite!!.expiresAt > System.currentTimeMillis()) {
                                        (context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("AIRANG 로컬 초대 코드", invite!!.code))
                                        vm.message("초대 코드를 복사했어요.")
                                    } else vm.message("새 코드를 발급해주세요.")
                                }, enabled = s.ready && s.inviteUsable, secondary = true)
                                Notice("우리 가족만 알고 있어요", "초대받은 분은 로그인 후\n가족과 역할을 확인하고 참여해요.")
                                if (invite != null && invite.role != s.draft.inviteRole) AText("역할을 바꾸려면 새 코드를 발급해주세요.", 12, color = AirangColors.Primary)
                                PrimaryButton(if (invite == null) "초대 코드 발급" else "새 코드 발급", vm::issueInvite, enabled = s.ready, loading = s.busy, secondary = true)
                                AText("로컬 체험 코드는 이 기기에서만 사용할 수 있어요.", 11, color = AirangColors.Muted)
                            }
                            IdentityScreen.MAIN -> Unit
                        }
                        if (s.error != null && s.errorField == null) Notice("다시 확인해주세요", s.error, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                    }
                }
            }
            s.message?.let { AText(it, 12, color = AirangColors.Primary, modifier = Modifier.fillMaxWidth().padding(16.dp).semantics { liveRegion = LiveRegionMode.Polite }) }
            val label = when(s.screen) {
                IdentityScreen.START -> "이메일로 시작하기"
                IdentityScreen.LOGIN -> "로그인"
                IdentityScreen.SIGNUP -> "가입하고 가족 연결"
                IdentityScreen.RESET -> "재설정 메일 보내기"
                IdentityScreen.CONNECT -> if (s.preview == null) "초대 코드 확인" else "이 가족에 참여하기"
                IdentityScreen.CHILD -> if (!s.data.canManage) "돌아가기" else if (s.draft.editing) "아이 정보 저장" else "저장하고 다음"
                IdentityScreen.SUPPLIES -> if (s.data.canManage) "준비물 저장" else "돌아가기"
                IdentityScreen.WELCOME -> "AIRANG 시작하기"
                IdentityScreen.FAMILY -> if (s.data.canManage) "함께할 가족 초대" else null
                IdentityScreen.INVITE -> "초대 코드 공유"
                IdentityScreen.MAIN -> null
            }
            label?.let {
                Box(Modifier.fillMaxWidth().background(Color.White).padding(horizontal = 24.dp, vertical = 16.dp)) {
                    PrimaryButton(it, {
                        keyboard?.hide()
                        when(s.screen) {
                            IdentityScreen.START -> vm.go(IdentityScreen.LOGIN)
                            IdentityScreen.LOGIN -> vm.login()
                            IdentityScreen.SIGNUP -> vm.register()
                            IdentityScreen.RESET -> vm.reset()
                            IdentityScreen.CONNECT -> if (s.preview == null) vm.previewInvite() else vm.acceptInvite()
                            IdentityScreen.CHILD -> if (s.data.canManage) vm.saveChild() else vm.back()
                            IdentityScreen.SUPPLIES -> if (s.data.canManage) vm.saveSupplies() else vm.back()
                            IdentityScreen.WELCOME -> vm.finishSetup()
                            IdentityScreen.FAMILY -> vm.openInvite()
                            IdentityScreen.INVITE -> shareInvite(context, s, vm)
                            IdentityScreen.MAIN -> Unit
                        }
                    }, enabled = s.canSubmit || s.ready && !s.data.canManage && s.screen in setOf(IdentityScreen.CHILD, IdentityScreen.SUPPLIES), loading = s.busy, tag = "identity_primary")
                }
            }
        }
    }
    IdentityDialogs(s, vm)
}

@Composable private fun IdentityEmail(label: String, value: String, onChange: (String) -> Unit, helper: String, s: IdentityState, tag: String) {
    val invalid = value.isNotEmpty() && !IdentityRules.validEmail(value)
    AirangField(label, value, onChange, if (s.errorField == "email") s.error.orEmpty() else if (invalid) "이메일 형식을 확인해주세요." else helper,
        enabled = s.ready, error = invalid || s.errorField == "email", tag = tag, singleLine = true, keyboardType = KeyboardType.Email, placeholder = "caregiver@example.com")
}

@Composable private fun IdentityPassword(label: String, value: String, onChange: (String) -> Unit, s: IdentityState, tag: String, confirmation: Boolean = false) {
    var shown by remember { mutableStateOf(false) }
    val mismatch = confirmation && value.isNotEmpty() && value != s.password
    val invalid = !confirmation && value.isNotEmpty() && !IdentityRules.validPassword(value)
    val external = s.errorField == if (confirmation) "confirmation" else "password"
    AirangField(label, value, onChange, when { external -> s.error.orEmpty(); mismatch -> "비밀번호가 일치하지 않아요."; else -> if (confirmation) "비밀번호를 한 번 더 입력해주세요." else "12~128자로 입력해주세요." },
        enabled = s.ready, error = mismatch || invalid || external, tag = tag, singleLine = true, keyboardType = KeyboardType.Password,
        placeholder = if (confirmation) "한 번 더 입력해주세요" else "비밀번호 입력", transformation = if (shown) VisualTransformation.None else PasswordVisualTransformation(),
        trailing = { TextButton(onClick = { shown = !shown }, enabled = s.ready, modifier = Modifier.semantics { contentDescription = if (shown) "$label 숨기기" else "$label 표시" }) { AText(if (shown) "숨김" else "표시", 11, color = AirangColors.Primary) } })
}

@Composable private fun Consent(label: String, checked: Boolean, enabled: Boolean, tag: String, toggle: () -> Unit, document: (() -> Unit)? = null) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).heightIn(min = 48.dp).toggleable(checked, enabled, Role.Checkbox) { toggle() }.testTag(tag), verticalAlignment = Alignment.CenterVertically) {
            Checkbox(checked, onCheckedChange = null, enabled = enabled, modifier = Modifier.padding(end = 8.dp))
            AText(label, 12, color = AirangColors.Secondary, modifier = Modifier.weight(1f))
        }
        document?.let { IconButton(onClick = it, enabled = enabled, modifier = Modifier.semantics { contentDescription = "$label 문서 보기" }) { AText("›", 20) } }
    }
}

@Composable private fun FamilyContent(s: IdentityState, vm: IdentityViewModel, onVoice: (() -> Unit)? = null, voiceLabel: ((String) -> String)? = null) {
    val f = s.data.family ?: return
    Intro("함께 돌보는 사람들", "서로 다른 하루를, 하나의 가족으로.", f.name)
    f.child?.let { child ->
        val month = IdentityRules.birth(child.birthMonth)!!
        ContentRow("${child.name} · ${child.age()}세", "${month.year}년 ${month.monthValue}월생", if (s.data.canManage) "아이 정보 관리" else "아이 정보 보기", "smile",
            { vm.open(IdentityScreen.CHILD, IdentityScreen.FAMILY) }, "auth_smile_40")
    }
    f.members.forEach { member ->
        val file = when(member.role) { FamilyRole.OWNER -> "auth_user_40"; FamilyRole.PARENT -> "auth_book_40"; FamilyRole.GRANDPARENT -> "auth_record_40" }
        ContentRow(member.name + if (member.userId == s.data.activeUserId) " · 나" else "", member.role.label, voiceLabel?.invoke(member.userId) ?: member.voice.label, "book", onClick = if (member.userId == s.data.activeUserId) onVoice else null, illustrationFile = file)
    }
    Notice("목소리는 각자 등록해요", "가족도 다른 사람의 목소리를 대신\n등록하거나 삭제할 수 없어요.")
}

@Composable fun MyScreen(s: IdentityState, vm: IdentityViewModel, onVoice: (() -> Unit)? = null, voiceLabel: String = "준비 중", openExtra: (Screen) -> Unit = {}, pending: Int = 0) {
    val f = s.data.family ?: return
    Feature(s.data.account?.name.orEmpty(), "${f.name} 가족 · ${s.data.member?.name}", "user", 64.dp, assetFile = "auth_user_64")
    WhiteCard(padding = 0.dp) {
        MyRow("내 프로필", "›") { openExtra(Screen.PROFILE) }
        MyRow("우리 가족", "${f.members.size}명 ›") { vm.open(IdentityScreen.FAMILY) }
        MyRow("아이 프로필", "${f.child?.name.orEmpty()} ›") { vm.open(IdentityScreen.CHILD) }
        MyRow("우리 집 준비물", "${f.supplies.size}개 ›") { vm.open(IdentityScreen.SUPPLIES) }
    }
    WhiteCard(padding = 0.dp) {
        MyRow("내 목소리", voiceLabel) { onVoice?.invoke() ?: vm.message("목소리 등록을 준비하고 있어요.") }
        MyRow("찜한 놀이와 장소", "›") { openExtra(Screen.FAVORITES) }
        MyRow("앱 설정", "›") { openExtra(Screen.SETTINGS) }
    }
    Notice("오늘도 함께해줘서 고마워요", "아이와 나, 더 가까워지는 하루.\nAIRANG이 우리 가족 곁에 있을게요.")
    PrimaryButton("로컬 계정 전환", { vm.dialog("logout") }, enabled = s.ready, secondary = true)
    s.error?.let { Notice("다시 확인해주세요", it) }
    s.message?.let { AText(it, 12, color = AirangColors.Primary, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
    IdentityDialogs(s, vm, pending)
}

@Composable internal fun MyRow(title: String, value: String, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(role = Role.Button, onClick = onClick).padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
        AText(title, 14, modifier = Modifier.weight(1f)); Spacer(Modifier.width(8.dp)); AText(value, 12, color = AirangColors.Muted, modifier = Modifier.widthIn(max = 140.dp))
    }
}

private fun shareInvite(context: Context, s: IdentityState, vm: IdentityViewModel) {
    val invite = s.invite ?: return
    if (!s.inviteUsable || invite.expiresAt <= System.currentTimeMillis()) { vm.message("새 코드를 발급해주세요."); return }
    runCatching {
        context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, "AIRANG 로컬 체험 · ${s.data.family?.name}\n초대 코드: ${invite.code}\n역할: ${invite.role.label}\n이 코드는 같은 기기의 로컬 체험에서만 사용할 수 있어요.")
        }, "가족 초대 코드 공유"))
    }.onFailure { vm.message("공유할 앱을 열지 못했어요. 코드 복사를 이용해주세요.") }
}

@Composable fun IdentityDialogs(s: IdentityState, vm: IdentityViewModel, pending: Int = 0) {
    val kind = s.dialog ?: return
    val title = when(kind) { "terms" -> "이용약관"; "privacy" -> "개인정보 처리 안내"; "google" -> "Google 로그인 · 로컬 체험"; "age" -> "대상 연령을 확인해주세요"; "discard" -> "변경한 내용을 나갈까요?"; "logout" -> "로컬 계정을 전환할까요?"; else -> "로컬 상태 확인" }
    AlertDialog(onDismissRequest = { vm.dialog(null) }, title = { AText(title, 20, true) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                AText(when(kind) {
                    "terms", "privacy" -> "정식 문서 내용과 링크는 준비 중이에요. 이 화면의 동의는 로컬 체험용이며 실제 가입이나 정보 전송은 이루어지지 않아요."
                    "google" -> "Google 계정을 열지 않고 개발용 계정으로 진행해요. 취소하면 시작 화면에 머물러요."
                    "age" -> "AIRANG은 2–6세 아이를 기준으로 만들었어요. 입력한 연월이 맞으면 계속할 수 있어요."
                    "discard" -> "저장하지 않은 변경사항을 버리고 이전 화면으로 돌아가요."
                    "logout" -> if (pending > 0) "로컬 연결 체험에서 ${pending}건이 대기 중이에요. 로그아웃해도 이 가족의 대기 항목은 기기에 보관돼요." else "로컬 체험 기록은 기기에 보관돼요. 서버로 동기화할 대기 기록은 없어요. 로그아웃하면 시작 화면으로 돌아가요."
                    else -> "체험 계정: caregiver@example.com\n비밀번호: 임의의 12~128자 (검증·저장 안 함)\n초대: AIR240(조부모), AIR241(부모), AIR000(만료)\n선택한 실패는 다음 요청에 한 번 적용돼요."
                }, 14)
                s.error?.let { AText(it, 12, color = MaterialTheme.colorScheme.error, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
                if (kind == "debug") IdentityOperation.entries.forEach { op ->
                    PrimaryButton("${when(op) { IdentityOperation.LOAD -> "조회"; IdentityOperation.AUTH -> "인증"; IdentityOperation.RESET -> "메일 요청"; IdentityOperation.FAMILY -> "가족 저장"; IdentityOperation.CHILD -> "아이 저장"; IdentityOperation.SUPPLIES -> "준비물 저장"; IdentityOperation.INVITE -> "초대"; IdentityOperation.JOIN -> "참여" }} 실패", { vm.simulate(op) }, secondary = true)
                }
            }
        }, confirmButton = {
            TextButton(enabled = !s.busy, onClick = {
                when(kind) { "google" -> vm.google(); "age" -> vm.saveChild(true); "discard" -> vm.back(true); "logout" -> vm.logout(); else -> vm.dialog(null) }
            }) { AText(when(kind) { "google" -> "체험 계속하기"; "age" -> "확인하고 저장"; "discard" -> "저장하지 않고 나가기"; "logout" -> "계정 전환"; else -> "확인" }, 14, true, AirangColors.Primary) }
        }, dismissButton = {
            if (kind in setOf("google", "age", "discard", "logout")) TextButton(enabled = !s.busy, onClick = { vm.dialog(null) }) { AText("취소", 14) }
        })
}
