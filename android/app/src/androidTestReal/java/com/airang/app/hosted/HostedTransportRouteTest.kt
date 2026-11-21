package com.airang.app.hosted

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class HostedTransportRouteTest {
    @Test fun publicApiAndImagesUseTheSameTransportWithoutAccountCredentials() = runBlocking {
        val calls = mutableListOf<String>()
        val bytes = byteArrayOf(3, 4)
        val transport = object : Transport, PublicPhotoTransport {
            override fun send(method: String, path: String, body: JSONObject?, bearer: String?): String {
                check(bearer == null)
                calls += path
                return "{}"
            }

            override suspend fun publicPhoto(id: String): ByteArray {
                calls += id
                return bytes
            }
        }
        val api = HostedApi(transport, MemorySessions())
        api.publicRequest("GET", "auth/options")
        assertArrayEquals(bytes, api.publicPhoto("photo"))
        assertEquals(listOf("auth/options", "photo"), calls)
    }
}
