package com.airang.app.hosted

import android.content.Context
import android.net.Uri
import androidx.compose.runtime.*
import androidx.core.content.edit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File

internal class MyServices(private val api: HostedApi, private val request: (suspend () -> Unit) -> Unit, val familyId: String? = null) {
    private val base get() = familyId?.let { "families/$it/favorite-places" } ?: "users/me/favorites"
    val saved = mutableStateMapOf<String, Boolean>()
    var items by mutableStateOf<List<JSONObject>?>(null)
    var cursor by mutableStateOf<String?>(null)
    var listKind by mutableStateOf<String?>(null)
        private set
    private var revision = 0L
    fun clear() {
        revision++
        saved.clear()
        items = null
        cursor = null
        listKind = null
    }
    private suspend fun page(kind: String?, after: String?): JSONObject {
        val query = "$base?limit=50" + (kind?.takeIf { familyId == null }?.let { "&kind=$it" } ?: "") +
            (after?.let { "&cursor=${Uri.encode(it)}" } ?: "")
        return JSONObject(api.request("GET", query))
    }
    fun openList() {
        listKind = null
        items = null
        cursor = null
    }
    suspend fun list(more: Boolean = false, kind: String? = listKind) {
        val startRevision = revision
        val response = page(kind, if (more) cursor ?: return else null)
        if (revision != startRevision) return
        val rows = response.getJSONArray("items").rows()
        listKind = kind
        items = if (more) (items.orEmpty() + rows).distinctBy { it.getString("id") } else rows
        rows.forEach { saved[it.getString("id")] = true }
        cursor = response.textOrNull("nextCursor")
    }
    suspend fun check(id: String) {
        val startRevision = revision
        val response = JSONObject(api.request("GET", "$base/$id"))
        require(response.getString("contentId") == id)
        if (revision == startRevision) saved[id] = response.getBoolean("favorite")
    }
    fun restore(row: JSONObject) = request {
        val id = row.getString("id")
        api.request("PUT", "$base/$id")
        revision++
        saved[id] = true
        if (listKind == null || listKind == row.optString("kind")) {
            items = (items.orEmpty() + row).distinctBy { it.getString("id") }.sortedBy { it.getString("id") }
        }
    }
    fun toggle(id: String, add: Boolean) = request {
        api.request(if (add) "PUT" else "DELETE", "$base/$id")
        revision++
        saved[id] = add
        if (!add) items = items?.filterNot { it.getString("id") == id }
    }
}

/** This device's opt-out is scoped to the signed-in account and removed with its data. */
internal class DeviceVoiceSetting(context: Context, user: String) {
    private val preferences = context.getSharedPreferences("hosted-account-ui", Context.MODE_PRIVATE)
    private val key = "allow-ai/$user"
    var enabled: Boolean
        get() = preferences.getBoolean(key, true)
        set(value) { preferences.edit { putBoolean(key, value) } }
}

/**
 * Signing out keeps the written drafts of that account, but no raw voice recording stays on the phone.
 * A sample that was waiting to be sent is deleted with the marks that would offer to send it again.
 */
internal fun clearPendingVoiceUploads(context: Context, user: String) {
    File(context.applicationInfo.dataDir, "shared_prefs").listFiles().orEmpty()
        .filter { it.name.startsWith("server-story_${user}_") && it.extension == "xml" }
        .forEach { file ->
            val prefs = context.getSharedPreferences(file.nameWithoutExtension, Context.MODE_PRIVATE)
            // A sample the server already holds keeps its marks, so it can still be withdrawn after signing in again.
            if (prefs.contains("uploadTarget") && !prefs.contains("media"))
                prefs.edit { remove("uploadTarget"); remove("uploadKey"); remove("linkKey") }
        }
    context.noBackupFilesDir.listFiles().orEmpty().filter { it.name.startsWith("story-upload-$user-") }.forEach { it.delete() }
}

internal suspend fun clearUserFiles(context: Context, user: String) = withContext(Dispatchers.IO) {
    val account = context.getSharedPreferences("hosted-account-ui", Context.MODE_PRIVATE)
    account.edit { account.all.keys.filter { user in it.split('/') }.forEach { remove(it) } }
    val drafts = context.getSharedPreferences("hosted-play-drafts", Context.MODE_PRIVATE)
    DraftPhotoGrants.update(context) {
        val edit = drafts.edit()
        drafts.all.keys.filter { it.startsWith("$user/") }.forEach(edit::remove)
        check(edit.commit())
    }
    FamilyRecordDrafts.clearUser(context, user)
    StoryCaptureStore.clearUser(context, user)
    File(context.applicationInfo.dataDir, "shared_prefs").listFiles().orEmpty()
        .filter { it.name.startsWith("server-story_${user}_") && it.extension == "xml" }
        .forEach { context.deleteSharedPreferences(it.nameWithoutExtension) }
    context.noBackupFilesDir.listFiles().orEmpty().filter { it.name.startsWith("story-upload-$user-") }.forEach { it.delete() }
}
