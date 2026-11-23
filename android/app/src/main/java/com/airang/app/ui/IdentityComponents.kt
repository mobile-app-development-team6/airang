@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)

package com.airang.app.ui

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import com.airang.app.domain.*
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId


@Composable internal fun IdentityFrame(screen: IdentityScreen, mode: String?, enabled: Boolean, onBack: () -> Unit,
    onDebug: (() -> Unit)? = null, footer: @Composable () -> Unit = {}, content: @Composable () -> Unit) {
    Box(Modifier.fillMaxSize().background(AirangColors.Surface).windowInsetsPadding(WindowInsets.safeDrawing).imePadding(), contentAlignment = Alignment.TopCenter) {
        Column(Modifier.widthIn(max = 600.dp).fillMaxSize().background(AirangColors.Canvas).testTag("screen_${screen.specId}")) {
            Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).background(AirangColors.TopBar).padding(horizontal = if (screen == IdentityScreen.START) 20.dp else 8.dp), verticalAlignment = Alignment.CenterVertically) {
                if (screen != IdentityScreen.START) IconButton(onClick = onBack, enabled = enabled, modifier = Modifier.testTag("identity_back")) {
                    SvgAsset("pl01_icon_back", 24.dp, description = "뒤로")
                }
                AText(screen.title, 18, true, modifier = Modifier.weight(1f).then(if (onDebug == null) Modifier else Modifier.combinedClickable(onClick = {}, onLongClick = onDebug)))
                if (mode != null) AText(mode, 10, color = AirangColors.Muted, modifier = Modifier.padding(end = 12.dp))
            }
            RevealViewport(Modifier.weight(1f).fillMaxWidth().background(AirangColors.Background)) {
                key(screen) {
                    Column(Modifier.fillMaxSize().screenEntrance(screen).verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).padding(top = 12.dp, bottom = 24.dp),
                        verticalArrangement = Arrangement.spacedBy(if (screen == IdentityScreen.FAMILY) 12.dp else 16.dp)) {
                        content()
                    }
                }
            }
            footer()
        }
    }
}

@Composable internal fun WelcomeArtwork() {
    Feature("아이와 나, 더 가까워지는 하루", "함께 놀고, 목소리를 나누고,\n작은 순간을 가족의 기억으로 담아요.", "smile", 128.dp, assetFile = "auth_smile_128")
    ContentRow("짧아도 충분한 함께 놀이", "지금 우리에게 맞는 활동을 찾아요.", "2–6세 아이와 보호자를 위한 AIRANG", "play")
}

@Composable internal fun ResetArtwork() {
    Feature("다시 만날 준비를 해요", "가입한 이메일로\n비밀번호 재설정 안내를 보내드려요.", "record", 96.dp, assetFile = "auth_record_96")
}

@Composable internal fun ConnectArtwork() {
    Intro("같이 돌보는 가족을\n연결해요", "새로 시작하거나, 초대받은 가족에 참여해요.")
    Feature("우리 가족의 공간", "아이의 하루와 함께한 기억을 나눠요.", "smile", 72.dp, assetFile = "auth_smile_72")
}

@Composable internal fun FamilyInviteIntro() {
    Intro("가족을 초대해요", "함께 돌볼 분에게 코드를 전해주세요.")
}

@Composable internal fun SuppliesIntro(editing: Boolean) {
    Intro("집에 있는 것으로\n가볍게 시작해요", "가능한 놀이를 고르는 데 참고할게요.", if (editing) null else "우리 가족 설정  2 / 3")
}

@Composable internal fun IdentityEmail(label: String, value: String, onChange: (String) -> Unit, helper: String, enabled: Boolean, tag: String, error: String? = null) {
    val invalid = value.isNotEmpty() && !IdentityRules.validEmail(value)
    AirangField(label, value, onChange, error ?: if (invalid) "이메일 형식을 확인해주세요." else helper,
        enabled = enabled, error = invalid || error != null, tag = tag, singleLine = true, keyboardType = KeyboardType.Email, placeholder = "caregiver@example.com")
}

@Composable internal fun IdentityPassword(label: String, value: String, onChange: (String) -> Unit, enabled: Boolean, tag: String, error: String? = null, original: String? = null) {
    var shown by remember { mutableStateOf(false) }
    val confirmation = original != null
    val mismatch = confirmation && value.isNotEmpty() && value != original
    val invalid = !confirmation && value.isNotEmpty() && !IdentityRules.validPassword(value)
    AirangField(label, value, onChange, when { error != null -> error; mismatch -> "비밀번호가 일치하지 않아요."; invalid -> "비밀번호는 ${IdentityRules.passwordRange}로 입력해주세요."; else -> if (confirmation) "비밀번호를 한 번 더 입력해주세요." else "${IdentityRules.passwordRange}로 입력해주세요." },
        enabled = enabled, error = mismatch || invalid || error != null, tag = tag, singleLine = true, keyboardType = KeyboardType.Password,
        placeholder = if (confirmation) "한 번 더 입력해주세요" else "비밀번호 입력", transformation = if (shown) VisualTransformation.None else PasswordVisualTransformation(),
        trailing = { TextButton(onClick = { shown = !shown }, enabled = enabled, modifier = Modifier.semantics { contentDescription = if (shown) "$label 숨기기" else "$label 표시" }) { AText(if (shown) "숨김" else "표시", 11, color = AirangColors.Primary) } })
}

@Composable internal fun Consent(label: String, checked: Boolean, enabled: Boolean, tag: String, toggle: () -> Unit, document: (() -> Unit)? = null) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).heightIn(min = 48.dp).toggleable(checked, enabled, Role.Checkbox) { toggle() }.testTag(tag), verticalAlignment = Alignment.CenterVertically) {
            Checkbox(checked, onCheckedChange = null, enabled = enabled, modifier = Modifier.padding(end = 8.dp))
            AText(label, 12, color = AirangColors.Secondary, modifier = Modifier.weight(1f))
        }
        document?.let { IconButton(onClick = it, enabled = enabled, modifier = Modifier.semantics { contentDescription = "$label 문서 보기" }) { AText("›", 20) } }
    }
}


@Composable internal fun ChildIdentityFields(
    name: String, month: String, day: Int?, enabled: Boolean, editing: Boolean,
    onName: (String) -> Unit, onBirth: (LocalDate) -> Unit,
) {
    val today = LocalDate.now(ZoneId.of("Asia/Seoul"))
    val birth = IdentityRules.birth(month)
    Intro("아이를 알려주세요", "연령에 맞는 놀이와 이야기를 찾아드려요.", if (editing) null else "우리 가족 설정  1 / 3")
    Feature(if (name.isBlank()) "아이의 하루를 함께해요" else "${name.trim()}의 하루를 함께해요",
        "사진은 나중에 추가해도 괜찮아요.", "smile", 64.dp, assetFile = "auth_smile_64")
    AirangField("아이 이름 / 별명", name, { if (it.length <= 40) onName(it) }, "가족 안에서 보여요.",
        enabled = enabled, tag = "child_name", singleLine = true, keyboardType = KeyboardType.Text, placeholder = "아이 이름 또는 별명")
    val focus = androidx.compose.ui.platform.LocalFocusManager.current
    var open by rememberSaveable { mutableStateOf(false) }
    AText("생년월일", 14, true)
    val label = birth?.let { "${it.year}년 ${it.monthValue}월" + (day?.let { d -> " ${d}일" } ?: "") }
    OutlinedButton(onClick = { focus.clearFocus(); open = true }, enabled = enabled,
        modifier = Modifier.fillMaxWidth().testTag("child_birth"), shape = RoundedCornerShape(12.dp)) {
        AText(label ?: "생년월일 선택", modifier = Modifier.padding(6.dp))
    }
    if (open) {
        val initial = birth?.atDay((day ?: 1).coerceIn(1, birth.lengthOfMonth())) ?: today.minusYears(4)
        var year by rememberSaveable { mutableIntStateOf(initial.year) }
        var monthNumber by rememberSaveable { mutableIntStateOf(initial.monthValue) }
        var dayNumber by rememberSaveable { mutableIntStateOf(initial.dayOfMonth) }
        val lastMonth = if (year == today.year) today.monthValue else 12
        val selectedMonth = monthNumber.coerceAtMost(lastMonth)
        val lastDay = if (year == today.year && selectedMonth == today.monthValue) today.dayOfMonth
            else YearMonth.of(year, selectedMonth).lengthOfMonth()
        val selectedDay = dayNumber.coerceAtMost(lastDay)
        AirangDialog("생년월일 선택", { open = false }, titleSize = 18, confirm = {
            DialogButton("선택 완료", { onBirth(LocalDate.of(year, selectedMonth, selectedDay)); open = false }, primary = true)
        }, dismiss = { DialogButton("취소", { open = false }) }) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                BirthChoice("년", year, today.year downTo minOf(1900, initial.year)) { year = it }
                BirthChoice("월", selectedMonth, 1..lastMonth) { monthNumber = it }
                BirthChoice("일", selectedDay, 1..lastDay) { dayNumber = it }
            }
        }
    }
}

@Composable private fun BirthChoice(unit: String, value: Int, choices: IntProgression, select: (Int) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        // Shaped like the app's fields: the same radius, hairline and surface, with the drawn arrow instead of a glyph.
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(12.dp)).background(AirangColors.Surface)
            .border(1.dp, AirangColors.Line, RoundedCornerShape(12.dp)).clickable(role = Role.DropdownList) { expanded = true }
            .padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            AText("${value}${unit}", 14, modifier = Modifier.weight(1f))
            SvgAsset("pl02_icon_down", 14.dp)
        }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }, containerColor = AirangColors.Surface) {
            choices.forEach { number ->
                DropdownMenuItem(text = { AText("${number}${unit}") }, onClick = { select(number); expanded = false })
            }
        }
    }
}

@Composable internal fun AuthIntro(signup: Boolean) {
    if (signup) Intro("우리 가족의 첫걸음", "보호자 계정으로 시작해주세요.")
    else Intro("다시 만나 반가워요", "우리 가족의 하루를 이어가요.")
}

@Composable internal fun FamilyIntro(name: String) {
    Intro("함께 돌보는 사람들", "서로 다른 하루를, 하나의 가족으로.", name)
}

@Composable internal fun SupplyChoices(selected: Set<String>, enabled: Boolean, toggle: (String) -> Unit) {
    IdentityRules.supplyGroups.forEach { (group, options) ->
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            AText(group, 14, true)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                options.forEach { option ->
                    val checked = option in selected
                    Box(Modifier.weight(1f).heightIn(min = 48.dp).clip(RoundedCornerShape(12.dp)).background(if (checked) AirangColors.Soft else AirangColors.Surface)
                        .toggleable(checked, enabled = enabled, role = Role.Checkbox) {
                            toggle(option)
                        }.testTag("supply_$option").padding(12.dp), contentAlignment = Alignment.Center) {
                        AText((if (checked) "✓ " else "") + option, 12, checked, if (checked) AirangColors.Primary else AirangColors.Secondary)
                    }
                }
            }
        }
    }
}

@Composable internal fun WelcomeFamilyArtwork() {
    Intro("함께하는 사람이\n더 많아질수록", "같이 돌보는 가족을 초대해보세요.", "우리 가족 설정  3 / 3")
    Feature("떨어져 있어도, 목소리는 가까이", "초대받은 가족도 자신의 목소리로\n아이에게 이야기를 들려줄 수 있어요.", "book", 88.dp, assetFile = "auth_book_88")
}
