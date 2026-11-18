package com.airang.app.hosted

import androidx.test.platform.app.InstrumentationRegistry
import java.io.IOException
import java.util.UUID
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
}
