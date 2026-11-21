package com.airang.app.hosted

import java.net.HttpURLConnection
import java.net.URL
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

internal const val HOSTED_API_BASE = com.airang.app.BuildConfig.API_BASE_URL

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

internal fun interface PublicPhotoTransport {
    suspend fun publicPhoto(id: String): ByteArray
}

internal class RenderTransport : Transport, MediaTransport, PublicPhotoTransport {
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

    override suspend fun publicPhoto(id: String) = read("public/review-images/$id", null)
    fun deletionStatus(id: String, receipt: String): JSONObject = JSONObject(
        exchange("GET", "account-deletions/$id", null, null, null, receipt).toString(Charsets.UTF_8))
    private fun connection(path: String) = URL("$HOSTED_API_BASE/$path").openConnection() as HttpURLConnection

    suspend fun read(path: String, bearer: String?): ByteArray = withContext(Dispatchers.IO) {
        suspendCancellableCoroutine { continuation ->
            val connection = connection(path)
            continuation.invokeOnCancellation { connection.disconnect() }
            try {
                if (continuation.isActive) continuation.resume(exchange("GET", bearer, null, null, null, connection))
            } catch (e: Exception) {
                continuation.resumeWithException(e)
            }
        }
    }

    private fun exchange(method: String, path: String, bearer: String?, body: ByteArray?, type: String?, receipt: String? = null) =
        exchange(method, bearer, body, type, receipt, connection(path))

    private fun exchange(method: String, bearer: String?, body: ByteArray?, type: String?, receipt: String?, connection: HttpURLConnection): ByteArray {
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
    private companion object {
        // Activity instances may share a vault. A rotation must finish even if its first reader leaves.
        val gate = Mutex()
        val refreshes = mutableMapOf<String, Deferred<Tokens>>()
        val refreshScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val expired = MutableStateFlow<String?>(null)
    }
    val expiredSession = expired.asStateFlow()

    private fun expire(tokens: Tokens) {
        store.clear()
        expired.value = tokens.sessionId
    }

    suspend fun sessionId() = locked { store.load()?.sessionId }
    private suspend fun <T> locked(action: () -> T) = withContext(Dispatchers.IO) { gate.withLock { action() } }
    suspend fun signedIn() = locked { store.load() != null }
    private fun persist(raw: String, sessionId: String = java.util.UUID.randomUUID().toString()): Tokens {
        val response = JSONObject(raw)
        return Tokens(response.getString("accessToken"), response.getString("refreshToken"),
            now() + response.getLong("expiresIn") * 1000, sessionId).also(store::save)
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
    private fun currentSession(previous: Tokens): Tokens {
        val current = store.load()
        if (current == null || current.sessionId != previous.sessionId) throw CancellationException("Session changed")
        return current
    }

    private suspend fun refresh(tokens: Tokens): Tokens {
        try {
            val raw = transport.send("POST", "auth/refresh", json("refreshToken" to tokens.refresh), null)
            return gate.withLock {
                currentSession(tokens)
                persist(raw, tokens.sessionId)
            }
        } catch (e: ApiError) {
            if (e.status != 401) throw e
            gate.withLock {
                currentSession(tokens)
                expire(tokens)
            }
            throw ApiError(401, "SESSION_EXPIRED")
        } finally {
            gate.withLock { refreshes.remove(tokens.sessionId) }
        }
    }

    private suspend fun credentials(rejected: Tokens? = null): Tokens {
        val pending = gate.withLock {
            val current = if (rejected == null) store.load() ?: throw ApiError(401, "SESSION_EXPIRED")
                else currentSession(rejected)
            if (rejected != null && current.refresh != rejected.refresh) return current
            if (rejected == null && current.expiresAt > now() + 30_000) return current
            refreshes.getOrPut(current.sessionId) { refreshScope.async { refresh(current) } }
        }
        return pending.await()
    }

    private suspend fun <T> authorized(send: suspend (String) -> T): T = withContext(Dispatchers.IO) {
        var tokens = credentials()
        val result = try {
            send(tokens.access)
        } catch (e: ApiError) {
            if (e.status != 401 || e.code == "INVALID_CREDENTIALS") {
                gate.withLock { currentSession(tokens) }
                throw e
            }
            tokens = credentials(rejected = tokens)
            try { send(tokens.access) }
            catch (retry: ApiError) {
                gate.withLock {
                    val current = currentSession(tokens)
                    if (retry.status == 401 && retry.code != "INVALID_CREDENTIALS" && current.refresh == tokens.refresh) {
                        expire(tokens)
                        throw ApiError(401, "SESSION_EXPIRED")
                    }
                }
                throw retry
            }
        } catch (e: java.io.IOException) {
            gate.withLock { currentSession(tokens) }
            throw e
        }
        // A slow request for a family or account which just signed out must never update the new UI.
        gate.withLock { currentSession(tokens) }
        result
    }

    suspend fun request(method: String, path: String, body: JSONObject? = null) = authorized { token ->
        if (method == "GET" && transport is RenderTransport) transport.read(path, token).toString(Charsets.UTF_8)
        else runInterruptible { transport.send(method, path, body, token) }
    }
    suspend fun upload(family: String, key: String, purpose: String, wav: ByteArray) = authorized {
        media.upload("families/$family/media", key, purpose, wav, it)
    }
    private val media: MediaTransport get() = checkNotNull(transport as? MediaTransport)
    suspend fun audio(id: String) = authorized { token ->
        if (transport is RenderTransport) transport.read("media/$id/content", token)
        else runInterruptible { media.audio(id, token) }
    }
    suspend fun publicPhoto(id: String) = checkNotNull(transport as? PublicPhotoTransport).publicPhoto(id)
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
