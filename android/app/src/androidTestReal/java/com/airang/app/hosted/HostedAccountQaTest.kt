package com.airang.app.hosted

import android.app.Application
import android.graphics.drawable.AdaptiveIconDrawable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.ui.AirangColors
import com.airang.app.ui.AirangTheme
import kotlinx.coroutines.runBlocking
import java.io.IOException
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class HostedAccountQaTest {
    @get:Rule val compose = createComposeRule()
    private val app = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as Application
    private val sessions = MemorySessions()
    private val user = "account-qa-" + java.util.UUID.randomUUID()
    private var options = json("googleEnabled" to true, "googleClientId" to "client", "registrationEnabled" to true,
        "passwordResetEnabled" to true, "policies" to JSONArray())
    private var calls = 0

    private fun model(withFamily: Boolean = false, offlineProfile: Boolean = false, handler: (String, String, JSONObject?) -> String): HostedAccountModel {
        val api = HostedApi(Transport { method, path, body, _ ->
            when (path) {
                "auth/options" -> options.toString()
                "auth/google/challenges" -> json("nonce" to "nonce", "id" to "challenge").toString()
                "users/me/profile" -> if (offlineProfile) throw IOException("offline") else json("id" to user, "displayName" to "보호자", "email" to "qa@example.test").toString()
                "users/me/settings" -> json("notificationsEnabled" to true, "weeklyReportEnabled" to true, "locale" to "ko").toString()
                "users/me/auth-methods" -> json("passwordEnabled" to true, "googleLinked" to false).toString()
                "families" -> if (withFamily) JSONArray().put(json("id" to "a", "name" to "가족", "role" to "owner")).toString() else "[]"
                "families/a" -> json("members" to JSONArray()).toString()
                "families/a/children", "families/a/supplies" -> "[]"
                else -> handler(method, path, body)
            }
        }, sessions)
        val vm = compose.runOnUiThread { HostedAccountModel(app, SessionVault(app), api) { _, _, _ ->
            calls++
            throw ApiError(400, "GOOGLE_CANCELLED")
        } }
        compose.waitUntil(10_000) {
            val state = vm.state.value
            (!state.needsLoad || (offlineProfile && state.error != null)) && !state.busy && state.options != null
        }
        return vm
    }

    @Test fun largeTypeWelcomeOffersGoogleEmailAndSignupAsIndependentActions() {
        val vm = model { _, path, _ -> error(path) }
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) {
                Box(Modifier.width(320.dp)) { AirangTheme { HostedAccountApp(vm) } }
            }
        }
        compose.onNodeWithText("Google로 계속하기").assertIsDisplayed().performClick()
        compose.waitUntil { calls == 1 && !vm.state.value.busy }
        compose.onNodeWithTag("이메일").assertDoesNotExist()
        compose.onNodeWithText("이메일로 로그인").assertIsDisplayed().performClick()
        compose.onNodeWithTag("이메일").assertExists()
        compose.onNodeWithTag("비밀번호").assertExists()
        compose.onNodeWithTag("identity_back").performClick()
        compose.onNodeWithText("회원가입").assertIsDisplayed().performClick()
        compose.onNodeWithTag("닉네임").assertExists()
    }

    @Test fun existingEmailLoginIsAvailableWhenRegistrationAndGoogleAreDisabled() {
        options.put("registrationEnabled", false).put("googleEnabled", false)
        val vm = model { _, path, _ -> error(path) }
        compose.setContent { AirangTheme { HostedAccountApp(vm) } }
        compose.onNodeWithText("Google로 계속하기").assertIsNotEnabled()
        compose.onNodeWithText("회원가입").assertIsNotEnabled()
        compose.onNodeWithText("이메일로 로그인").assertIsEnabled().performClick()
        compose.onNodeWithTag("비밀번호").assertExists()
    }

    @Test fun resetCanRetryOfflineFailureAndHonorsServerCooldown() {
        var attempts = 0
        val vm = model { _, path, _ ->
            assertEquals("auth/password-reset/requests", path)
            if (++attempts == 1) throw IOException("offline")
            throw ApiError(429, "RATE_LIMITED", 19)
        }
        fun send() = compose.runOnUiThread { vm.requestReset("qa@example.test") }
        send()
        compose.waitUntil { vm.state.value.error != null && !vm.state.value.busy }
        assertEquals(0L, vm.state.value.resetAllowedAt)
        val before = System.currentTimeMillis()
        send()
        compose.waitUntil { !vm.state.value.busy && vm.state.value.resetAllowedAt > before }
        assertTrue(vm.state.value.resetAllowedAt >= before + 19_000)
        send()
        compose.waitUntil { !vm.state.value.busy }
        assertEquals(2, attempts)
    }

    @Test fun offlineLogoutClearsTheStoredSessionBeforeRevocationAndReopen() {
        sessions.save(Tokens("old", "refresh", Long.MAX_VALUE))
        val vm = model { _, path, _ ->
            assertEquals("auth/logout", path)
            assertNull(sessions.load())
            throw IOException("offline")
        }
        compose.runOnUiThread { vm.logout() }
        compose.waitUntil { !vm.state.value.signedIn && !vm.state.value.busy }
        assertNull(vm.state.value.data)
        assertNull(vm.desk)
        val reopened = model { _, path, _ -> error(path) }
        assertFalse(reopened.state.value.signedIn)
    }

    @Test fun offlineLogoutAfterRelaunchClearsOnlyTheStoredSessionsVoiceDraft() {
        sessions.save(Tokens("old", "refresh", Long.MAX_VALUE))
        model { _, path, _ -> error(path) }
        val otherUser = requestKey()
        fun drafts(owner: String) = StoryCaptureStore(app, owner, "family")
        val sample = StoryWav.encode(ByteArray(StoryWav.rate * 2))
        try {
            runBlocking {
                drafts(user).save("voice", sample, false)
                drafts(otherUser).save("voice", sample, false)
            }
            val offline = model(offlineProfile = true) { _, path, _ ->
                assertEquals("auth/logout", path)
                throw IOException("offline")
            }
            assertTrue(offline.state.value.signedIn)
            assertNull(offline.state.value.data)
            compose.runOnUiThread { offline.logout() }
            compose.waitUntil { !offline.state.value.signedIn && !offline.state.value.busy }
            assertNull(sessions.load())
            runBlocking {
                assertNull(drafts(user).read("voice"))
                assertArrayEquals(sample, drafts(otherUser).read("voice")?.bytes)
            }
        } finally {
            StoryCaptureStore.clearUser(app, user)
            StoryCaptureStore.clearUser(app, otherUser)
        }
    }

    @Test fun consentEditorSavesLatestDecisionForEachCurrentVersion() {
        fun doc(id: String, required: Boolean) = json("id" to id, "version" to "2", "required" to required,
            "title" to id, "url" to "https://example.test/policy")
        fun row(id: String, v: String, accepted: Boolean) = json("policyId" to id, "version" to v,
            "accepted" to accepted, "recordedAt" to "2026-10-01T00:00:00Z")
        options.put("policies", JSONArray(listOf(doc("terms", true), doc("letters", false), doc("news", false))))
        val history = JSONArray(listOf(row("terms", "2", true), row("letters", "2", false),
            row("letters", "2", true), row("news", "1", true)))
        sessions.save(Tokens("old", "refresh", Long.MAX_VALUE))
        var submitted: List<JSONObject>? = null
        val vm = model { method, path, body ->
            assertEquals("users/me/consents", path)
            if (method == "POST") submitted = body!!.getJSONArray("consents").rows()
            json("items" to history).toString()
        }
        compose.runOnUiThread { vm.policies() }
        compose.waitUntil { vm.state.value.form == "consents" && !vm.state.value.busy }
        compose.setContent { AirangTheme { HostedAccountApp(vm) } }
        compose.onNodeWithTag("policy_letters").assertIsOn()
        compose.onNodeWithTag("policy_news").assertIsOff().performScrollTo().performClick()
        compose.onNodeWithText("현재 문서 동의 저장").performScrollTo().performClick()
        compose.waitUntil { vm.state.value.message != null && !vm.state.value.busy }
        assertEquals(mapOf("terms" to true, "letters" to true, "news" to true),
            checkNotNull(submitted).associate { it.getString("policyId") to it.getBoolean("accepted") })
    }

    @Test fun usedInviteDisablesSharingAndCanBeReissuedWithoutSavingItsToken() {
        sessions.save(Tokens("old", "refresh", Long.MAX_VALUE))
        var issues = 0
        var used = false
        val requests = mutableListOf<String>()
        val vm = model(withFamily = true) { method, path, body ->
            when (path) {
                "families/a/invites" -> {
                    issues++
                    requests += "create " + body!!.getString("role")
                    json("id" to "invite$issues", "token" to "token$issues",
                        "expiresAt" to java.time.Instant.now().plusSeconds(3600).toString()).toString()
                }
                "invites/preview" -> {
                    if (used && body!!.getString("token") == "token1") throw ApiError(404, "NOT_FOUND")
                    "{}"
                }
                "families/a/invites/invite1" -> { requests += method; "{}" }
                else -> error(path)
            }
        }
        compose.runOnUiThread { vm.invite("owner") }
        compose.waitUntil { vm.state.value.form == "invite" && !vm.state.value.busy }
        compose.setContent { AirangTheme { HostedAccountApp(vm) } }
        compose.onNodeWithText("초대 공유").assertExists()
        compose.runOnUiThread { used = true }
        compose.onNodeWithText("초대 상태 확인").performScrollTo().performClick()
        compose.waitUntil { compose.onAllNodesWithText("초대 공유").fetchSemanticsNodes().isEmpty() }
        compose.onNodeWithText("새 초대 발급").performScrollTo().performClick()
        compose.onNode(hasText("새 초대 발급") and hasAnyAncestor(isDialog())).performClick()
        compose.waitUntil { vm.state.value.data?.selected?.invite?.token == "token2" && !vm.state.value.busy }
        assertEquals(listOf("create owner", "DELETE", "create member"), requests)
        val reopened = model(withFamily = true) { _, path, _ -> error(path) }
        val invite = checkNotNull(reopened.state.value.data?.selected?.invite)
        assertEquals("invite2", invite.id)
        assertNull(invite.token)
    }

    @Test fun smallTextContrastAndApplicationLauncherIcon() {
        for (text in listOf(AirangColors.Muted, AirangColors.Primary, AirangColors.Secondary, AirangColors.Green)) {
            for (background in listOf(Color.White, AirangColors.Canvas, AirangColors.Soft)) {
                assertTrue("Contrast too low for $text on $background",
                    (background.luminance() + .05f) / (text.luminance() + .05f) >= 4.5f)
            }
        }
        assertTrue(app.applicationInfo.icon != 0)
        assertTrue(app.getDrawable(app.applicationInfo.icon) is AdaptiveIconDrawable)
    }
}
