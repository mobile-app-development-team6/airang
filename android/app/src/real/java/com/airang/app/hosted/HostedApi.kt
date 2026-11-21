package com.airang.app.hosted

import java.net.HttpURLConnection
import java.net.URL
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

internal const val HOSTED_API_BASE = "https://airang-backend-7m7p.onrender.com/api/v1"

internal fun json(vararg fields: Pair<String, Any>) = JSONObject().apply { fields.forEach { (name, value) -> put(name, value) } }
internal fun JSONArray.rows() = List(length(), ::getJSONObject)
internal class ApiError(val status: Int, val code: String, val retryAfterSeconds: Long? = null) : Exception(code)
internal fun interface Transport {
    fun send(method: String, path: String, body: JSONObject?, bearer: String?): String
}
internal interface MediaTransport {
    fun upload(path: String, key: String, purpose: String, wav: ByteArray, bearer: String): String
    fun audio(id: String, bearer: String): ByteArray
}

internal class RenderTransport : Transport, MediaTransport {
    override fun send(method: String, path: String, body: JSONObject?, bearer: String?): String =
        exchange(method, path, bearer, body?.toString()?.toByteArray(), "application/json; charset=utf-8").toString(Charsets.UTF_8)

    override fun upload(path: String, key: String, purpose: String, wav: ByteArray, bearer: String): String {
        val mime = if (purpose == "image") photoType(wav) else { require(purpose in setOf("voice", "recording")); "audio/wav" }
        val boundary = "airang-" + java.util.UUID.randomUUID()
        val prefix = buildString {
            for ((name, value) in listOf("purpose" to purpose, "idempotencyKey" to key)) {
                append("--$boundary\r\nContent-Disposition: form-data; name=\"$name\"\r\n\r\n$value\r\n")
            }
            append("--$boundary\r\nContent-Disposition: form-data; name=\"file\"; filename=\"upload\"\r\nContent-Type: $mime\r\n\r\n")
        }
        val body = prefix.toByteArray() + wav + "\r\n--$boundary--\r\n".toByteArray()
        return exchange("POST", path, bearer, body, "multipart/form-data; boundary=$boundary").toString(Charsets.UTF_8)
    }

    override fun audio(id: String, bearer: String) = exchange("GET", "media/$id/content", bearer, null, null)

    fun publicPhoto(id: String) = exchange("GET", "public/review-images/$id", null, null, null)
    fun deletionStatus(id: String, receipt: String): JSONObject = JSONObject(
        exchange("GET", "account-deletions/$id", null, null, null, receipt).toString(Charsets.UTF_8))
    private fun exchange(method: String, path: String, bearer: String?, body: ByteArray?, type: String?, receipt: String? = null): ByteArray {
        val connection = URL("$HOSTED_API_BASE/$path").openConnection() as HttpURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = 20_000
            connection.readTimeout = 90_000
            connection.requestMethod = method
            if (bearer != null) connection.setRequestProperty("Authorization", "Bearer $bearer")
            if (receipt != null) connection.setRequestProperty("X-Deletion-Receipt", receipt)
            if (body != null) {
                connection.doOutput = true
                connection.setFixedLengthStreamingMode(body.size)
                connection.setRequestProperty("Content-Type", type)
                connection.outputStream.use { it.write(body) }
            }
            val status = connection.responseCode
            if (status !in 200..299) {
                val raw = connection.errorStream?.bufferedReader()?.use { it.readText() }
                val retryAfter = connection.getHeaderField("Retry-After")?.toLongOrNull()?.takeIf { it >= 0 }
                throw ApiError(status, runCatching { JSONObject(raw.orEmpty()).optString("code") }.getOrDefault(""), retryAfter)
            }
            return if (status == 204) byteArrayOf() else connection.inputStream.use { it.readBytes() }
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
    suspend fun authenticate(email: String, password: String, name: String?, consents: JSONArray? = null) = locked {
        val body = json("email" to email.trim(), "password" to password)
        if (name != null) body.put("displayName", name.trim())
        if (name != null && consents != null) body.put("consents",consents)
        persist(transport.send("POST", if (name == null) "auth/login" else "auth/register", body, null))
        Unit
    }
    suspend fun publicRequest(method:String,path:String,body:JSONObject?=null)=withContext(Dispatchers.IO){transport.send(method,path,body,null)}
    suspend fun googleLogin(body:JSONObject)=locked{persist(transport.send("POST","auth/google",body,null));Unit}
    private fun rotate(tokens: Tokens): Tokens = try {
        persist(transport.send("POST", "auth/refresh", json("refreshToken" to tokens.refresh), null))
    } catch (e: ApiError) {
        if (e.status == 401) { store.clear(); throw ApiError(401, "SESSION_EXPIRED") }
        throw e
    }
    private fun <T> authorized(send: (String) -> T): T {
        var tokens = store.load() ?: throw ApiError(401, "SESSION_EXPIRED")
        if (tokens.expiresAt <= now() + 30_000) tokens = rotate(tokens)
        return try { send(tokens.access) }
        catch (e: ApiError) {
            if (e.status != 401 || e.code == "INVALID_CREDENTIALS") throw e
            val renewed = rotate(tokens)
            try { send(renewed.access) }
            catch (retry: ApiError) {
                if (retry.status != 401 || retry.code == "INVALID_CREDENTIALS") throw retry
                store.clear()
                throw ApiError(401, "SESSION_EXPIRED")
            }
        }
    }
    suspend fun request(method: String, path: String, body: JSONObject? = null) = locked { authorized { transport.send(method, path, body, it) } }
    suspend fun upload(family: String, key: String, purpose: String, wav: ByteArray) = locked {
        authorized { media.upload("families/$family/media", key, purpose, wav, it) }
    }
    private val media: MediaTransport get() = checkNotNull(transport as? MediaTransport)
    suspend fun audio(id: String) = locked { authorized { media.audio(id, it) } }
    suspend fun publicPhoto(id: String) = withContext(Dispatchers.IO) { RenderTransport().publicPhoto(id) }
    // The local session is gone before any network call. Revocation only uses the detached pair.
    suspend fun detachSession(): Tokens? = locked { store.load()?.also { store.clear() } }

    suspend fun revokeDetached(tokens: Tokens) = withContext(Dispatchers.IO) {
        try {
            transport.send("POST", "auth/logout", null, tokens.access)
        } catch (e: ApiError) {
            if (e.status != 401) throw e
            val refreshed = try {
                JSONObject(transport.send("POST", "auth/refresh", json("refreshToken" to tokens.refresh), null))
            } catch (refresh: ApiError) {
                if (refresh.status == 401) return@withContext
                throw refresh
            }
            transport.send("POST", "auth/logout", null, refreshed.getString("accessToken"))
        }
        Unit
    }

    suspend fun logout() { detachSession()?.let { revokeDetached(it) } }
}
