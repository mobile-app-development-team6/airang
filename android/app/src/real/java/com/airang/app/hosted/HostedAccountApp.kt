package com.airang.app.hosted

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.selection.toggleable
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Switch
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.activity.compose.LocalActivity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.LocalContext
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.ActivityNotFoundException
import android.os.PersistableBundle
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import java.time.Instant
import kotlinx.coroutines.delay
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.airang.app.domain.IdentityRules
import com.airang.app.domain.IdentityScreen
import com.airang.app.domain.Screen
import com.airang.app.ui.*
import java.time.LocalDate
import java.time.ZoneId

@Composable internal fun HostedAccountApp(vm: HostedAccountModel) {
    val s by vm.state.collectAsStateWithLifecycle()
    if (!s.signedIn && !s.needsLoad && s.deletion == null) {
        HostedAuthScreen(s, vm)
        return
    }
    val family = s.data?.selected
    val form = s.form.orEmpty()
    if (s.signedIn && !s.needsLoad && s.deletion == null && s.data != null && (s.form == null || form == "together")) {
        HostedHomeTabs(s, s.data!!, vm) { HostedTabs(it, s, vm) }
        return
    }
    val identityScreen = when {
        form in setOf("newFamily", "join") -> IdentityScreen.CONNECT
        family == null -> null
        form == "family" -> IdentityScreen.FAMILY
        form == "setupWelcome" -> IdentityScreen.WELCOME
        form == "invite" -> IdentityScreen.INVITE
        form == "setupSupplies" -> IdentityScreen.SUPPLIES
        form == "setupChild" || form.startsWith("child/") -> IdentityScreen.CHILD
        form.startsWith("supply/") -> IdentityScreen.SUPPLIES
        else -> null
    }
    if (s.signedIn && identityScreen != null && s.data != null && !s.needsLoad) {
        key(form, family?.family?.id) {
            IdentityFrame(identityScreen, null, !s.busy, vm::backFromAccount) {
                s.error?.let { Notice("확인해주세요", it) }
                SignedIn(s, s.data!!, vm)
            }
        }
        return
    }
    if (s.signedIn && !s.needsLoad && s.deletion == null && form == "play" && family != null) {
        vm.playFlow?.let { HostedPlayScreens(it, s, vm) { screen -> HostedTabs(screen, s, vm) } }
        return
    }
    val desk = vm.desk
    val accountPage = form in setOf("my", "profile", "settings", "withdraw", "favorites", "familyFavorites")
    val recordPage = form == "desk" && desk?.screen in setOf("editor", "weekly")
    if (s.signedIn && !s.needsLoad && s.deletion == null && s.data != null && (accountPage || recordPage)) {
        Box(Modifier.fillMaxSize().background(Color.White).windowInsetsPadding(WindowInsets.safeDrawing).imePadding(),
            contentAlignment = Alignment.TopCenter) {
            key(form, family?.family?.id, if (recordPage) desk?.screen else null) {
                when {
                    !recordPage -> HostedMyPage(form, s, s.data!!, vm) { HostedTabs(Screen.MY, s, vm) }
                    desk?.screen == "editor" -> RecordEditor(desk, s.busy, s.error)
                    desk != null -> HostedWeekReport(desk, s.busy, s.error) { vm.openPlay(true) }
                }
            }
        }
        return
    }
    if (s.signedIn && !s.needsLoad && s.deletion == null && form == "desk" && desk?.screen == "detail") {
        if (vm.editingPlayRecord) {
            LaunchedEffect(desk, s.busy) { if (!s.busy) vm.returnFromRecordEditor() }
        } else {
            Box(Modifier.fillMaxSize().background(Color.White).windowInsetsPadding(WindowInsets.safeDrawing).imePadding(),
                contentAlignment = Alignment.TopCenter) {
                ScreenFrame(Screen.RECORD_DETAIL, { if (!s.busy) desk.back() }) {
                    s.error?.let { Notice("확인해주세요", it) }
                    FamilyWorkspaceScreens(desk, s.busy)
                }
            }
        }
        return
    }
    if (s.signedIn && !s.needsLoad && s.deletion == null && form == "desk" && desk != null &&
        desk.screen in setOf("outingConditions", "places")) {
        HostedOutingSearch(desk, s.busy, s.error) { HostedTabs(Screen.TOGETHER, s, vm) }
        return
    }
    if (s.signedIn && !s.needsLoad && s.deletion == null && form == "desk" && desk != null && desk.screen in outingDetailRoutes) {
        HostedOutingDetails(desk, s.busy, s.error, { vm.openPlay(true) }) { HostedTabs(Screen.TOGETHER, s, vm) }
        return
    }
    val story = vm.storyFlow
    if (s.signedIn && !s.needsLoad && s.deletion == null && form == "stories" && story != null) {
        HostedStoryFrame(story, s.busy, vm.my, s.error, s.message, openRecord = vm::openStoryRecord) { HostedTabs(Screen.TOGETHER, s, vm) }
        return
    }
    Box(Modifier.fillMaxSize().background(Color.White).windowInsetsPadding(WindowInsets.safeDrawing).imePadding(), contentAlignment = Alignment.TopCenter) {
        Column(Modifier.widthIn(max = 600.dp).fillMaxSize().background(AirangColors.Background)) {
            Row(Modifier.fillMaxWidth().background(Color.White).padding(20.dp), verticalAlignment = Alignment.CenterVertically) {
                SvgAsset("hm01_icon_heart", 22.dp)
                Spacer(Modifier.width(8.dp))
                AText("AIRANG", 20, true, modifier = Modifier.weight(1f))
            }
            key(s.signedIn, s.form, s.data?.selected?.family?.id, if (s.form == "desk") vm.desk?.screen else null) {
                Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    s.error?.takeIf { s.signedIn || s.googleError == null }?.let { Notice("확인해주세요", it) }
                    s.message?.let { Notice("안내",it) }
                    when {
                        s.deletion != null -> DeletionStatus(vm, s)
                        s.needsLoad -> {
                            Intro("내 정보를 확인하고 있어요", "계정과 가족 정보를 불러오고 있어요.")
                            if (s.busy) SkeletonRows() else PrimaryButton("다시 불러오기", vm::reload)
                            if (s.signedIn && !s.busy) LogoutButton(vm)
                        }
                        s.data != null -> SignedIn(s, s.data!!, vm)
                    }
                }
            }
            if (s.signedIn && !s.needsLoad) {
                val current = when (s.form) {
                    "my" -> Screen.MY
                    "noFamilyRecords" -> Screen.RECORDS
                    else -> null
                }
                current?.let { HostedTabs(it, s, vm) }
            }
        }
    }
}

@Composable private fun HostedTabs(current: Screen, s: AccountUi, vm: HostedAccountModel) {
    BottomTabs(current, enabled = !s.busy) { tab ->
        if (tab != current || s.form == "stories" || s.form == "desk") when (tab) {
            Screen.HOME -> vm.form(null)
            Screen.TOGETHER -> vm.form("together")
            Screen.MY -> vm.form("my")
            Screen.RECORDS -> if (s.data?.selected == null) vm.form("noFamilyRecords") else vm.openPlay(true)
            else -> Unit
        }
    }
}

@Composable private fun SignedIn(s: AccountUi, data: AccountData, vm: HostedAccountModel) {
    val form = s.form
    val family = data.selected
    val enabled = !s.busy
    if (form == "desk") {
        vm.desk?.let { FamilyWorkspaceScreens(it, s.busy) }
        return
    }
    val back = vm::backFromAccount
    BackHandler(form != null) { if (enabled) back() }
    when {
        form == "newFamily" || form == "join" -> {
            val join = form == "join"
            val value = s.familyInput
            ConnectArtwork()
            AirangField(if (join) "초대 토큰" else "가족 이름", value, vm::editFamilyInput,
                if (join) "영문 대소문자를 그대로 입력해요." else "최대 80자", singleLine = true, enabled = enabled)
            PrimaryButton(if (join) "초대 확인" else "가족 만들기", { if (join) vm.previewInvite() else vm.family(value) },
                enabled = enabled && (if (join) Regex("[A-Za-z0-9_-]{43}").matches(value.trim()) else value.isNotBlank()), loading = s.busy)
            if (join) s.invitePreview?.let { preview ->
                WhiteCard {
                    AText(preview.getString("familyName"),20,true)
                    AText("참여 권한 · " + if (preview.getString("role") == "owner") "가족 관리자" else "가족 구성원")
                    AText("만료 시각 · ${preview.getString("expiresAt")}",12)
                    if (preview.getString("role") == "owner") Notice("관리자 초대예요", "구성원 초대와 권한 변경 등 가족 관리 권한을 갖게 돼요.")
                    if (preview.getBoolean("alreadyMember")) AText("이미 참여한 가족이에요. 기존 권한은 유지돼요.")
                    PrimaryButton("확인하고 가족에 참여",vm::acceptPreview,enabled=enabled)
                }
            }
        }
        form == "consents" -> {
            Intro("약관 문서·동의 내역","동의한 문서 버전과 저장 시각을 확인할 수 있어요.")
            vm.consentHistory.orEmpty().forEach { r -> WhiteCard { AText("${r.getString("policyId")} · ${r.getString("version")}",16,true);AText(if(r.getBoolean("accepted")) "동의" else "동의하지 않음");AText(r.getString("recordedAt"),12) } }
            if(vm.consentHistory?.isEmpty()==true)AText("저장된 동의 내역이 없어요. 과거 동의를 임의로 생성하지 않아요.")
            val docs=s.options?.optJSONArray("policies")?.rows().orEmpty()
            val documents = docs.map { it.getString("id") to it.getString("version") }
            val existing = acceptedPolicyIds(docs, vm.consentHistory.orEmpty())
            var selected by rememberSaveable(data.me.id, documents, existing) { mutableStateOf(existing) }
            PolicyChoices(docs,selected,enabled){id->selected=if(id in selected)selected-id else selected+id}
            if(docs.isNotEmpty()) PrimaryButton("현재 문서 동의 저장",{vm.saveConsents(org.json.JSONArray(docs.map{json("policyId" to it.getString("id"),"version" to it.getString("version"),"accepted" to (it.getString("id") in selected))}))},enabled=enabled&&docs.filter{it.getBoolean("required")}.all{it.getString("id") in selected})
        }
        form == "noFamilyRecords" -> Notice("가족을 연결해주세요", "홈에서 가족을 만들거나 초대로 참여하면 활동 기록을 볼 수 있어요.")
        form == "setupWelcome" -> {
            WelcomeFamilyArtwork()
            PrimaryButton("가족 초대하기", { vm.form("invite") }, enabled = enabled)
            PrimaryButton("AIRANG 시작하기", { vm.form(null) }, secondary = true, enabled = enabled)
        }
        form == "setupSupplies" && family != null -> {
            var supplies by rememberSaveable { mutableStateOf(family.supplies.filter { it.available }.map { it.name }) }
            SuppliesIntro(editing = false)
            SupplyChoices(supplies.toSet(), enabled && family.family.owner) { item ->
                supplies = if (item in supplies) supplies - item else supplies + item
            }
            PrimaryButton("준비물 저장", { vm.setupSupplies(supplies) }, enabled = enabled && family.family.owner)
            PrimaryButton("지금은 건너뛰기", { vm.form("setupWelcome") }, enabled = enabled, secondary = true)
        }
        form == "setupChild" && family != null -> ChildForm(family, "", vm, enabled, setup = true)
        form == "invite" && family != null && family.family.owner -> FamilyInvite(family, vm, enabled)
        form == "family" && family != null -> FamilyMembers(family, vm, enabled)
        form?.startsWith("child/") == true && family != null -> ChildForm(family, form.substringAfter('/'), vm, enabled)
        form?.startsWith("supply/") == true && family != null -> SupplyForm(family, form.substringAfter('/'), vm, enabled)
        form == "household" -> {
            Intro("우리 가족", "함께할 가족과 아이를 확인해요.")
            if (data.families.size > 1) WhiteCard {
                AText("가족 선택", 16, true)
                data.families.forEach { item -> PrimaryButton(item.name, { vm.select(item.id) }, secondary = item.id != family?.family?.id, enabled = enabled && item.id != family?.family?.id) }
            }
            if (family == null) ConnectArtwork()
            else {
                Feature(family.family.name, "구성원 ${family.members.size}명 · ${if (family.family.owner) "가족 관리자" else "가족 구성원"}", "user", 64.dp, assetFile = "auth_user_64")
                PrimaryButton("구성원·초대 관리", { vm.form("family") }, enabled = enabled, secondary = true)
                WhiteCard {
                    AText("아이 프로필", 16, true)
                    if (family.children.isEmpty()) AText("등록된 아이가 없어요.")
                    family.children.forEach { child -> MyRow(child.name, child.birthDate, enabled = enabled) { vm.form("child/${child.id}") } }
                    if (family.family.owner) PrimaryButton("아이 추가", { vm.form("child/") }, enabled = enabled, secondary = true)
                }
                WhiteCard {
                    AText("우리 집 준비물", 16, true)
                    family.supplies.forEach { supply -> MyRow(supply.name, if (supply.available) "사용 가능" else "사용 안 함", enabled = enabled) { vm.form("supply/${supply.id}") } }
                    PrimaryButton("준비물 추가", { vm.form("supply/") }, enabled = enabled, secondary = true)
                }
            }
            PrimaryButton("새 가족 만들기", { vm.form("newFamily") }, enabled = enabled, secondary = true)
            PrimaryButton("초대로 가족 참여", { vm.form("join") }, enabled = enabled, secondary = true)
            PrimaryButton("가족 정보 새로고침", vm::reload, enabled = enabled, secondary = true)
        }
    }
    if (form != null) PrimaryButton("돌아가기", back, enabled = enabled, secondary = true)
}

@Composable internal fun Profile(me: Account, vm: HostedAccountModel, enabled: Boolean) {
    val activity = checkNotNull(LocalActivity.current)
    var password by remember {mutableStateOf("")}
    var name by rememberSaveable { mutableStateOf(me.name) }
    var addressAs by rememberSaveable { mutableStateOf(me.addressAs) }
    var neighborhood by rememberSaveable { mutableStateOf(me.neighborhood) }
    val dirty = name.trim() != me.name || addressAs.trim() != me.addressAs || neighborhood.trim() != me.neighborhood
    ProfileForm(dirty, !enabled, name.isNotBlank(), vm::backFromAccount, { vm.profile(name, addressAs, neighborhood) }, fields = {
        AirangField("닉네임", name, { name = it.take(80) }, "최대 80자", singleLine = true, enabled = enabled)
        AirangField("가족 안 호칭", addressAs, { addressAs = it.take(20) }, "엄마·아빠·할머니 등 (선택)", singleLine = true, enabled = enabled)
        AirangField("동네 · 선택", neighborhood, { neighborhood = it.take(80) }, "구·동 단위로 입력해주세요.", singleLine = true, enabled = enabled)
    }, extra = {
        AccountFeedback(vm)
        AText(me.email, 12)
        if (me.googleLinked) AText("Google 계정이 연결되어 있어요.") else if (me.passwordEnabled) {
            AirangField("Google 연결용 현재 비밀번호",password,{password=it.take(128)},"현재 계정과 같은 이메일의 Google 계정을 선택해주세요.",singleLine=true,enabled=enabled,keyboardType=KeyboardType.Password,transformation=PasswordVisualTransformation())
            PrimaryButton("Google 계정 연결",{vm.google(activity,"link",password);password=""},enabled=enabled&&IdentityRules.validPassword(password),secondary=true)
        }
    })
}

internal fun acceptedPolicyIds(documents: List<org.json.JSONObject>, history: List<org.json.JSONObject>): List<String> {
    // GET users/me/consents returns chronological history, including repeated decisions for the same version.
    val latest = history.associateBy { it.getString("policyId") to it.getString("version") }
    return documents.mapNotNull { doc ->
        val id = doc.getString("id")
        id.takeIf { latest[id to doc.getString("version")]?.getBoolean("accepted") == true }
    }
}

@Composable internal fun PolicyChoices(documents:List<org.json.JSONObject>,selected:List<String>,enabled:Boolean,toggle:(String)->Unit){
    val uri=LocalUriHandler.current
    documents.forEach { d ->
        val id=d.getString("id")
        val label = "${d.getString("title")} (${if (d.getBoolean("required")) "필수" else "선택"})"
        Consent(label, id in selected, enabled, "policy_$id", { toggle(id) }, { uri.openUri(d.getString("url")) })
    }
}

@Composable internal fun SettingsForm(current: Settings, vm: HostedAccountModel, enabled: Boolean) {
    var notifications by rememberSaveable { mutableStateOf(current.notifications) }
    var weekly by rememberSaveable { mutableStateOf(current.weekly) }
    var locale by rememberSaveable { mutableStateOf(current.locale) }
    WhiteCard {
        Toggle("알림 수신 희망", notifications, enabled) { notifications = it }
        Toggle("주간 리포트 수신 희망", weekly, enabled) { weekly = it }
        AText("알림과 리포트는 수신 희망 여부를 저장해요. 앱 화면은 한국어로 제공해요.", 12)
        AText("선호 언어", 14, true)
        Choices(listOf("한국어", "영어"), if (locale == "ko") "한국어" else "영어", { if (enabled) locale = if (it == "한국어") "ko" else "en" })
    }
    val next = Settings(notifications, weekly, locale)
    PrimaryButton("설정 저장", { vm.settings(next) }, enabled = enabled && next != current)
}

@Composable private fun FamilyMembers(f: FamilyDetails, vm: HostedAccountModel, enabled: Boolean) {
    FamilyIntro(f.family.name)
    val owners = f.members.count { it.owner }
    f.members.forEach { member ->
        WhiteCard {
            AText(member.name, 16, true)
            AText(if (member.owner) "가족 관리자" else "가족 구성원")
            if (f.family.owner && (!member.owner || owners > 1)) {
                val action = if (member.owner) "구성원으로 변경" else "관리자로 변경"
                ConfirmAction(action, "${member.name}님의 역할을 변경할까요?", enabled) { vm.member(member.id, !member.owner) }
                ConfirmAction("가족에서 제외", "${member.name}님을 이 가족에서 제외할까요?", enabled) { vm.member(member.id, null) }
            }
        }
    }
    f.children.forEach { child ->
        ContentRow(child.name, child.birthDate, "아이 프로필", "smile",
            { vm.form("child/${child.id}") }, "auth_smile_40")
    }
    if (f.family.owner) PrimaryButton("함께할 가족 초대", { vm.form("invite") }, enabled = enabled)
}

@Composable private fun FamilyInvite(f: FamilyDetails, vm: HostedAccountModel, enabled: Boolean) {
    FamilyInviteIntro()
    var inviteRole by rememberSaveable { mutableStateOf("가족 구성원") }
    val role = if (inviteRole == "가족 관리자") "owner" else "member"
    val invite = f.invite
    Choices(listOf("가족 구성원", "가족 관리자"), inviteRole, { if (enabled) inviteRole = it })
    if (role == "owner") Notice("관리자 초대예요", "새 초대로 참여하면 구성원 초대·제외와 권한 변경을 할 수 있어요.")
    if (invite == null) {
        PrimaryButton("초대 발급", { vm.invite(role) }, enabled = enabled)
        return
    }

    val context = LocalContext.current
    val expiry = Instant.parse(invite.expiry)
    var now by remember(invite.id) { mutableStateOf(Instant.now()) }
    var shareable by remember(invite.id) { mutableStateOf<Boolean?>(null) }
    var feedback by remember(invite.id) { mutableStateOf("") }
    var statusCheck by remember(invite.id) { mutableIntStateOf(0) }
    val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateFlow.collectAsState()
    LaunchedEffect(invite.id, lifecycle, statusCheck) {
        if (lifecycle != Lifecycle.State.RESUMED) return@LaunchedEffect
        now = Instant.now()
        if (invite.token != null && expiry > now && shareable != false) {
            shareable = try { vm.canShareInvite(invite.token) }
            catch (_: java.io.IOException) { null }
            catch (_: ApiError) { null }
        }
        while (expiry > now) {
            delay(minOf(60_000L, (expiry.toEpochMilli() - System.currentTimeMillis()).coerceAtLeast(1L)))
            now = Instant.now()
        }
    }
    WhiteCard {
        AText("가족 초대", 16, true)
        val token = invite.token
        when {
            expiry <= now -> AText("초대가 만료됐어요. 새 초대를 발급해주세요.")
            shareable == false -> AText("이미 사용했거나 취소된 초대예요. 새 초대를 발급해주세요.")
            else -> {
                val minutes = (expiry.toEpochMilli() - now.toEpochMilli() + 59_999) / 60_000
                AText("만료까지 ${minutes / 60}시간 ${minutes % 60}분", 12)
                if (token == null) AText("토큰은 발급 직후에만 보여요. 다시 전달하려면 새 초대를 발급해주세요.")
                else {
                    SelectionContainer { AText(token) }
                    PrimaryButton("초대 토큰 복사", {
                        val clip = ClipData.newPlainText("AIRANG 가족 초대", token)
                        clip.description.extras = PersistableBundle().apply { putBoolean("android.content.extra.IS_SENSITIVE", true) }
                        context.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
                        feedback = "초대 토큰을 복사했어요."
                    }, enabled = enabled, secondary = true)
                    PrimaryButton("초대 공유", {
                        val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, token)
                        try { context.startActivity(Intent.createChooser(send, "가족 초대 공유")) }
                        catch (_: ActivityNotFoundException) { feedback = "공유할 앱을 찾지 못했어요. 토큰을 복사해서 전달해주세요." }
                    }, enabled = enabled, secondary = true)
                    if (shareable == null) AText("초대 사용 여부는 연결 후 다시 확인할 수 있어요.", 12)
                    PrimaryButton("초대 상태 확인", { statusCheck++ }, enabled = enabled, secondary = true)
                    if (feedback.isNotBlank()) AText(feedback, 12)
                }
            }
        }
        ConfirmAction("새 초대 발급", "기존 초대를 취소하고 ${inviteRole} 권한으로 다시 발급할까요?", enabled) { vm.replaceInvite(role) }
        ConfirmAction("초대 취소", "이 초대를 취소할까요?", enabled, vm::revoke)
    }
}

@Composable private fun ChildForm(f: FamilyDetails, id: String, vm: HostedAccountModel, enabled: Boolean, setup: Boolean = false) {
    val child = f.children.find { it.id == id }
    val writable = enabled && f.family.owner
    var name by rememberSaveable { mutableStateOf(child?.name.orEmpty()) }
    var date by rememberSaveable { mutableStateOf(child?.birthDate.orEmpty()) }
    val day = runCatching { LocalDate.parse(date) }.getOrNull()
    val validDate = day != null && day.year >= 1900 && day <= LocalDate.now(ZoneId.of("Asia/Seoul"))
    ChildIdentityFields(name, date.take(7), day?.dayOfMonth, writable, child != null,
        onName = { name = it }, onBirth = { date = it.toString() })
    if (f.family.owner) {
        PrimaryButton(if (setup) "저장하고 다음" else "아이 프로필 저장", { vm.child(child?.id, name, date, setup) },
            enabled = writable && validDate && name.isNotBlank() && (child?.name != name.trim() || child.birthDate != date))
        if (child != null) ConfirmAction("아이 프로필 삭제", "${child.name}의 프로필을 삭제할까요?", writable) { vm.removeChild(child.id) }
    }
}

@Composable private fun SupplyForm(f: FamilyDetails, id: String, vm: HostedAccountModel, enabled: Boolean) {
    val item = f.supplies.find { it.id == id }
    var name by rememberSaveable { mutableStateOf(item?.name.orEmpty()) }
    var available by rememberSaveable { mutableStateOf(item?.available ?: true) }
    SuppliesIntro(editing = true)
    AirangField("준비물 이름", name, { name = it.take(80) }, "", singleLine = true, enabled = enabled)
    Toggle("사용 가능", available, enabled) { available = it }
    PrimaryButton("준비물 저장", { vm.supply(item?.id, name, available) },
        enabled = enabled && name.isNotBlank() && (item?.name != name.trim() || item.available != available))
    if (item != null) ConfirmAction("준비물 삭제", "${item.name}을 삭제할까요?", enabled) { vm.removeSupply(item.id) }
}

@Composable internal fun Toggle(label: String, checked: Boolean, enabled: Boolean, change: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(checked, enabled = enabled, role = Role.Switch, onValueChange = change),
        verticalAlignment = Alignment.CenterVertically) {
        AText(label, modifier = Modifier.weight(1f))
        Switch(checked, null, enabled = enabled)
    }
}

@Composable private fun ConfirmAction(label: String, question: String, enabled: Boolean, action: () -> Unit) {
    var open by remember { mutableStateOf(false) }
    PrimaryButton(label, { open = true }, secondary = true, enabled = enabled)
    if (open) ConfirmDialog(question, if (label == "로그아웃") "다음 이용 시 다시 로그인해야 해요." else "확인하면 변경 사항을 적용해요.", label, { open = false; action() }, { open = false })
}

@Composable internal fun LogoutButton(vm: HostedAccountModel) {
    ConfirmAction("로그아웃", "이 기기에서 로그아웃할까요?", !vm.state.collectAsStateWithLifecycle().value.busy, vm::logout)
}
