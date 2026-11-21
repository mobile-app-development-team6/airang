package com.airang.app.hosted

import android.content.ActivityNotFoundException
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.airang.app.domain.IdentityRules
import com.airang.app.domain.IdentityScreen
import com.airang.app.ui.*
import kotlinx.coroutines.delay
import org.json.JSONArray

@Composable internal fun HostedAuthScreen(s: AccountUi, vm: HostedAccountModel) {
    val screen = when (s.form) {
        "signup", "googleConsent" -> IdentityScreen.SIGNUP
        "login" -> IdentityScreen.LOGIN
        "reset" -> IdentityScreen.RESET
        else -> IdentityScreen.START
    }
    val activity = checkNotNull(LocalActivity.current)
    val googleOnly = s.form == "googleConsent"
    val enabled = !s.busy
    var signupFromLogin by rememberSaveable { mutableStateOf(false) }
    val backToLogin = screen == IdentityScreen.RESET || (screen == IdentityScreen.SIGNUP && !googleOnly && signupFromLogin)
    val back = { vm.form(if (backToLogin) "login" else null) }
    fun openSignup() {
        signupFromLogin = screen == IdentityScreen.LOGIN
        vm.form("signup")
    }
    BackHandler(screen != IdentityScreen.START) { back() }
    var email by rememberSaveable { mutableStateOf("") }
    var name by rememberSaveable { mutableStateOf("") }
    var password by remember(s.form) { mutableStateOf("") }
    var confirmation by remember(s.form) { mutableStateOf("") }
    var adult by rememberSaveable(s.form) { mutableStateOf(false) }
    val documents = s.options?.optJSONArray("policies")?.rows().orEmpty()
    val versions = documents.map { it.getString("id") to it.getString("version") }
    var accepted by rememberSaveable(s.form, versions) { mutableStateOf(listOf<String>()) }
    val until = s.resetAllowedAt
    var now by remember(until) { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(until) {
        while (now < until) { delay(1000); now = System.currentTimeMillis() }
    }
    val policiesReady = documents.all { !it.getBoolean("required") || it.getString("id") in accepted }
    fun consents() = JSONArray(documents.map {
        json("policyId" to it.getString("id"), "version" to it.getString("version"), "accepted" to (it.getString("id") in accepted))
    })
    val registration = s.options?.optBoolean("registrationEnabled") == true
    val resetEnabled = s.options?.optBoolean("passwordResetEnabled") == true
    val signup = screen == IdentityScreen.SIGNUP
    val emailReady = IdentityRules.validEmail(email) && IdentityRules.validPassword(password)
    val signupReady = registration && adult && policiesReady
    val googleEnabled = s.options?.optBoolean("googleEnabled") == true
    val footerLabel = when (screen) {
        IdentityScreen.START -> "이메일로 로그인"
        IdentityScreen.RESET -> if (now < until) "${(until - now + 999) / 1000}초 후 다시 요청" else "재설정 메일 보내기"
        IdentityScreen.SIGNUP -> if (googleOnly) "동의하고 시작하기" else "계정 만들기"
        else -> "로그인"
    }
    val canSubmit = when (screen) {
        IdentityScreen.START -> true
        IdentityScreen.RESET -> resetEnabled && now >= until && IdentityRules.validEmail(email)
        IdentityScreen.SIGNUP -> signupReady && (googleOnly || (emailReady && name.isNotBlank() && password == confirmation))
        else -> emailReady
    }
    val signupHint = when {
        !signup -> null
        s.options == null -> null
        !registration -> "현재 신규 가입을 사용할 수 없어요."
        !googleOnly && !IdentityRules.validEmail(email) -> "가입에 사용할 이메일 주소를 확인해주세요."
        !googleOnly && name.isBlank() -> "가족에게 보일 닉네임을 입력해주세요."
        !googleOnly && !IdentityRules.validPassword(password) -> "비밀번호를 ${IdentityRules.passwordRange}로 입력해주세요."
        !googleOnly && password != confirmation -> "두 비밀번호가 같은지 확인해주세요."
        !adult -> "성인 보호자 확인을 완료해주세요."
        !policiesReady -> "필수 문서를 확인하고 동의해주세요."
        else -> null
    }
    IdentityFrame(screen, null, enabled, back, footer = {
        // First screen: the introduction comes first and the ways in stay at the bottom, where the thumb is.
        if (screen == IdentityScreen.START) Column(Modifier.fillMaxWidth().background(Color.White).padding(horizontal = 24.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PrimaryButton("이메일로 로그인", { vm.form("login") }, enabled = enabled)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PrimaryButton("회원가입", ::openSignup, Modifier.weight(1f), enabled = enabled && registration, secondary = true)
                PrimaryButton("Google로 계속하기", { vm.google(activity) }, Modifier.weight(1f), enabled = enabled && googleEnabled,
                    secondary = true, loading = s.googleBusy)
            }
        }
        else Column(Modifier.fillMaxWidth().background(Color.White).padding(horizontal = 24.dp, vertical = 16.dp)) {
            val feedback = s.error.takeIf { s.googleError == null } ?: signupHint
            feedback?.let { AText(it, 12, modifier = Modifier.padding(bottom = 6.dp)) }
            PrimaryButton(footerLabel, {
                when (screen) {
                    IdentityScreen.START -> vm.form("login")
                    IdentityScreen.RESET -> vm.requestReset(email)
                    IdentityScreen.SIGNUP -> if (googleOnly) vm.completeGoogleSignup(consents())
                        else vm.authenticate(email, password, name, consents())
                    else -> vm.authenticate(email, password, null)
                }
            }, enabled = enabled && canSubmit, loading = s.busy && !s.googleBusy)
        }
    }) {
        when (screen) {
            IdentityScreen.START -> {
                WelcomeArtwork()
                s.error?.takeIf { s.googleError == null }?.let { Notice("확인해주세요", it) }
                s.message?.let { Notice("안내", it) }
                GoogleNotice(s)
                if (s.options != null) {
                    if (!googleEnabled) AText("이메일로 로그인할 수 있어요.", 14)
                    if (!registration) AText("지금은 기존 계정으로 로그인할 수 있어요.", 14)
                }
            }
            IdentityScreen.RESET -> {
                ResetArtwork()
                IdentityEmail("가입한 이메일", email, { email = it.take(254) }, "이메일 주소를 확인해주세요.", enabled, "이메일")
                if (s.options != null && !resetEnabled) Notice("재설정 메일을 준비 중이에요", "이메일 발송 설정이 완료되면 이용할 수 있어요.")
            }
            else -> {
                AuthIntro(signup)
                if (!googleOnly) {
                    IdentityEmail("이메일", email, { email = it.take(254) }, "로그인에 사용할 이메일을 입력해주세요.", enabled, "이메일")
                    if (signup) AirangField("닉네임", name, { name = it.take(80) }, "가족에게 보일 이름을 입력해주세요.", singleLine = true, enabled = enabled)
                    IdentityPassword("비밀번호", password, { password = it }, enabled, "비밀번호")
                    if (signup) IdentityPassword("비밀번호 확인", confirmation, { confirmation = it }, enabled, "비밀번호 확인", original = password)
                }
                if (signup) {
                    Consent("성인 보호자입니다. (필수)", adult, enabled, "consent_adult", { adult = !adult })
                    PolicyChoices(documents, accepted, enabled) { id -> accepted = if (id in accepted) accepted - id else accepted + id }
                    if (s.options != null && !registration) Notice("가입을 준비 중이에요", "현재는 기존 계정으로 로그인할 수 있어요.")
                }
            }
        }
        if (s.options == null) {
            if (vm.loadingOptions) AText("로그인 방법을 확인하고 있어요.", 14)
            else {
                Notice("로그인 방법을 확인하지 못했어요", "기존 이메일 계정으로 로그인하거나 연결 후 다시 확인해주세요.")
                PrimaryButton("로그인 방법 다시 확인", vm::refreshOptions, enabled = enabled, secondary = true)
            }
        }
        when (screen) {
            IdentityScreen.START -> Unit
            IdentityScreen.LOGIN -> Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                // Side routes read as links, so "로그인" below stays the one button on this screen.
                LinkButton("비밀번호를 잊으셨나요?", { vm.form("reset") }, enabled = enabled)
                LinkButton("회원가입", ::openSignup, enabled = enabled && registration)
            }
            else -> PrimaryButton(if (backToLogin) "로그인으로 돌아가기" else "시작 화면으로", back, enabled = enabled, secondary = true)
        }
        if (screen != IdentityScreen.START) {
            s.message?.let { Notice("안내", it) }
            GoogleNotice(s)
        }
    }
}

@Composable internal fun GoogleNotice(s: AccountUi) {
    val activity = checkNotNull(LocalActivity.current)
    s.googleError?.let { feedback ->
        if (feedback.canAddAccount) {
            var prompt by rememberSaveable { mutableStateOf(true) }
            var unavailable by rememberSaveable { mutableStateOf(false) }
            if (prompt) ConfirmDialog(
                title = "Google 계정을 추가할까요?",
                body = "이 기기에서 선택할 수 있는 Google 계정을 찾지 못했어요. 계정을 추가하고 AIRANG으로 돌아와 ‘Google로 계속하기’를 다시 눌러주세요.",
                confirmLabel = "Google 계정 추가",
                confirm = {
                    prompt = false
                    try {
                        activity.startActivity(addGoogleAccountIntent())
                    } catch (_: ActivityNotFoundException) {
                        unavailable = true
                    } catch (_: SecurityException) {
                        unavailable = true
                    }
                },
                cancel = { prompt = false },
            )
            if (unavailable) Notice("기기 설정을 확인해주세요", "기기 설정에서 Google 계정을 추가한 뒤 돌아와 주세요.")
        } else {
            Notice("Google 로그인 안내", feedback.message)
        }
    }
}
