package com.airang.app.hosted

import java.net.HttpURLConnection
import java.net.URL
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

internal fun json(vararg fields: Pair<String, Any>) = JSONObject().apply { fields.forEach { (name, value) -> put(name, value) } }
internal fun JSONArray.rows() = List(length(), ::getJSONObject)
internal class ApiError(val status: Int, val code: String) : Exception(code)
internal fun interface Transport {
    fun send(method: String, path: String, body: JSONObject?, bearer: String?): String
}
internal class RenderTransport : Transport {
    override fun send(method: String, path: String, body: JSONObject?, bearer: String?): String {
        val connection = URL("https://airang-backend-7m7p.onrender.com/api/v1/$path").openConnection() as HttpURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = 20_000
            connection.readTimeout = 90_000
            connection.requestMethod = method
            connection.setRequestProperty("Accept", "application/json")
            if (bearer != null) connection.setRequestProperty("Authorization", "Bearer $bearer")
            if (body != null) {
                val bytes = body.toString().toByteArray(Charsets.UTF_8)
                connection.doOutput = true
                connection.setFixedLengthStreamingMode(bytes.size)
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                connection.outputStream.use { it.write(bytes) }
            }
            val status = connection.responseCode
            if (status !in 200..299) {
                val raw = connection.errorStream?.bufferedReader()?.use { it.readText() }
                throw ApiError(status, runCatching { JSONObject(raw.orEmpty()).optString("code") }.getOrDefault(""))
            }
            return if (status == 204) "" else connection.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally { connection.disconnect() }
    }
}

internal class HostedApi(private val transport: Transport, private val store: SessionStore, private val now: () -> Long = System::currentTimeMillis) {
    // Refresh tokens are single use. Serialize rotation, credential replacement and logout.
    private companion object {
        // Activity instances in the same process can share the on-disk session.
        val gate = Mutex()
    }
    private suspend fun <T> locked(action: () -> T) = withContext(Dispatchers.IO) { gate.withLock { action() } }
    suspend fun signedIn() = locked { store.load() != null }
    private fun persist(raw: String): Tokens {
        val response = JSONObject(raw)
        return Tokens(response.getString("accessToken"), response.getString("refreshToken"),
            now() + response.getLong("expiresIn") * 1000).also(store::save)
    }
    suspend fun authenticate(email: String, password: String, name: String?) = locked {
        val body = json("email" to email.trim(), "password" to password)
        if (name != null) body.put("displayName", name.trim())
        persist(transport.send("POST", if (name == null) "auth/login" else "auth/register", body, null))
        Unit
    }
    private fun rotate(tokens: Tokens): Tokens = try {
        persist(transport.send("POST", "auth/refresh", json("refreshToken" to tokens.refresh), null))
    } catch (e: ApiError) {
        if (e.status == 401) { store.clear(); throw ApiError(401, "SESSION_EXPIRED") }
        throw e
    }
    private fun authorized(method: String, path: String, body: JSONObject?): String {
        var tokens = store.load() ?: throw ApiError(401, "SESSION_EXPIRED")
        if (tokens.expiresAt <= now() + 30_000) tokens = rotate(tokens)
        return try { transport.send(method, path, body, tokens.access) }
        catch (e: ApiError) {
            if (e.status != 401) throw e
            val renewed = rotate(tokens)
            try { transport.send(method, path, body, renewed.access) }
            catch (retry: ApiError) {
                if (retry.status != 401) throw retry
                store.clear()
                throw ApiError(401, "SESSION_EXPIRED")
            }
        }
    }
    suspend fun request(method: String, path: String, body: JSONObject? = null) = locked { authorized(method, path, body) }
    suspend fun logout() = locked { authorized("POST", "auth/logout", null); store.clear() }
}
