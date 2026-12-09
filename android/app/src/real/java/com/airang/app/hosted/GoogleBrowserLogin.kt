package com.airang.app.hosted

import android.content.Context
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject

internal data class BrowserLaunch(val authorizationUrl: String, val state: String) {
    override fun toString() = "BrowserLaunch(redacted)"
}

internal data class BrowserProof(val purpose: String, val sessionId: String?, val code: String, val verifier: String, val state: String) {
    override fun toString() = "BrowserProof(purpose=$purpose)"
}

/** Keep only the pending PKCE attempt across the trip to the browser, including process recreation. */
internal class GoogleBrowserLogin(
    context: Context,
    private val api: HostedApi,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private companion object {
        val gate = Mutex()
        val random = SecureRandom()
        val base64 = Base64.getUrlEncoder().withoutPadding()
        const val ttlMs = 10 * 60_000L
    }

    private val file = EncryptedJsonFile(context, "hosted-google-pkce.v1", "airang.hosted.google.pkce.v1")

    suspend fun start(purpose: String, sessionId: String?): BrowserLaunch = withContext(Dispatchers.IO) {
        gate.withLock {
            require(purpose == "login" || purpose == "link" || purpose == "delete")
            file.clear()
            if ((purpose == "login") != (sessionId == null) || api.sessionId() != sessionId) {
                throw ApiError(401, "SESSION_EXPIRED")
            }
            val verifier = opaque()
            val state = opaque()
            val challenge = base64.encodeToString(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII)))
            val body = json("purpose" to purpose, "appState" to state, "codeChallenge" to challenge, "codeChallengeMethod" to "S256")
            val startTime = now()
            val path = "auth/google/browser/start"
            val raw = if (purpose == "login") api.publicRequest("POST", path, body) else api.request("POST", path, body)
            val url = JSONObject(raw).optString("authorizationUrl")
            if (!isGoogleAuthorizationUrl(url)) throw ApiError(502, "GOOGLE_OAUTH_CONFIGURATION")
            if (api.sessionId() != sessionId) throw ApiError(401, "SESSION_EXPIRED")
            val pending = json("purpose" to purpose, "state" to state, "verifier" to verifier, "createdAt" to startTime)
            if (sessionId != null) pending.put("sessionId", sessionId)
            file.write(pending)
            BrowserLaunch(url, state)
        }
    }

    suspend fun proof(result: GoogleBrowserReturn): BrowserProof? = withContext(Dispatchers.IO) {
        gate.withLock {
            val attempt = read() ?: return@withLock null
            if (result.state != attempt.getString("state")) return@withLock null
            val sessionId = attempt.textOrNull("sessionId")
            if (sessionId != api.sessionId()) {
                file.clear()
                return@withLock null
            }
            if (now() - attempt.getLong("createdAt") !in 0L until ttlMs) {
                file.clear()
                throw ApiError(401, "GOOGLE_CHALLENGE_INVALID")
            }
            result.error?.let {
                file.clear()
                throw callbackError(it)
            }
            val code = result.code ?: throw ApiError(400, "GOOGLE_CHALLENGE_INVALID")
            // Keep the verifier until the matching exchange succeeds or fails definitively.
            BrowserProof(attempt.getString("purpose"), sessionId, code, attempt.getString("verifier"), result.state)
        }
    }

    suspend fun clear(state: String? = null) = withContext(Dispatchers.IO) {
        gate.withLock {
            if (state == null || read()?.getString("state") == state) file.clear()
        }
    }

    private fun opaque(): String = base64.encodeToString(ByteArray(32).also(random::nextBytes))

    private fun callbackError(error: String) = when (error) {
        "access_denied" -> ApiError(400, "GOOGLE_CANCELLED")
        "login_required" -> ApiError(401, "GOOGLE_LOGIN_REQUIRED")
        "GOOGLE_LINK_REQUIRED", "GOOGLE_ACCOUNT_CONFLICT" -> ApiError(409, error)
        "REGISTRATION_DISABLED" -> ApiError(403, error)
        "GOOGLE_TOKEN_INVALID", "GOOGLE_CHALLENGE_INVALID" -> ApiError(401, error)
        "GOOGLE_EMAIL_MISMATCH" -> ApiError(400, error)
        "GOOGLE_NOT_CONFIGURED", "GOOGLE_OAUTH_CONFIGURATION" -> ApiError(503, error)
        else -> ApiError(400, "GOOGLE_CREDENTIAL_FAILED")
    }

    private fun read(): JSONObject? = try { file.read() } catch (_: JSONException) {
        file.clear()
        null
    }
}
