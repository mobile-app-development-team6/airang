package com.airang.app.hosted

import androidx.activity.compose.BackHandler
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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.airang.app.domain.IdentityRules
import com.airang.app.domain.IdentityScreen
import com.airang.app.domain.Screen
import com.airang.app.domain.StoryScreen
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
            IdentityFrame(identityScreen, "실제 서버", !s.busy, { vm.form(null) }) {
                s.error?.let { Notice("확인해주세요", it) }
                SignedIn(s, s.data!!, vm)
            }
        }
        return
    }
    val desk = vm.desk
    if (s.signedIn && !s.needsLoad && s.deletion == null && form == "desk" && desk != null &&
        desk.screen in setOf("outingConditions", "places")) {
        HostedOutingSearch(desk, s.busy, s.error) { HostedTabs(Screen.TOGETHER, s, vm) }
        return
    }
    val story = vm.storyFlow
    if (s.signedIn && !s.needsLoad && s.deletion == null && form == "stories" && story != null) {
        val screen = when (story.page) {
            StoryPage.SHELF -> StoryScreen.SHELF
            StoryPage.BOOK -> StoryScreen.DETAIL
            StoryPage.READING -> StoryScreen.PLAYER
            StoryPage.COMPLETE -> StoryScreen.COMPLETE
            StoryPage.VOICES -> StoryScreen.VOICE
        }
        StoryFrame(screen, "실제 서버", !s.busy, story::back, footer = {
            if (story.page == StoryPage.SHELF) HostedTabs(Screen.TOGETHER, s, vm)
        }) {
            key(story, story.page) {
                Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp, vertical = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    s.error?.let { Notice("확인해주세요", it) }
                    s.message?.let { Notice("안내", it) }
                    HostedStoryScreens(story, s.busy, vm.my)
                }
            }
        }
        return
    }
    Box(Modifier.fillMaxSize().background(Color.White).windowInsetsPadding(WindowInsets.safeDrawing).imePadding(), contentAlignment = Alignment.TopCenter) {
        Column(Modifier.widthIn(max = 600.dp).fillMaxSize().background(AirangColors.Background)) {
            Row(Modifier.fillMaxWidth().background(Color.White).padding(20.dp), verticalAlignment = Alignment.CenterVertically) {
                SvgAsset("hm01_icon_heart", 22.dp)
                Spacer(Modifier.width(8.dp))
                AText("AIRANG", 20, true, modifier = Modifier.weight(1f))
                AText("실제 서버", 12, color = AirangColors.Primary)
            }
            key(s.signedIn, s.form, s.data?.selected?.family?.id, if (s.form == "desk") vm.desk?.screen else if (s.form == "play") vm.playFlow?.screen else null) {
                Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    s.error?.takeIf { s.signedIn || s.googleError == null }?.let { Notice("확인해주세요", it) }
                    s.message?.let { Notice("안내",it) }
                    when {
                        s.deletion != null -> DeletionStatus(vm, s)
                        s.needsLoad -> {
                            Intro("내 정보를 확인하고 있어요", "서버의 계정과 가족 정보를 불러옵니다.")
                            if (s.busy) SkeletonRows() else PrimaryButton("다시 불러오기", vm::reload)
                            if (s.signedIn && !s.busy) LogoutButton(vm)
                        }
                        s.data != null -> SignedIn(s, s.data!!, vm)
                    }
                }
            }
            if (s.signedIn && !s.needsLoad) {
                val current = when (s.form) {
                    null -> Screen.HOME
                    "together" -> Screen.TOGETHER
                    "my" -> Screen.MY
                    "noFamilyRecords" -> Screen.RECORDS
                    "play" -> vm.playFlow?.screen?.takeIf { it == Screen.RECORDS }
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
    if (form == "play") {
        vm.playFlow?.let { HostedPlayScreens(it, s.busy, vm.my, recordTools = {
            PrimaryButton("가족 기억 작성", { vm.openDesk { f -> f.editor(false) } }, enabled = enabled && family?.children?.isNotEmpty() == true)
            PrimaryButton("주간 리포트", { vm.openDesk { f -> f.weekly(LocalDate.now(korea)) } }, enabled = enabled, secondary = true)
        }, manage = { id -> vm.openDesk { f -> f.detail(id) } }) }
        return
    }
    val back = { vm.form(if (form in setOf("withdraw", "favorites", "familyFavorites","consents")) "my" else null) }
    BackHandler(form != null) { if (enabled) back() }
    when {
        form == "newFamily" || form == "join" -> {
            val join = form == "join"
            var value by remember { mutableStateOf("") }
            ConnectArtwork()
            AirangField(if (join) "초대 토큰" else "가족 이름", value, { value = it.take(80); if (join) vm.clearInvitePreview() },
                if (join) "영문 대소문자를 그대로 입력해요." else "최대 80자", singleLine = true, enabled = enabled)
            PrimaryButton(if (join) "초대 확인" else "가족 만들기", { if (join) vm.previewInvite(value) else vm.family(value) },
                enabled = enabled && (if (join) Regex("[A-Za-z0-9_-]{43}").matches(value.trim()) else value.isNotBlank()), loading = s.busy)
            if (join) vm.invitePreview?.let { preview ->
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
        form == "my" -> {
            Intro("마이", data.me.name)
            MyRow("내 프로필", data.me.email, enabled = enabled) { vm.form("profile") }
            MyRow("앱 설정", "›", enabled = enabled) { vm.form("settings") }
            MyRow("약관 문서·동의 내역","›", enabled = enabled) {if(enabled)vm.policies()}
            MyRow("내 찜 목록", "›", enabled = enabled) { if (enabled) { vm.form("favorites"); vm.my.list() } }
            if (family != null) MyRow("가족이 찜한 장소",family.family.name, enabled = enabled) { if(enabled){vm.form("familyFavorites");vm.desk?.sharedPlaces?.list()} }
            MyRow("회원 탈퇴", "›", enabled = enabled) { vm.form("withdraw") }
            LogoutButton(vm)
        }
        form == "favorites" -> Favorites(vm.my, s.busy)
        form == "familyFavorites" -> vm.desk?.let { Favorites(it.sharedPlaces,s.busy) }
        form == "consents" -> {
            Intro("약관 문서·동의 내역","동의한 문서 버전과 저장 시각을 확인할 수 있어요.")
            vm.consentHistory.orEmpty().forEach { r -> WhiteCard { AText("${r.getString("policyId")} · ${r.getString("version")}",16,true);AText(if(r.getBoolean("accepted")) "동의" else "동의하지 않음");AText(r.getString("recordedAt"),12) } }
            if(vm.consentHistory?.isEmpty()==true)AText("저장된 동의 내역이 없어요. 과거 동의를 임의로 생성하지 않아요.")
            val docs=s.options?.optJSONArray("policies")?.rows().orEmpty()
            var selected by rememberSaveable { mutableStateOf(listOf<String>()) }
            PolicyChoices(docs,selected,enabled){id->selected=if(id in selected)selected-id else selected+id}
            if(docs.isNotEmpty()) PrimaryButton("현재 문서 동의 저장",{vm.saveConsents(org.json.JSONArray(docs.map{json("policyId" to it.getString("id"),"version" to it.getString("version"),"accepted" to (it.getString("id") in selected))}))},enabled=enabled&&docs.filter{it.getBoolean("required")}.all{it.getString("id") in selected})
        }
        form == "withdraw" -> Withdraw(vm, s.busy)
        form == "noFamilyRecords" -> Notice("가족을 연결해주세요", "홈에서 가족을 만들거나 초대로 참여하면 활동 기록을 볼 수 있어요.")
        form == "together" -> {
            Intro("함께하기", "오늘 가족과 함께할 활동을 골라보세요.")
            if (family == null) Notice("가족을 연결해주세요", "홈에서 가족을 만들거나 초대로 참여해주세요.")
            else {
                PrimaryButton("함께 놀이", { vm.openPlay(false) }, enabled = enabled && family.children.isNotEmpty(), secondary = true)
                PrimaryButton("동화 책장", { vm.openStories(false) }, enabled = enabled, secondary = true)
                PrimaryButton("나들이 장소", { vm.openDesk { it.outings.conditions() } }, enabled = enabled, secondary = true)
                if (family.children.isEmpty()) AText("홈에서 아이를 등록하면 놀이 추천을 받을 수 있어요.")
            }
        }
        form == "profile" -> Profile(data.me, vm, enabled)
        form == "settings" -> SettingsForm(data.me.settings, vm, enabled)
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
        else -> {
            Intro("${data.me.name}님, 반가워요", "함께할 가족과 아이를 확인해요.")
            if (data.families.size > 1) WhiteCard {
                AText("가족 선택", 16, true)
                data.families.forEach { item -> PrimaryButton(item.name, { vm.select(item.id) }, secondary = item.id != family?.family?.id, enabled = enabled && item.id != family?.family?.id) }
            }
            if (family == null) ConnectArtwork()
            else {
                Feature(family.family.name, "구성원 ${family.members.size}명 · ${if (family.family.owner) "가족 관리자" else "가족 구성원"}", "user", 64.dp, assetFile = "auth_user_64")
                vm.desk?.let { Dashboard(it, s.busy) { vm.openDesk { } } }
                PrimaryButton("함께 놀이", { vm.openPlay(false) }, enabled = enabled && family.children.isNotEmpty())
                if (family.children.isEmpty()) AText("아이 프로필을 등록하면 놀이를 추천받을 수 있어요.", 12)
                PrimaryButton("동화 책장", { vm.openStories(false) }, enabled = enabled, secondary = true)
                PrimaryButton("가족 목소리", { vm.openStories(true) }, enabled = enabled, secondary = true)
                PrimaryButton("나들이 장소", { vm.openDesk { it.outings.conditions() } }, enabled = enabled, secondary = true)
                PrimaryButton("활동 기록", { vm.openPlay(true) }, enabled = enabled, secondary = true)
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
            WhiteCard {
                MyRow("내 프로필", data.me.name, enabled = enabled) { vm.form("profile") }
                MyRow("앱 설정", "›", enabled = enabled) { vm.form("settings") }
            }
            PrimaryButton("서버에서 새로고침", vm::reload, enabled = enabled, secondary = true)
            LogoutButton(vm)
        }
    }
    if (form != null) PrimaryButton("돌아가기", back, enabled = enabled, secondary = true)
}

@Composable private fun Profile(me: Account, vm: HostedAccountModel, enabled: Boolean) {
    val activity = checkNotNull(LocalActivity.current)
    var password by remember {mutableStateOf("")}
    var name by rememberSaveable { mutableStateOf(me.name) }
    var addressAs by rememberSaveable { mutableStateOf(me.addressAs) }
    var neighborhood by rememberSaveable { mutableStateOf(me.neighborhood) }
    Intro("내 프로필", me.email)
    AirangField("닉네임", name, { name = it.take(80) }, "최대 80자", singleLine = true, enabled = enabled)
    AirangField("가족 안 호칭",addressAs,{addressAs=it.take(20)},"엄마·아빠·할머니 등 (선택)",singleLine=true,enabled=enabled)
    AirangField("선택한 동네",neighborhood,{neighborhood=it.take(80)},"구·동 단위로 입력해주세요. (선택)",singleLine=true,enabled=enabled)
    PrimaryButton("프로필 저장", { vm.profile(name,addressAs,neighborhood) }, enabled = enabled && name.isNotBlank() && (name.trim() != me.name || addressAs.trim() != me.addressAs || neighborhood.trim() != me.neighborhood))
    if(me.googleLinked)AText("Google 계정이 연결되어 있어요.") else if(me.passwordEnabled){
        AirangField("Google 연결용 현재 비밀번호",password,{password=it.take(128)},"현재 계정과 같은 이메일의 Google 계정을 선택해주세요.",singleLine=true,enabled=enabled,keyboardType=KeyboardType.Password,transformation=PasswordVisualTransformation())
        PrimaryButton("Google 계정 연결",{vm.google(activity,"link",password);password=""},enabled=enabled&&IdentityRules.validPassword(password),secondary=true)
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

@Composable private fun SettingsForm(current: Settings, vm: HostedAccountModel, enabled: Boolean) {
    var notifications by rememberSaveable { mutableStateOf(current.notifications) }
    var weekly by rememberSaveable { mutableStateOf(current.weekly) }
    var locale by rememberSaveable { mutableStateOf(current.locale) }
    Intro("앱 설정", "계정에 저장할 설정을 선택해주세요.")
    Toggle("알림 수신", notifications, enabled) { notifications = it }
    Toggle("주간 리포트 수신", weekly, enabled) { weekly = it }
    AText("계정 기본 언어", 14, true)
    Choices(listOf("한국어", "영어"), if (locale == "ko") "한국어" else "영어", { if (enabled) locale = if (it == "한국어") "ko" else "en" })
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
    val invite = f.invite
    if (invite == null) {
        Choices(listOf("가족 구성원","가족 관리자"),inviteRole,{if(enabled)inviteRole=it})
        if (inviteRole == "가족 관리자") Notice("관리 권한도 함께 초대해요", "가족 관리자에게는 구성원 초대·제외와 권한 변경 권한이 있어요. 호칭과는 별개예요.")
        PrimaryButton("초대 발급", {vm.invite(if(inviteRole == "가족 관리자") "owner" else "member")}, enabled = enabled)
    }
    else WhiteCard {
        AText("가족 초대", 16, true)
        invite.token?.let { token -> SelectionContainer { AText(token) } }
        AText(if (invite.token == null) "초대 토큰은 발급할 때만 확인할 수 있어요." else "길게 눌러 토큰을 복사한 뒤 가족에게 전달해주세요.", 12)
        AText("만료 시각 · ${invite.expiry}", 12)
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

@Composable private fun Toggle(label: String, checked: Boolean, enabled: Boolean, change: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        AText(label, modifier = Modifier.weight(1f)); Switch(checked, change, enabled = enabled)
    }
}

@Composable private fun ConfirmAction(label: String, question: String, enabled: Boolean, action: () -> Unit) {
    var open by remember { mutableStateOf(false) }
    PrimaryButton(label, { open = true }, secondary = true, enabled = enabled)
    if (open) ConfirmDialog(question, "확인하면 변경 사항을 서버에 반영해요.", label, { open = false; action() }, { open = false })
}

@Composable private fun LogoutButton(vm: HostedAccountModel) {
    ConfirmAction("로그아웃", "이 기기에서 로그아웃할까요?", !vm.state.collectAsStateWithLifecycle().value.busy, vm::logout)
}
