package com.airang.app.hosted

import android.app.Activity
import android.app.Application
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HostedGoogleConsentTest {
    @Test fun newUserCompletesConsentWithOneAccountSelection() = runBlocking {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val app = instrumentation.targetContext.applicationContext as Application
        var selections = 0
        var attempts = 0
        val api = HostedApi(Transport { _, path, body, _ ->
            when (path) {
                "auth/options" -> json("googleEnabled" to true, "googleClientId" to "client", "registrationEnabled" to true,
                    "policies" to JSONArray().put(json("id" to "terms", "version" to "v1", "required" to true))).toString()
                "auth/google/challenges" -> json("nonce" to "nonce", "id" to "challenge").toString()
                "auth/google" -> {
                    attempts++
                    assertEquals("challenge", body!!.getString("challengeId"))
                    assertEquals("credential", body.getString("idToken"))
                    if (!body.has("consents")) throw ApiError(400, "POLICY_CONSENT_REQUIRED")
                    assertTrue(body.getJSONArray("consents").getJSONObject(0).getBoolean("accepted"))
                    json("accessToken" to "access", "refreshToken" to "refresh", "expiresIn" to 900).toString()
                }
                "users/me/profile" -> json("id" to "consent-fixture", "displayName" to "보호자", "email" to "qa@example.test").toString()
                "users/me/settings" -> json("notificationsEnabled" to false, "weeklyReportEnabled" to false, "locale" to "ko").toString()
                "users/me/auth-methods" -> json("passwordEnabled" to false, "googleLinked" to true).toString()
                "families" -> "[]"
                else -> error("Unexpected request $path")
            }
        }, MemorySessions())
        lateinit var vm: HostedAccountModel
        instrumentation.runOnMainSync {
            vm = HostedAccountModel(app, SessionVault(app), api) { _, _, nonce ->
                assertEquals("nonce", nonce)
                selections++
                "credential"
            }
        }
        withTimeout(10_000) {
            vm.state.first { !it.needsLoad && !it.busy }
            instrumentation.runOnMainSync { vm.google(Activity()) }
            val consent = vm.state.first { !it.busy && it.form == "googleConsent" }
            assertFalse(consent.signedIn)
            instrumentation.runOnMainSync {
                vm.completeGoogleSignup(JSONArray().put(json("policyId" to "terms", "version" to "v1", "accepted" to true)))
            }
            val signedIn = vm.state.first { it.signedIn && !it.busy }
            assertNull(signedIn.error)
            assertEquals("보호자", signedIn.data!!.me.name)
        }
        assertEquals(1, selections)
        assertEquals(2, attempts)
    }
}
