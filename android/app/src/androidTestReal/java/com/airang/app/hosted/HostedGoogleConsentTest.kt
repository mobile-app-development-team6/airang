package com.airang.app.hosted

import android.app.Activity
import android.app.Application
import android.content.ContextWrapper
import java.io.File
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.ui.AirangTheme
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class HostedGoogleConsentTest {
    @get:Rule val compose = createComposeRule()
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val app = instrumentation.targetContext.applicationContext as Application
    private val sessions = MemorySessions()
    private val authorizationUrl = "https://accounts.google.com/o/oauth2/v2/auth?client_id=fixture"
    private val user = requestKey()
    private val vaultFolder = File(app.cacheDir, "browser-auth-test-$user").apply { mkdirs() }
    private val vault = SessionVault(object : ContextWrapper(app) {
        override fun getNoBackupFilesDir(): File = vaultFolder
    })
    private val starts = CopyOnWriteArrayList<JSONObject>()
    private val exchanges = CopyOnWriteArrayList<JSONObject>()
    private val launches = CopyOnWriteArrayList<String>()
    private val links = CopyOnWriteArrayList<JSONObject>()
    private val deletions = CopyOnWriteArrayList<JSONObject>()
    private var googleOnlyUser = false
    private var requireConsent = false
    private var exchangeError: ApiError? = null
    private val api = HostedApi(Transport { method, path, body, bearer ->
        when (path) {
            "auth/options" -> json("googleBrowserEnabled" to true, "registrationEnabled" to true,
                "policies" to JSONArray().put(json("id" to "terms", "version" to "v1", "required" to true))).toString()
            "auth/google/browser/start" -> {
                check(method == "POST")
                val start = checkNotNull(body)
                assertEquals(if (start.getString("purpose") == "login") null else "signed-in-access", bearer)
                starts += start
                json("authorizationUrl" to authorizationUrl).toString()
            }
            "auth/google/browser/exchange" -> {
                check(method == "POST")
                val proof = checkNotNull(body)
                exchanges += JSONObject(proof.toString())
                exchangeError?.let { throw it }
                if (requireConsent && !proof.has("consents")) throw ApiError(400, "POLICY_CONSENT_REQUIRED")
                if (starts.last().getString("purpose") != "login") {
                    assertEquals("signed-in-access", bearer)
                    json("reauthToken" to "account-action-proof").toString()
                } else {
                    assertNull(bearer)
                    json("accessToken" to "app-access", "refreshToken" to "app-refresh", "expiresIn" to 900).toString()
                }
            }
            "users/me/google" -> {
                check(method == "POST")
                assertEquals("signed-in-access", bearer)
                links += checkNotNull(body)
                "{}"
            }
            "users/me" -> {
                check(method == "DELETE")
                assertEquals("signed-in-access", bearer)
                deletions += checkNotNull(body)
                json("state" to "pending", "receiptToken" to "test-receipt").toString()
            }
            "users/me/profile" -> json("id" to user, "displayName" to "보호자", "email" to "qa@example.test").toString()
            "users/me/settings" -> json("notificationsEnabled" to false, "weeklyReportEnabled" to false, "locale" to "ko").toString()
            "users/me/auth-methods" -> json("passwordEnabled" to !googleOnlyUser, "googleLinked" to (googleOnlyUser || links.isNotEmpty())).toString()
            "families" -> "[]"
            else -> error("Unexpected request $method $path")
        }
    }, sessions)

    private suspend fun ready(vm: HostedAccountModel, condition: (AccountUi) -> Boolean = { true }) =
        withTimeout(10_000) { vm.state.first { !it.needsLoad && !it.busy && condition(it) } }

    private suspend fun model(): HostedAccountModel {
        lateinit var vm: HostedAccountModel
        instrumentation.runOnMainSync {
            vm = HostedAccountModel(app, vault, api) { _, url -> launches += url }
        }
        ready(vm) { it.options != null }
        return vm
    }

    private suspend fun start(vm: HostedAccountModel, purpose: String = "login", password: String = ""): GoogleBrowserReturn {
        val previousLaunches = launches.size
        instrumentation.runOnMainSync { vm.google(Activity(), purpose, password) }
        ready(vm) { launches.size > previousLaunches }
        assertEquals(authorizationUrl, launches.last())
        return GoogleBrowserReturn(starts.last().getString("appState"), "h".repeat(43), null)
    }

    @After fun cleanPending() = runBlocking {
        starts.lastOrNull()?.let { GoogleBrowserLogin(app, api).clear(it.getString("appState")) }
        vault.clear()
        vaultFolder.delete()
        Unit
    }

    @Test fun newUserCanReturnAfterModelRecreationAndConsentWithoutSelectingGoogleAgain() = runBlocking {
        requireConsent = true
        val first = model()
        val returned = start(first)
        assertNull(sessions.load())
        val reopened = model()
        instrumentation.runOnMainSync { reopened.onGoogleBrowserReturn(returned) }
        val consent = ready(reopened) { it.form == "googleConsent" }
        assertFalse(consent.signedIn)
        val choices = JSONArray().put(json("policyId" to "terms", "version" to "v1", "accepted" to true))
        instrumentation.runOnMainSync { reopened.completeGoogleSignup(choices) }
        val loggedIn = ready(reopened) { it.signedIn && it.data != null }
        assertEquals(user, loggedIn.data!!.me.id)
        assertEquals("app-access", sessions.load()!!.access)
        assertEquals("app-refresh", sessions.load()!!.refresh)
        instrumentation.runOnMainSync { reopened.onGoogleBrowserReturn(returned) }
        ready(reopened)
        assertEquals(1, starts.size)
        assertEquals(2, exchanges.size)
        assertEquals(returned.code, exchanges[0].getString("code"))
        assertEquals(exchanges[0].getString("code"), exchanges[1].getString("code"))
        assertEquals(exchanges[0].getString("codeVerifier"), exchanges[1].getString("codeVerifier"))
        assertEquals(choices.toString(), exchanges[1].getJSONArray("consents").toString())
        assertNull(reopened.state.value.error)
    }

    @Test fun comingBackWithoutAnAnswerOffersToOpenGoogleAgainAsANewAttemptOrToStop() = runBlocking {
        val vm = model()
        instrumentation.runOnMainSync { vm.appShown() }
        assertFalse(vm.state.value.googleWaiting)

        // Home, then the app icon: the Google page is gone and no return link has arrived.
        val first = start(vm)
        assertFalse(vm.state.value.googleWaiting)
        instrumentation.runOnMainSync { vm.appShown() }
        assertTrue(ready(vm).googleWaiting)

        // The server may already have answered the first request, and it accepts a request only once.
        // Opening Google again therefore asks for a new one instead of showing the same address.
        instrumentation.runOnMainSync { vm.reopenGoogle(Activity()) }
        assertFalse(ready(vm) { launches.size == 2 }.googleWaiting)
        assertEquals(2, starts.size)
        val second = GoogleBrowserReturn(starts[1].getString("appState"), "n".repeat(43), null)
        assertNotEquals(first.state, second.state)
        assertNotEquals(starts[0].getString("codeChallenge"), starts[1].getString("codeChallenge"))

        // A late answer to the first request belongs to no attempt any more.
        instrumentation.runOnMainSync { vm.onGoogleBrowserReturn(first) }
        kotlinx.coroutines.delay(500)
        assertFalse(ready(vm).signedIn)
        assertTrue(exchanges.isEmpty())

        // The new attempt finishes with its own code and verifier.
        instrumentation.runOnMainSync { vm.onGoogleBrowserReturn(second); vm.appShown() }
        val loggedIn = ready(vm) { it.signedIn && it.data != null }
        assertFalse(loggedIn.googleWaiting)
        assertEquals(second.code, exchanges.single().getString("code"))
        assertEquals("app-access", sessions.load()!!.access)
    }

    @Test fun answerThatArrivesJustAfterTheAppIsShownStillSignsInAndClearsTheNotice() = runBlocking {
        val vm = model()
        val returned = start(vm)
        // A browser may close its page before it hands the return link to the app.
        instrumentation.runOnMainSync { vm.appShown() }
        assertTrue(ready(vm).googleWaiting)
        instrumentation.runOnMainSync { vm.onGoogleBrowserReturn(returned) }
        val loggedIn = ready(vm) { it.signedIn && it.data != null }
        assertFalse(loggedIn.googleWaiting)
        assertEquals(1, starts.size)
        assertEquals(returned.code, exchanges.single().getString("code"))
    }

    @Test fun openingGoogleAgainWhileLinkingKeepsThePurposeAndThePasswordTheUserConfirmed() = runBlocking {
        sessions.save(Tokens("signed-in-access", "previous-refresh", Long.MAX_VALUE))
        val vm = model()
        instrumentation.runOnMainSync { vm.form("profile") }
        start(vm, "link", "fixture-password")
        instrumentation.runOnMainSync { vm.appShown() }
        assertTrue(ready(vm).googleWaiting)
        instrumentation.runOnMainSync { vm.reopenGoogle(Activity()) }
        ready(vm) { launches.size == 2 }
        assertEquals(listOf("link", "link"), starts.map { it.getString("purpose") })
        assertFalse(starts[1].has("password"))
        val returned = GoogleBrowserReturn(starts[1].getString("appState"), "n".repeat(43), null)
        instrumentation.runOnMainSync { vm.onGoogleBrowserReturn(returned) }
        ready(vm) { it.data?.me?.googleLinked == true }
        assertEquals("fixture-password", links.single().getString("password"))
    }

    @Test fun startScreenSaysTheGoogleSignInIsUnfinishedAndShowsBothWaysOn() = runBlocking {
        val vm = model()
        start(vm)
        instrumentation.runOnMainSync { vm.appShown() }
        compose.setContent { AirangTheme { HostedAccountApp(vm) } }
        compose.onNodeWithText("Google 로그인이 아직 끝나지 않았어요").assertIsDisplayed()
        compose.onNodeWithText("Google 로그인 그만두기").assertIsDisplayed()
        compose.onNodeWithText("Google 화면 다시 열기").assertIsDisplayed().performClick()
        compose.waitUntil(5_000) { launches.size == 2 }
        compose.onNodeWithText("Google 화면 다시 열기").assertDoesNotExist()
        assertEquals(2, starts.size)
    }

    @Test fun stoppingAnUnfinishedGoogleSignInDropsTheAttemptSoALateAnswerIsIgnored() = runBlocking {
        val vm = model()
        val returned = start(vm)
        instrumentation.runOnMainSync { vm.appShown() }
        assertTrue(ready(vm).googleWaiting)
        instrumentation.runOnMainSync { vm.cancelGoogle() }
        val stopped = ready(vm) { !it.googleWaiting }
        assertEquals("Google 로그인을 취소했어요.", stopped.message)
        instrumentation.runOnMainSync { vm.appShown() }
        assertFalse(ready(vm).googleWaiting)
        instrumentation.runOnMainSync { vm.onGoogleBrowserReturn(returned) }
        kotlinx.coroutines.delay(500)
        assertFalse(ready(vm).signedIn)
        assertTrue(exchanges.isEmpty())
        assertNull(sessions.load())

        // Starting again from the button is a new attempt and clears the notice of the old one.
        start(vm)
        instrumentation.runOnMainSync { vm.appShown() }
        assertTrue(ready(vm).googleWaiting)
        start(vm)
        assertFalse(ready(vm).googleWaiting)
        assertEquals(3, starts.size)
    }

    @Test fun existingPasswordAccountShowsHowToLinkWithoutStartingAnAppSession() = runBlocking {
        exchangeError = ApiError(409, "GOOGLE_LINK_REQUIRED")
        val vm = model()
        val returned = start(vm)
        instrumentation.runOnMainSync { vm.onGoogleBrowserReturn(returned) }
        val refused = ready(vm) { it.googleError != null }
        assertTrue(refused.googleError!!.contains("이메일로 로그인"))
        assertTrue(refused.googleError!!.contains("프로필"))
        assertFalse(refused.signedIn)
        assertNull(sessions.load())
        assertEquals(1, exchanges.size)
    }

    @Test fun currentPasswordIsSentWithAppProofOnlyWhenAuthenticatedBrowserLinkReturns() = runBlocking {
        sessions.save(Tokens("signed-in-access", "previous-refresh", Long.MAX_VALUE))
        val vm = model()
        instrumentation.runOnMainSync { vm.form("profile") }
        val returned = start(vm, "link", "fixture-password")
        assertFalse(starts.single().has("password"))
        assertTrue(links.isEmpty())
        instrumentation.runOnMainSync { vm.onGoogleBrowserReturn(returned) }
        val linked = ready(vm) { it.data?.me?.googleLinked == true }
        assertEquals(user, linked.data!!.me.id)
        assertFalse(exchanges.single().has("password"))
        val link = links.single()
        assertEquals("account-action-proof", link.getString("googleReauthToken"))
        assertEquals("fixture-password", link.getString("password"))
        assertEquals("signed-in-access", sessions.load()!!.access)
    }

    @Test fun withdrawalRequiresAConfirmationInTheLiveModelThatStartedTheBrowser() = runBlocking {
        googleOnlyUser = true
        sessions.save(Tokens("signed-in-access", "previous-refresh", Long.MAX_VALUE))
        val first = model()
        instrumentation.runOnMainSync { first.form("withdraw") }
        val stale = start(first, "delete")
        val reopened = model()
        instrumentation.runOnMainSync { reopened.onGoogleBrowserReturn(stale) }
        val refused = ready(reopened) { it.googleError != null }
        assertTrue(refused.signedIn)
        assertTrue(exchanges.isEmpty())
        assertTrue(deletions.isEmpty())

        instrumentation.runOnMainSync { reopened.form("withdraw") }
        val confirmed = start(reopened, "delete")
        instrumentation.runOnMainSync { reopened.onGoogleBrowserReturn(confirmed) }
        val withdrawn = ready(reopened) { it.deletion == "pending" }
        assertFalse(withdrawn.signedIn)
        assertEquals("pending", vault.deletion()!!.getString("state"))
        val deletion = deletions.single()
        assertEquals("account-action-proof", deletion.getString("googleReauthToken"))
        assertTrue(deletion.getBoolean("confirm"))
        assertFalse(deletion.has("password"))
    }
}
