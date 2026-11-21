package com.airang.app.hosted

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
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
    private val file = AtomicFile(File(context.noBackupFilesDir, "hosted-session.v1"))
    private val alias = "airang.hosted.session.v1"
    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }
    private fun readEncrypted(): JSONObject? {
        val bytes = try { file.readFully() } catch (_: java.io.FileNotFoundException) { return null }
        if (bytes.size <= 28) {
            clear()
            return null
        }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        try {
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes.copyOfRange(0, 12)))
            val data = JSONObject(String(cipher.doFinal(bytes, 12, bytes.size - 12), Charsets.UTF_8))
            return data
        } catch (_: java.security.GeneralSecurityException) {
            clear()
            return null
        }
    }
    override fun load(): Tokens? = readEncrypted()?.takeIf { it.has("access") }?.let {
        // Older vaults have no session ID. Keep a stable ID until their next rotation.
        Tokens(it.getString("access"), it.getString("refresh"), it.getLong("expiry"),
            it.textOrNull("sessionId") ?: java.util.UUID.nameUUIDFromBytes(it.getString("refresh").toByteArray()).toString())
    }
    fun deletion(): JSONObject? = readEncrypted()?.optJSONObject("deletion")
    fun saveDeletion(row: JSONObject) = writeEncrypted(json("deletion" to row))
    override fun save(tokens: Tokens) = writeEncrypted(json("access" to tokens.access, "refresh" to tokens.refresh, "expiry" to tokens.expiresAt, "sessionId" to tokens.sessionId))
    private fun writeEncrypted(payload: JSONObject) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        check(cipher.iv.size == 12)
        val encrypted = cipher.iv + cipher.doFinal(payload.toString().toByteArray(Charsets.UTF_8))
        val output = file.startWrite()
        try { output.write(encrypted); file.finishWrite(output) }
        catch (e: Exception) { file.failWrite(output); throw e }
    }
    override fun clear() = file.delete()
}
