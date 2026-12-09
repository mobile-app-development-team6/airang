package com.airang.app.hosted

import android.app.Activity
import android.content.ContextWrapper
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.browser.customtabs.CustomTabsIntent
import androidx.browser.customtabs.CustomTabsService
import com.airang.app.BuildConfig
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.security.KeyStore
import java.security.MessageDigest
import java.util.Base64
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test

class GoogleBrowserLoginCoreTest {
    private val app = InstrumentationRegistry.getInstrumentation().targetContext
    private val folder = File(app.cacheDir, "browser-pkce-${UUID.randomUUID()}").apply { mkdirs() }
    private val privateContext = object : ContextWrapper(app) {
        override fun getNoBackupFilesDir() = folder
    }
    private val sessions = MemorySessions()
    private var now = 1_800_000_000_000L
    private var authUrl = "https://accounts.google.com/o/oauth2/v2/auth?client_id=fixture"
    private lateinit var startBody: JSONObject
    private var bearer: String? = null
    private val api = HostedApi(Transport { method, path, payload, token ->
        assertEquals("POST", method)
        assertEquals("auth/google/browser/start", path)
        bearer = token
        startBody = checkNotNull(payload)
        json("authorizationUrl" to authUrl).toString()
    }, sessions)
    private fun browser() = GoogleBrowserLogin(privateContext, api) { now }
    private fun returned(launch: BrowserLaunch) = GoogleBrowserReturn(launch.state, "c".repeat(43), null)

    @After fun clean() { folder.deleteRecursively() }

    @Test fun restoredAttemptSuppliesMatchingVerifierOnlyToExchange() = runBlocking {
        val launch = browser().start("login", null)
        assertNull(bearer)
        assertEquals(authUrl, launch.authorizationUrl)
        assertEquals(launch.state, startBody.getString("appState"))
        assertEquals("S256", startBody.getString("codeChallengeMethod"))
        assertEquals("login", startBody.getString("purpose"))
        assertFalse(startBody.has("codeVerifier"))
        val proof = checkNotNull(browser().proof(returned(launch)))
        assertNotEquals(launch.state, proof.verifier)
        assertEquals(43, proof.verifier.length)
        val digest = MessageDigest.getInstance("SHA-256").digest(proof.verifier.toByteArray(Charsets.US_ASCII))
        assertEquals(Base64.getUrlEncoder().withoutPadding().encodeToString(digest), startBody.getString("codeChallenge"))
        val stored = folder.listFiles()!!.single().readBytes().toString(Charsets.ISO_8859_1)
        assertFalse(stored.contains(proof.verifier))
        assertFalse(stored.contains(launch.state))
        assertFalse(proof.toString().contains(proof.code))
        assertFalse(proof.toString().contains(proof.verifier))
        browser().clear(launch.state)
        assertNull(browser().proof(returned(launch)))
    }

    @Test fun staleCancellationDoesNotDiscardNewAttemptAndExpiredAttemptCannotBeReused() = runBlocking {
        val old = browser().start("login", null)
        val current = browser().start("login", null)
        browser().clear(old.state)
        assertNull(browser().proof(GoogleBrowserReturn(old.state, null, "access_denied")))
        assertNotNull(browser().proof(returned(current)))
        val cancel = assertThrows(ApiError::class.java) {
            runBlocking { browser().proof(GoogleBrowserReturn(current.state, null, "access_denied")) }
        }
        assertEquals("GOOGLE_CANCELLED", cancel.code)
        assertNull(browser().proof(returned(current)))
        val expires = browser().start("login", null)
        now += 10 * 60_000L
        val expired = assertThrows(ApiError::class.java) { runBlocking { browser().proof(returned(expires)) } }
        assertEquals("GOOGLE_CHALLENGE_INVALID", expired.code)
        assertNull(browser().proof(returned(expires)))
    }

    @Test fun invalidAuthorizationUrlInvalidatesPriorAttemptWithoutSavingTheNewOne() = runBlocking {
        val old = browser().start("login", null)
        authUrl = "https://accounts.google.com/unsupported"
        val failure = assertThrows(ApiError::class.java) { runBlocking { browser().start("login", null) } }
        assertEquals("GOOGLE_OAUTH_CONFIGURATION", failure.code)
        assertNull(browser().proof(returned(old)))
        assertTrue(folder.listFiles()!!.isEmpty())
    }

    @Test fun pendingLoginKeepsExistingSessionFileFormatAndDeletionReceipt() = runBlocking {
        val vault = SessionVault(privateContext)
        vault.save(Tokens("first", "first-refresh", now))
        val sessionFile = File(folder, "hosted-session.v1")
        val key = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.getKey("airang.hosted.session.v1", null)
        val encrypt = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key) }
        val legacy = json("access" to "old-access", "refresh" to "old-refresh", "expiry" to now)
        sessionFile.writeBytes(encrypt.iv + encrypt.doFinal(legacy.toString().toByteArray(Charsets.UTF_8)))
        val reopened = SessionVault(privateContext)
        val oldSession = checkNotNull(reopened.load())
        assertEquals("old-access", oldSession.access)
        assertEquals(UUID.nameUUIDFromBytes("old-refresh".toByteArray()).toString(), oldSession.sessionId)
        val launch = browser().start("login", null)
        assertEquals(oldSession.sessionId, reopened.load()?.sessionId)
        reopened.saveDeletion(json("receipt" to "receipt-value"))
        browser().clear(launch.state)
        assertNull(reopened.load())
        assertEquals("receipt-value", reopened.deletion()?.getString("receipt"))
        val bytes = sessionFile.readBytes()
        val decrypt = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes, 0, 12))
        }
        val restored = JSONObject(String(decrypt.doFinal(bytes, 12, bytes.size - 12), Charsets.UTF_8))
        assertEquals("receipt-value", restored.getJSONObject("deletion").getString("receipt"))
    }

    @Test fun authenticatedStartUsesBearerAndProofCannotCrossSignInSessions() = runBlocking {
        val first = Tokens("access-a", "refresh-a", Long.MAX_VALUE, "session-a")
        for (purpose in listOf("link", "delete")) {
            sessions.save(first)
            val launch = browser().start(purpose, first.sessionId)
            assertEquals(first.access, bearer)
            val proof = checkNotNull(browser().proof(returned(launch)))
            assertEquals(purpose, proof.purpose)
            assertEquals(first.sessionId, proof.sessionId)
            sessions.save(Tokens("access-b", "refresh-b", Long.MAX_VALUE, "session-b"))
            assertNull(browser().proof(returned(launch)))
            sessions.save(first)
            assertNull(browser().proof(returned(launch)))
        }
    }

    @Suppress("DEPRECATION")
    @Test fun launcherHandsTheGoogleUrlOnlyToAnInstalledWebBrowser() {
        assumeTrue("This Real build disables the Google return host", BuildConfig.GOOGLE_RETURN_HOST.isNotEmpty())
        val pm = app.packageManager
        val genericWeb = Intent(Intent.ACTION_VIEW, Uri.parse("https://unrelated-website.invalid/")).addCategory(Intent.CATEGORY_BROWSABLE)
        val browserPackages = pm.queryIntentActivities(genericWeb, PackageManager.MATCH_DEFAULT_ONLY)
            .map { it.activityInfo.packageName }.toSet()
        var launched: Intent? = null
        var failure: ApiError? = null
        InstrumentationRegistry.getInstrumentation().runOnMainSync {
            val capturingActivity = object : Activity() {
                override fun getPackageManager(): PackageManager = pm
                override fun startActivity(intent: Intent) { launched = Intent(intent) }
            }
            try { launchGoogleBrowser(capturingActivity, authUrl) }
            catch (e: ApiError) { failure = e }
        }
        if (browserPackages.isEmpty()) {
            assertNull(launched)
            assertEquals("GOOGLE_BROWSER_UNAVAILABLE", failure?.code)
            assumeTrue("No browser installed on this test device; the unavailable path was verified", false)
        }
        assertNull(failure)
        val outgoing = requireNotNull(launched)
        val targets = if (outgoing.action == Intent.ACTION_CHOOSER) {
            val first = requireNotNull(outgoing.getParcelableExtra<Intent>(Intent.EXTRA_INTENT))
            listOf(first) + outgoing.getParcelableArrayExtra(Intent.EXTRA_INITIAL_INTENTS).orEmpty().map { it as Intent }
        } else listOf(outgoing)
        for (target in targets) {
            assertEquals(Intent.ACTION_VIEW, target.action)
            assertEquals(authUrl, target.dataString)
            assertTrue(target.hasCategory(Intent.CATEGORY_BROWSABLE))
            val browser = requireNotNull(target.`package`)
            assertTrue("Target must handle ordinary HTTPS links: $browser", browser in browserPackages)
            val tabs = Intent(CustomTabsService.ACTION_CUSTOM_TABS_CONNECTION).setPackage(browser)
            if (pm.resolveService(tabs, 0) != null) {
                assertTrue(target.hasExtra(CustomTabsIntent.EXTRA_SESSION))
                assertTrue(target.getBooleanExtra(CustomTabsIntent.EXTRA_ENABLE_EPHEMERAL_BROWSING, false))
            }
        }
    }
}
