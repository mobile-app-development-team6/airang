package com.airang.app.hosted

import android.app.Application
import android.graphics.drawable.AdaptiveIconDrawable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.ui.DarkPalette
import com.airang.app.ui.LightPalette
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
    private var options = json("googleEnabled" to true, "registrationEnabled" to true,
        "passwordResetEnabled" to true, "policies" to JSONArray())
    private val browserUrls = java.util.concurrent.CopyOnWriteArrayList<String>()
    private val optionReads = java.util.concurrent.atomic.AtomicInteger()

    private fun model(withFamily: Boolean = false, offlineProfile: Boolean = false, handler: (String, String, JSONObject?) -> String): HostedAccountModel {
        val api = HostedApi(Transport { method, path, body, _ ->
            when (path) {
                "auth/options" -> { optionReads.incrementAndGet(); options.toString() }
                "users/me/profile" -> if (offlineProfile) throw IOException("offline") else json("id" to user, "displayName" to "보호자", "email" to "qa@example.test").toString()
                "users/me/settings" -> json("notificationsEnabled" to true, "weeklyReportEnabled" to true, "locale" to "ko").toString()
                "users/me/auth-methods" -> json("passwordEnabled" to true, "googleLinked" to false).toString()
                "families" -> if (withFamily) JSONArray().put(json("id" to "a", "name" to "가족", "role" to "owner")).toString() else "[]"
                "families/a" -> json("members" to JSONArray()).toString()
                "families/a/children", "families/a/supplies" -> "[]"
                else -> handler(method, path, body)
            }
        }, sessions)
        val vm = compose.runOnUiThread { HostedAccountModel(app, SessionVault(app), api) { _, url -> browserUrls += url } }
        compose.waitUntil(10_000) {
            val state = vm.state.value
            (!state.needsLoad || (offlineProfile && state.error != null)) && !state.busy && state.options != null
        }
        return vm
    }

    @Test fun largeTypeWelcomeOffersGoogleEmailAndSignupAsIndependentActions() {
        val browserUrl = "https://accounts.google.com/o/oauth2/v2/auth?client_id=fixture"
        var browserState = ""
        val vm = model { method, path, body ->
            check(method == "POST" && path == "auth/google/browser/start")
            browserState = checkNotNull(body).getString("appState")
            json("authorizationUrl" to browserUrl).toString()
        }
        compose.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) {
                Box(Modifier.width(320.dp)) { AirangTheme { HostedAccountApp(vm) } }
            }
        }
        compose.onNodeWithText("Google로 계속하기").assertIsDisplayed().performClick()
        compose.waitUntil { browserUrls.isNotEmpty() && !vm.state.value.busy }
        assertEquals(listOf(browserUrl), browserUrls)
        compose.runOnUiThread { vm.onGoogleBrowserReturn(GoogleBrowserReturn(browserState, null, "access_denied")) }
        compose.waitUntil { compose.onAllNodesWithText("Google 로그인을 취소했어요.").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("이메일").assertDoesNotExist()
        compose.onNodeWithText("이메일로 로그인").assertIsDisplayed().performClick()
        compose.onNodeWithTag("이메일").assertExists()
        compose.onNodeWithTag("비밀번호").assertExists()
        compose.onNodeWithTag("identity_back").performClick()
        compose.onNodeWithText("회원가입").assertIsDisplayed().performClick()
        compose.onNodeWithTag("닉네임").assertExists()
    }

    @Test fun emailSignupUsesOneBackActionAndReturnsToItsEntryScreen() {
        val vm = model { _, path, _ -> error(path) }
        compose.setContent { AirangTheme { HostedAccountApp(vm) } }

        fun openSignupAndGoBack() {
            compose.onNodeWithText("회원가입").performClick()
            compose.onNodeWithTag("닉네임").assertExists()
            compose.onNodeWithText("시작 화면으로").assertDoesNotExist()
            compose.onNodeWithText("로그인으로 돌아가기").assertDoesNotExist()
            compose.onNodeWithTag("identity_back").assertIsDisplayed().performClick()
        }

        openSignupAndGoBack()
        compose.onNodeWithText("이메일로 로그인").assertIsDisplayed().performClick()
        openSignupAndGoBack()
        compose.onNodeWithText("비밀번호를 잊으셨나요?").assertExists()
        compose.onNodeWithTag("닉네임").assertDoesNotExist()
    }

    @Test fun serverWithoutBrowserLoginShowsFeedbackAndEmailWorks() {
        val vm = model { method, path, _ ->
            check(method == "POST" && path == "auth/google/browser/start")
            throw ApiError(404, "NOT_FOUND")
        }
        compose.setContent { AirangTheme { HostedAccountApp(vm) } }
        compose.onNodeWithText("Google로 계속하기").performClick()
        compose.waitUntil(10_000) { !vm.state.value.busy && vm.state.value.googleError != null }
        val message = checkNotNull(vm.state.value.googleError)
        assertTrue(message.contains("이메일"))
        compose.onNodeWithText(message).assertExists()
        assertTrue(browserUrls.isEmpty())
        assertFalse(vm.state.value.signedIn)
        compose.onNodeWithText("이메일로 로그인").performClick()
        compose.onNodeWithTag("비밀번호").assertIsEnabled()
    }

    @Test fun existingEmailLoginIsAvailableWhenRegistrationAndGoogleAreDisabled() {
        options.put("registrationEnabled", false).put("googleBrowserEnabled", false)
        val vm = model { _, path, _ -> error(path) }
        compose.setContent { AirangTheme { HostedAccountApp(vm) } }
        compose.onNodeWithText("Google로 계속하기").assertIsNotEnabled()
        compose.onNodeWithText("회원가입").assertIsNotEnabled()
        compose.onNodeWithText("이메일로 로그인").assertIsEnabled().performClick()
        compose.onNodeWithTag("비밀번호").assertExists()
    }

    @Test fun optionsFailureCanRetryInsideResetWithoutLosingEmail() {
        var online = false
        val api = HostedApi(Transport { _, path, _, _ ->
            check(path == "auth/options")
            if (!online) throw IOException("offline")
            options.toString()
        }, sessions)
        val vm = compose.runOnUiThread { HostedAccountModel(app, SessionVault(app), api) { _, _ -> error("unused") } }
        compose.setContent { AirangTheme { HostedAccountApp(vm) } }
        compose.onNodeWithText("이메일로 로그인").performClick()
        compose.onNodeWithText("비밀번호를 잊으셨나요?").performScrollTo().performClick()
        compose.onNodeWithTag("이메일").performTextInput("qa@example.test")
        compose.onNodeWithText("재설정 메일을 준비 중이에요").assertDoesNotExist()
        compose.onNodeWithText("재설정 메일 보내기").assertIsNotEnabled()
        online = true
        compose.onNodeWithText("로그인 방법 다시 확인").performScrollTo().performClick()
        compose.waitUntil { vm.state.value.options != null }
        compose.onNodeWithText("재설정 메일 보내기").assertIsEnabled()
        compose.onNodeWithTag("이메일").assertTextContains("qa@example.test")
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

    @Test fun consentVersionChangeRequiresFreshConsentAndKeepsUnchangedOptionalChoice() {
        fun docs(version: String) = JSONArray(listOf(
            json("id" to "terms", "version" to version, "required" to true, "title" to "약관 $version", "url" to "https://example.test/terms"),
            json("id" to "marketing", "version" to "1", "required" to false, "title" to "소식", "url" to "https://example.test/news")))
        sessions.save(Tokens("old", "refresh", Long.MAX_VALUE))
        options.put("policies", docs("1"))
        val submitted = mutableListOf<List<JSONObject>>()
        val vm = model { method, path, body ->
            assertEquals("users/me/consents", path)
            if (method == "POST") {
                submitted += checkNotNull(body).getJSONArray("consents").rows()
                if (submitted.size == 1) {
                    options.put("policies", docs("3"))
                    throw ApiError(400, "POLICY_CONSENT_REQUIRED")
                }
            }
            """{"items":[]}"""
        }
        options.put("policies", docs("2"))
        compose.runOnUiThread { vm.policies() }
        compose.waitUntil { vm.state.value.form == "consents" && !vm.state.value.busy }
        compose.setContent { AirangTheme { HostedAccountApp(vm) } }
        compose.onNodeWithTag("policy_terms").assertIsOff().performScrollTo().performClick()
        compose.onNodeWithTag("policy_marketing").assertIsOff().performScrollTo().performClick()
        compose.onNodeWithText("현재 문서 동의 저장").performScrollTo().performClick()
        compose.waitUntil { vm.state.value.error != null && !vm.state.value.busy }
        assertEquals("2", submitted.single().first().getString("version"))
        compose.onNodeWithTag("policy_marketing").assertIsOn()
        compose.onNodeWithTag("policy_terms").assertIsOff()
        compose.onNodeWithText("현재 문서 동의 저장").assertIsNotEnabled()
        compose.onNodeWithTag("policy_terms").performScrollTo().performClick()
        compose.onNodeWithText("현재 문서 동의 저장").performScrollTo().performClick()
        compose.waitUntil { !vm.state.value.busy && vm.state.value.message != null }
        assertEquals(listOf("3", "1"), submitted.last().map { it.getString("version") })
        assertTrue(submitted.last().all { it.getBoolean("accepted") })
        assertEquals(3, optionReads.get())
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
        val statuses = java.util.concurrent.ConcurrentHashMap<String, String>()
        val keys = mutableListOf<String>()
        val writes = mutableListOf<String>()
        val unavailable = java.util.concurrent.atomic.AtomicBoolean(false)
        val expiry = java.time.Instant.now().plusSeconds(3600).toString()
        fun row(id: String) = json("id" to id, "role" to if (id == "invite1") "owner" else "member",
            "state" to statuses.getValue(id), "expiresAt" to expiry)
        val handler: (String, String, JSONObject?) -> String = { method, path, body ->
            when {
                path == "families/a/invites" && method == "POST" -> {
                    val id = "invite${keys.size + 1}"
                    keys += body!!.getString("idempotencyKey")
                    writes += "create " + body.getString("role")
                    statuses[id] = "active"
                    json("id" to id, "token" to "token${keys.size}", "expiresAt" to expiry).toString()
                }
                path == "families/a/invites?limit=20" ->
                    json("items" to JSONArray(statuses.keys.sorted().map(::row)), "nextCursor" to "old/+").toString()
                path == "families/a/invites?limit=20&cursor=old%2F%2B" ->
                    json("items" to JSONArray().put(json("id" to "older", "role" to "member",
                        "state" to "expired", "expiresAt" to expiry))).toString()
                path.startsWith("families/a/invites/") -> {
                    val id = path.substringAfterLast('/')
                    if (method == "DELETE") {
                        statuses[id] = "revoked"; writes += "revoke $id"; ""
                    } else {
                        if (unavailable.get()) throw IOException("offline")
                        row(id).toString()
                    }
                }
                else -> error(path)
            }
        }
        val vm = model(withFamily = true, handler = handler)
        compose.runOnUiThread { vm.invite("owner") }
        compose.waitUntil { vm.state.value.form == "invite" && !vm.state.value.busy }
        compose.setContent { AirangTheme { HostedAccountApp(vm) } }
        fun awaitText(label: String) = compose.waitUntil(5_000) {
            compose.onAllNodesWithText(label).fetchSemanticsNodes().isNotEmpty()
        }
        awaitText("초대 공유")
        compose.onNodeWithText("이전 초대 더 보기").performScrollTo().performClick()
        awaitText("가족 구성원 · 만료됨")
        unavailable.set(true)
        compose.onNodeWithText("초대 토큰 복사").performScrollTo().performClick()
        awaitText("초대 상태를 확인하지 못했어요. 연결을 확인하고 다시 시도해 주세요.")
        compose.onNodeWithText("초대 공유").assertDoesNotExist()
        // A failed check leaves a button on the card; pulling down is not the only way to ask again.
        compose.onNodeWithText("상태 다시 확인").performScrollTo().assertIsEnabled()
        unavailable.set(false)
        statuses["invite1"] = "used"
        compose.onNodeWithText("가족을 초대해요").performScrollTo()
        compose.onNodeWithTag("pull_to_refresh").performTouchInput { swipeDown() }
        awaitText("새 초대 발급")
        compose.onNodeWithText("초대 공유").assertDoesNotExist()
        compose.onNodeWithText("새 초대 발급").performScrollTo().performClick()
        compose.onNode(hasText("새 초대 발급") and hasAnyAncestor(isDialog())).performClick()
        compose.waitUntil { vm.state.value.data?.selected?.invite?.token == "token2" && !vm.state.value.busy }
        assertEquals(listOf("create owner", "create member"), writes)
        val reopened = model(withFamily = true, handler = handler)
        assertNull(reopened.state.value.data?.selected?.invite)
        assertEquals("active", runBlocking { reopened.inviteStatus("a", "invite2") }.state)
        compose.runOnUiThread { reopened.invite("member", replaceId = "invite2") }
        compose.waitUntil { reopened.state.value.data?.selected?.invite?.token == "token3" && !reopened.state.value.busy }
        assertEquals(listOf("create owner", "create member", "revoke invite2", "create member"), writes)
        assertEquals(3, keys.distinct().size)
    }

    @Test fun smallTextContrastAndApplicationLauncherIcon() {
        for (palette in listOf(LightPalette, DarkPalette)) {
            for (text in listOf(palette.muted, palette.primary, palette.secondary, palette.green)) {
                for (background in listOf(palette.surface, palette.canvas, palette.soft)) {
                    val (lighter, darker) = listOf(text.luminance(), background.luminance()).sortedDescending()
                    assertTrue("Contrast too low for $text on $background", (lighter + .05f) / (darker + .05f) >= 4.5f)
                }
            }
        }
        assertTrue(app.applicationInfo.icon != 0)
        assertTrue(app.getDrawable(app.applicationInfo.icon) is AdaptiveIconDrawable)
    }
}
