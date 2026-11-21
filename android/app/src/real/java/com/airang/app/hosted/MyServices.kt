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
    // Both favorite APIs order by content ID. Retain server-issued page boundaries to avoid
    // scanning earlier pages again; membership itself is always checked against fresh data.
    private val pageCursors = mutableMapOf<String?, java.util.TreeMap<String, String>>()
    private var revision = 0L
    fun clear() {
        revision++
        saved.clear()
        pageCursors.clear()
        items = null
        cursor = null
        listKind = null
    }
    private fun rememberCursor(kind: String?, rows: List<JSONObject>, next: String?) {
        if (next != null && rows.isNotEmpty()) {
            pageCursors.getOrPut(if (familyId == null) kind else null) { java.util.TreeMap() }[rows.last().getString("id")] = next
        }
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
        rememberCursor(kind, rows, cursor)
    }
    suspend fun check(id: String, kind: String) {
        val startRevision = revision
        val scope = if (familyId == null) kind else null
        var after = pageCursors[scope]?.lowerEntry(id)?.value
        val visited = mutableSetOf<String?>()
        while (visited.add(after)) {
            val response = page(kind, after)
            if (revision != startRevision) return
            val rows = response.getJSONArray("items").rows()
            val next = response.textOrNull("nextCursor")
            rememberCursor(kind, rows, next)
            val found = rows.any { it.getString("id") == id }
            if (found || next == null || rows.lastOrNull()?.getString("id")?.let { it >= id } == true) {
                saved[id] = found
                return
            }
            after = next
        }
        throw java.io.IOException("Invalid favorites cursor")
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
