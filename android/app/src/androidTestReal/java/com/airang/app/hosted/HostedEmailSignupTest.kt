package com.airang.app.hosted

import android.app.Application
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.ui.AirangTheme
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList

class HostedEmailSignupTest {
    @get:Rule val compose = createComposeRule()

    @Test fun emptyPoliciesAllowEightCharacterEmailSignupAndEnforceLengthBounds() {
        val app = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as Application
        val registrations = CopyOnWriteArrayList<JSONObject>()
        val email = "signup@example.test"
        val name = "보호자"
        val api = HostedApi(Transport { method, path, body, _ ->
            when (path) {
                "auth/options" -> json("registrationEnabled" to true, "policies" to JSONArray()).toString()
                "auth/register" -> {
                    check(method == "POST")
                    registrations.add(checkNotNull(body))
                    json("accessToken" to "access", "refreshToken" to "refresh", "expiresIn" to 900).toString()
                }
                "users/me/profile" -> json("id" to "signup-test", "email" to email, "displayName" to name).toString()
                "users/me/settings" -> json("notificationsEnabled" to false, "weeklyReportEnabled" to false, "locale" to "ko").toString()
                "users/me/auth-methods" -> json("passwordEnabled" to true, "googleLinked" to false).toString()
                "families" -> "[]"
                else -> error("Unexpected request $method $path")
            }
        }, MemorySessions())
        val vm = compose.runOnUiThread {
            HostedAccountModel(app, SessionVault(app), api) { _, _, _ -> error("Unexpected Google login") }
        }
        compose.waitUntil(10_000) { vm.state.value.options != null && !vm.state.value.needsLoad && !vm.state.value.busy }
        compose.setContent { AirangTheme { HostedAccountApp(vm) } }
        compose.onNodeWithText("회원가입").performClick()
        fun input(field: String, value: String) {
            compose.onNodeWithTag(field).performScrollTo().performTextReplacement(value)
        }
        fun password(value: String) {
            input("비밀번호", value)
            input("비밀번호 확인", value)
        }
        input("이메일", email)
        input("닉네임", name)
        compose.onAllNodes(isToggleable()).assertCountEquals(1)
        compose.onNodeWithTag("consent_adult").performScrollTo().performClick()
        val submit = compose.onNode(hasText("계정 만들기") and hasClickAction())
        password("a".repeat(7))
        submit.assertIsNotEnabled()
        password("a".repeat(128))
        submit.assertIsEnabled()
        password("a".repeat(129))
        submit.assertIsNotEnabled()
        assertTrue(registrations.isEmpty())

        val minimum = "aaaaaaaa"
        password(minimum)
        submit.assertIsEnabled().performClick()
        compose.waitUntil(10_000) { vm.state.value.signedIn && vm.state.value.data != null && !vm.state.value.busy }
        val sent = registrations.single()
        assertEquals(email, sent.getString("email"))
        assertEquals(name, sent.getString("displayName"))
        assertEquals(minimum, sent.getString("password"))
        assertEquals(0, sent.getJSONArray("consents").length())
    }
}
