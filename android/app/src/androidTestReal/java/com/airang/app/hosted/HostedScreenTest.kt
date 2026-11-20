package com.airang.app.hosted

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.MainActivity
import kotlinx.coroutines.runBlocking
import androidx.compose.ui.semantics.SemanticsActions
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test

class HostedScreenTest {
    @get:Rule val compose = createEmptyComposeRule()

    private lateinit var model: HostedAccountModel

    private fun waitFor(text: String) {
        try {
            compose.waitUntil(100_000) {
                val state = model.state.value
                check(state.error == null) { "화면 오류 ($text, ${state.form}): ${state.error}" }
                compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
            }
        } catch (timeout: ComposeTimeoutException) {
            val state = model.state.value
            throw AssertionError("화면 대기 시간 초과 ($text, ${state.form}, busy=${state.busy})", timeout)
        }
    }

    private fun click(text: String) {
        waitFor(text)
        val node = compose.onNode(hasText(text) and hasClickAction())
        if (compose.onAllNodes(hasText(text) and hasClickAction() and hasAnyAncestor(hasScrollAction())).fetchSemanticsNodes().isNotEmpty()) node.performScrollTo()
        compose.waitUntil(30_000) { compose.onAllNodes(hasText(text) and hasClickAction() and isEnabled()).fetchSemanticsNodes().isNotEmpty() }
        node.performSemanticsAction(SemanticsActions.OnClick)
    }

    private fun openMyTab() {
        val tab = hasTestTag("tab_마이") and isEnabled()
        compose.waitUntil(90_000) { compose.onAllNodes(tab).fetchSemanticsNodes().isNotEmpty() }
        compose.onNode(tab).performClick()
    }

    private fun input(label: String, value: String) {
        compose.waitUntil(30_000) { compose.onAllNodes(hasTestTag(label) and isEnabled()).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag(label).performScrollTo().performTextReplacement(value)
    }

    @Test fun signUpCreateFamilyAndRestoreAfterRelaunch() {
        assumeTrue(InstrumentationRegistry.getArguments().getString("hostedWrites") == "true")
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val vault = SessionVault(context)
        assumeTrue("Use a dedicated signed-out test device", vault.load() == null)
        val person = DeploymentAccount()
        var submitted = false
        try {
            ActivityScenario.launch(MainActivity::class.java).use { scenario ->
                scenario.onActivity { model = androidx.lifecycle.ViewModelProvider(it)[HostedAccountModel::class.java] }
                click("이메일로 시작하기")
                click("회원가입")
                input("이메일", "invalid")
                waitFor("이메일 형식을 확인해주세요.")
                input("이메일", person.email)
                input("닉네임", "화면검증")
                input("비밀번호", person.password)
                input("비밀번호 확인", person.password)
                compose.onAllNodes(isToggleable()).fetchSemanticsNodes().indices.forEach { i ->
                    compose.onAllNodes(isToggleable())[i].performScrollTo().performClick()
                }
                submitted = true
                click("계정 만들기")
                click("새 가족 만들기")
                input("가족 이름", "화면검증 가족")
                click("가족 만들기")
                waitFor("아이 이름 / 별명")
                input("child_name", "하루")
                compose.onNodeWithTag("child_name").performClick()
                InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_M)
                waitFor("하루m")
                compose.onNodeWithTag("child_birth").performScrollTo().performClick()
                compose.onNodeWithText("선택 완료").performClick()
                click("저장하고 다음")
                click("지금은 건너뛰기")
                click("AIRANG 시작하기")
                waitFor("하루m와 함께하는 오늘")
                waitFor("화면검증 가족")
                assertTrue(vault.load() != null)
            }
            ActivityScenario.launch(MainActivity::class.java).use { scenario ->
                scenario.onActivity { model = androidx.lifecycle.ViewModelProvider(it)[HostedAccountModel::class.java] }
                waitFor("화면검증 가족")
                openMyTab()
                click("내 프로필")
                input("닉네임", "보호자 수정")
                click("프로필 저장")
                waitFor("보호자 수정")
                click("로그아웃")
                compose.onNode(hasText("로그아웃") and hasAnyAncestor(isDialog())).performClick()
                click("이메일로 시작하기")
                input("이메일", person.email)
                input("비밀번호", person.password)
                compose.onNode(hasText("로그인") and hasClickAction()).performClick()
                waitFor("하루m와 함께하는 오늘")
                openMyTab()
                waitFor("보호자 수정")
                assertTrue(vault.load() != null)
                click("로그아웃")
                compose.onNode(hasText("로그아웃") and hasAnyAncestor(isDialog())).performClick()
                waitFor("이메일로 시작하기")
                org.junit.Assert.assertNull(vault.load())
            }
        } finally {
            if (submitted) runBlocking { person.cleanup() }
        }
    }
}
