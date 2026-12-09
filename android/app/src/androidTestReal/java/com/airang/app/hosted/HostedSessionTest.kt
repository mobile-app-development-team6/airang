package com.airang.app.hosted

import androidx.test.platform.app.InstrumentationRegistry
import java.io.IOException
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

internal class MemorySessions : SessionStore {
    var current: Tokens? = null
    override fun load() = current
    override fun save(tokens: Tokens) { current = tokens }
    override fun clear() { current = null }
}

class HostedSessionTest {
    @Test fun olderServerRefusingAdditionalChildrenGetsSpecificFeedback() {
        val unsupported = """{"code":"INVALID_REQUEST","message":["property additionalChildIds should not exist"]}"""
        val error = apiErrorFromResponse(400, unsupported, null)
        assertTrue(errorText(error).contains("여러 아이"))
        val invalidChild = """{"code":"INVALID_REQUEST","message":["additionalChildIds must contain UUIDs"]}"""
        val badInput = apiErrorFromResponse(400, invalidChild, null)
        assertEquals("INVALID_REQUEST", badInput.code)
        assertEquals(errorText(ApiError(400, "INVALID_REQUEST")), errorText(badInput))
        assertEquals("INVALID_REQUEST", apiErrorFromResponse(409, unsupported, null).code)
    }

    @Test fun concurrentRequestsRotateOnceAndUseTheNewPair() = runBlocking {
        var rotations = 0
        val store = MemorySessions().apply { save(Tokens("old", "initial", 0)) }
        val api = HostedApi(Transport { _, path, _, token ->
            if (path == "auth/refresh") {
                rotations++
                json("accessToken" to "new", "refreshToken" to "rotated", "expiresIn" to 900).toString()
            } else {
                assertEquals("new", token)
                "{}"
            }
        }, store)
        coroutineScope { List(3) { async { api.request("GET", "users/me") } }.awaitAll() }
        assertEquals(1, rotations)
        assertEquals("rotated", store.current?.refresh)
    }

    @Test fun simultaneousUnauthorizedResponsesShareOneRotation() = runBlocking {
        val pending = CountDownLatch(2)
        val rotations = AtomicInteger()
        val store = MemorySessions().apply { save(Tokens("old", "r0", Long.MAX_VALUE)) }
        val api = HostedApi(Transport { _, path, _, token ->
            when {
                path == "auth/refresh" -> {
                    rotations.incrementAndGet()
                    json("accessToken" to "new", "refreshToken" to "r1", "expiresIn" to 900).toString()
                }
                token == "old" -> {
                    pending.countDown()
                    check(pending.await(5, TimeUnit.SECONDS)) { "Both reads must be in flight" }
                    throw ApiError(401, "INVALID_TOKEN")
                }
                else -> token!!
            }
        }, store)
        val replies = List(2) { async(Dispatchers.Default) { api.request("GET", "users/me") } }.awaitAll()
        assertEquals(listOf("new", "new"), replies)
        assertEquals(1, rotations.get())
    }

    @Test fun oldReadCannotRetryWithAnotherAccountsCredentials() = runBlocking {
        val started = CountDownLatch(1)
        val finish = CountDownLatch(1)
        val store = MemorySessions().apply { save(Tokens("first", "r0", Long.MAX_VALUE)) }
        val api = HostedApi(Transport { _, path, _, bearer ->
            when (path) {
                "users/me" -> {
                    assertEquals("first", bearer)
                    started.countDown()
                    check(finish.await(5, TimeUnit.SECONDS))
                    throw ApiError(401, "INVALID_TOKEN")
                }
                "auth/login" -> json("accessToken" to "second", "refreshToken" to "r1", "expiresIn" to 900).toString()
                else -> error("Unexpected request: $path")
            }
        }, store)
        val old = async(Dispatchers.Default) { runCatching { api.request("GET", "users/me") } }
        try {
            assertTrue(started.await(5, TimeUnit.SECONDS))
            api.detachSession()
            api.authenticate("user@example.test", "password", null)
        } finally { finish.countDown() }
        assertTrue(old.await().exceptionOrNull() is CancellationException)
        assertEquals("second", store.current!!.access)
    }

    @Test fun detachedRefreshCannotRestoreTheOldAccount() = runBlocking {
        val entered = CountDownLatch(1)
        val finish = CountDownLatch(1)
        val store = MemorySessions().apply { save(Tokens("old", "old-r", 0)) }
        val api = HostedApi(Transport { _, path, _, _ ->
            when (path) {
                "auth/refresh" -> {
                    entered.countDown()
                    check(finish.await(5, TimeUnit.SECONDS))
                    json("accessToken" to "late", "refreshToken" to "late-r", "expiresIn" to 900).toString()
                }
                "auth/login" -> json("accessToken" to "second", "refreshToken" to "r1", "expiresIn" to 900).toString()
                else -> error("Detached refresh must not continue the old request")
            }
        }, store)
        val old = async(Dispatchers.Default) { runCatching { api.request("GET", "users/me") } }
        try {
            assertTrue(entered.await(5, TimeUnit.SECONDS))
            api.detachSession()
            assertFalse(api.signedIn())
            api.authenticate("user@example.test", "password", null)
        } finally { finish.countDown() }
        assertTrue(old.await().exceptionOrNull() is CancellationException)
        assertEquals("second", store.current!!.access)
    }

    @Test fun uncertainFamilyCreationReusesItsKeyAfterReopening() = runBlocking {
        val store = MemorySessions().apply { save(Tokens("access", "refresh", Long.MAX_VALUE)) }
        val keys = mutableListOf<String>()
        val api = HostedApi(Transport { _, _, body, _ ->
            keys.add(body!!.getString("idempotencyKey"))
            if (keys.size == 1) throw IOException("Response lost")
            json("id" to "saved-family").toString()
        }, store)
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val user = UUID.randomUUID().toString()
        val first = AccountRepository(context, api)
        assertTrue(runCatching { first.createFamily(user, "우리 가족") }.exceptionOrNull() is IOException)
        val reopened = AccountRepository(context, api)
        assertEquals("saved-family", reopened.createFamily(user, "우리 가족"))
        assertEquals(keys.first(), keys.last())
    }

    @Test fun offlineRetainsSessionAndRevokedRefreshReturnsToLogin() = runBlocking {
        val store = MemorySessions().apply { save(Tokens("old", "refresh", 0)) }
        val offline = HostedApi(Transport { _, _, _, _ -> throw IOException() }, store)
        assertTrue(runCatching { offline.request("GET", "users/me") }.exceptionOrNull() is IOException)
        assertTrue(offline.signedIn())
        val revoked = HostedApi(Transport { _, _, _, _ -> throw ApiError(401, "INVALID_TOKEN") }, store)
        assertEquals("SESSION_EXPIRED", (runCatching { revoked.request("GET", "users/me") }.exceptionOrNull() as ApiError).code)
        assertFalse(revoked.signedIn())
    }

    // Deployments before INVALID_TOKEN answer a dead token with the password error. It must still end the session.
    @Test fun endedSessionReportedAsBadCredentialsReturnsToLoginInsteadOfAPasswordMessage() = runBlocking {
        val store = MemorySessions().apply { save(Tokens("old", "refresh", Long.MAX_VALUE)) }
        val calls = mutableListOf<String>()
        val api = HostedApi(Transport { _, path, _, _ ->
            calls += path
            throw ApiError(401, "INVALID_CREDENTIALS")
        }, store)
        val failure = runCatching { api.request("GET", "families") }.exceptionOrNull() as ApiError
        assertEquals("SESSION_EXPIRED", failure.code)
        assertEquals(listOf("families", "auth/refresh"), calls)
        assertFalse(api.signedIn())
    }

    @Test fun endedAccessTokenReportedAsBadCredentialsIsRotatedAndTheReadSucceeds() = runBlocking {
        val store = MemorySessions().apply { save(Tokens("old", "refresh", Long.MAX_VALUE)) }
        val api = HostedApi(Transport { _, path, _, token ->
            when {
                path == "auth/refresh" -> json("accessToken" to "new", "refreshToken" to "rotated", "expiresIn" to 900).toString()
                token == "old" -> throw ApiError(401, "INVALID_CREDENTIALS")
                else -> "read with $token"
            }
        }, store)
        assertEquals("read with new", api.request("GET", "families"))
        assertEquals("rotated", store.current!!.refresh)
    }

    @Test fun wrongPasswordOnReauthenticationKeepsTheSessionAndThePasswordError() = runBlocking {
        val store = MemorySessions().apply { save(Tokens("live", "refresh", Long.MAX_VALUE)) }
        val calls = mutableListOf<String>()
        val api = HostedApi(Transport { method, path, _, _ ->
            calls += "$method $path"
            if (method == "DELETE") throw ApiError(401, "INVALID_CREDENTIALS")
            "{}"
        }, store)
        val failure = runCatching {
            api.request("DELETE", "users/me", json("password" to "wrong-password", "confirm" to true))
        }.exceptionOrNull() as ApiError
        assertEquals("INVALID_CREDENTIALS", failure.code)
        // One plain read told a wrong password apart from an ended session; no rotation was spent.
        assertEquals(listOf("DELETE users/me", "GET users/me"), calls)
        assertTrue(api.signedIn())
        assertEquals("refresh", store.current!!.refresh)
    }

    @Test fun reauthenticationWithAnEndedTokenRotatesFirstAndSendsTheProofOnce() = runBlocking {
        val store = MemorySessions().apply { save(Tokens("old", "refresh", Long.MAX_VALUE)) }
        val deletions = mutableListOf<String?>()
        val api = HostedApi(Transport { method, path, _, token ->
            when {
                path == "auth/refresh" -> json("accessToken" to "new", "refreshToken" to "rotated", "expiresIn" to 900).toString()
                token == "old" -> throw ApiError(401, "INVALID_CREDENTIALS")
                method == "DELETE" -> { deletions += token; """{"state":"pending"}""" }
                else -> "{}"
            }
        }, store)
        val receipt = api.request("DELETE", "users/me", json("password" to "right-password", "confirm" to true))
        assertEquals("""{"state":"pending"}""", receipt)
        assertEquals(listOf<String?>("new"), deletions)
    }

    // An expired Google proof is a 401 too, but it is not about the access token.
    @Test fun expiredGoogleProofOnASignedInCallKeepsTheSessionAndIsNotRetried() = runBlocking {
        for (code in listOf("GOOGLE_CHALLENGE_INVALID", "GOOGLE_TOKEN_INVALID")) {
            val store = MemorySessions().apply { save(Tokens("live", "refresh", Long.MAX_VALUE)) }
            val calls = mutableListOf<String>()
            val api = HostedApi(Transport { method, path, _, _ ->
                calls += "$method $path"
                throw ApiError(401, code)
            }, store)
            val link = runCatching {
                api.request("POST", "users/me/google", json("idToken" to "proof", "challengeId" to "c", "password" to "p"))
            }.exceptionOrNull() as ApiError
            assertEquals(code, link.code)
            val delete = runCatching {
                api.request("DELETE", "users/me", json("idToken" to "proof", "challengeId" to "c", "confirm" to true))
            }.exceptionOrNull() as ApiError
            assertEquals(code, delete.code)
            // No rotation, no second send, no sign-out.
            assertEquals(listOf("POST users/me/google", "DELETE users/me"), calls)
            assertTrue(api.signedIn())
            assertEquals("refresh", store.current!!.refresh)
        }
    }

    @Test fun droppedReadCannotStartAChangeAndAStartedChangeCannotBeDropped() {
        val reading = ActionScope()
        assertTrue(reading.drop())
        assertTrue(runCatching { reading.beginWrite() }.exceptionOrNull() is CancellationException)
        var noticed = 0
        val writing = ActionScope { noticed++ }
        writing.beginWrite()
        writing.beginWrite()
        assertEquals(1, noticed)
        assertFalse(writing.drop())
    }
}
