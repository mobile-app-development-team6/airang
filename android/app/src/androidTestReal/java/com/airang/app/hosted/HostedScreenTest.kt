package com.airang.app.hosted

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.MainActivity
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test

class HostedScreenTest {
    @get:Rule val compose = createEmptyComposeRule()

    private fun waitFor(text: String) {
        compose.waitUntil(100_000) { compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty() }
    }

    private fun click(text: String) {
        waitFor(text)
        compose.onNodeWithText(text).performScrollTo().performClick()
    }

    private fun input(label: String, value: String) {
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
            ActivityScenario.launch(MainActivity::class.java).use {
                click("회원가입")
                input("이메일", person.email)
                input("닉네임", "화면검증")
                input("비밀번호", person.password)
                input("비밀번호 확인", person.password)
                compose.onNode(isToggleable()).performScrollTo().performClick()
                submitted = true
                click("계정 만들기")
                click("새 가족 만들기")
                input("가족 이름", "화면검증 가족")
                click("가족 만들기")
                waitFor("화면검증 가족")
                assertTrue(vault.load() != null)
            }
            ActivityScenario.launch(MainActivity::class.java).use {
                waitFor("화면검증 가족")
                click("내 프로필")
                input("닉네임", "보호자 수정")
                click("프로필 저장")
                waitFor("보호자 수정님, 반가워요")
                click("로그아웃")
                compose.onNode(hasText("로그아웃") and hasAnyAncestor(isDialog())).performClick()
                waitFor("회원가입")
                assertFalse(vault.load() != null)
            }
        } finally {
            if (submitted) runBlocking { person.cleanup() }
        }
    }
}
