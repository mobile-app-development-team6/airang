package com.airang.app.hosted

import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class HostedExtendedAuthTest {
    @Test fun registrationSendsPolicyChoicesAndBrowserExchangeStoresOnlyAppTokens() = runBlocking {
        val calls = mutableListOf<Pair<String, JSONObject?>>()
        val store = MemorySessions()
        val api = HostedApi(Transport { _, path, body, bearer ->
            assertNull(bearer)
            calls += path to body
            when (path) {
                "auth/options" -> """{"googleEnabled":false}"""
                "auth/register", "auth/google/browser/exchange" -> {
                    val access = if (path == "auth/register") "email-app-access" else "google-app-access"
                    json("accessToken" to access, "refreshToken" to "app-refresh", "expiresIn" to 900).toString()
                }
                else -> error("Unexpected request $path")
            }
        }, store)
        val choices = JSONArray().put(json("policyId" to "terms", "version" to "v1", "accepted" to true))
            .put(json("policyId" to "marketing", "version" to "v1", "accepted" to false))
        api.authenticate(" test@example.test ", "test-password-only-123", "보호자", choices)
        assertEquals("auth/register", calls.single().first)
        val registration = checkNotNull(calls.single().second)
        assertEquals("test@example.test", registration.getString("email"))
        assertFalse(registration.getJSONArray("consents").getJSONObject(1).getBoolean("accepted"))

        val proof = json("code" to "returned-handoff-code", "codeVerifier" to "ephemeral-verifier")
        val failure = runCatching { api.exchangeGoogleLogin(proof) }.exceptionOrNull()
        assertEquals("GOOGLE_RESTART_REQUIRED", (failure as ApiError).code)
        assertEquals(1, calls.size)
        assertEquals("email-app-access", api.detachSession()!!.access)

        api.exchangeGoogleLogin(proof)
        assertEquals("auth/google/browser/exchange", calls.last().first)
        assertEquals("google-app-access", store.load()!!.access)
        assertEquals("app-refresh", store.load()!!.refresh)
        api.publicRequest("GET", "auth/options")
        assertEquals("auth/options", calls.last().first)
    }
}
