package com.airang.app.hosted

import android.content.Context
import org.json.JSONObject

internal class Tokens(val access: String, val refresh: String, val expiresAt: Long,
    val sessionId: String = java.util.UUID.randomUUID().toString())
internal interface SessionStore {
    fun load(): Tokens?
    fun save(tokens: Tokens)
    fun clear()
}

/** Store the rotated pair together, authenticated and encrypted with an app-specific Android Keystore key. */
internal class SessionVault(context: Context) : SessionStore {
    private val file = EncryptedJsonFile(context, "hosted-session.v1", "airang.hosted.session.v1")

    override fun load(): Tokens? = file.read()?.takeIf { it.has("access") }?.let {
        // Older vaults have no session ID. Keep a stable ID until their next rotation.
        Tokens(it.getString("access"), it.getString("refresh"), it.getLong("expiry"),
            it.textOrNull("sessionId") ?: java.util.UUID.nameUUIDFromBytes(it.getString("refresh").toByteArray()).toString())
    }
    fun deletion(): JSONObject? = file.read()?.optJSONObject("deletion")
    fun saveDeletion(row: JSONObject) = file.write(json("deletion" to row))
    override fun save(tokens: Tokens) = file.write(json("access" to tokens.access, "refresh" to tokens.refresh, "expiry" to tokens.expiresAt, "sessionId" to tokens.sessionId))
    override fun clear() = file.clear()
}
