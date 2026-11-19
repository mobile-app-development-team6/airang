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
    fun clear() { saved.clear(); items = null; cursor = null }
    private suspend fun page(kind: String?, after: String?): JSONObject {
        val query = "$base?limit=50" + (kind?.takeIf { familyId == null }?.let { "&kind=$it" } ?: "") +
            (after?.let { "&cursor=${Uri.encode(it)}" } ?: "")
        return JSONObject(api.request("GET", query))
    }
    fun list(more: Boolean = false) = request {
        val response = page(null, if (more) cursor ?: return@request else null)
        val rows = response.getJSONArray("items").rows()
        items = if (more) (items.orEmpty() + rows).distinctBy { it.getString("id") } else rows
        rows.forEach { saved[it.getString("id")] = true }
        cursor = response.textOrNull("nextCursor")
    }
    fun check(id: String, kind: String) = request {
        var after: String? = null
        do {
            val r = page(kind, after)
            if (r.getJSONArray("items").rows().any { it.getString("id") == id }) { saved[id] = true; return@request }
            after = r.textOrNull("nextCursor")
        } while (after != null)
        saved[id] = false
    }
    fun toggle(id: String, add: Boolean) = request {
        api.request(if (add) "PUT" else "DELETE", "$base/$id")
        saved[id] = add
        if (!add) items = items?.filterNot { it.getString("id") == id }
    }
}

internal suspend fun clearUserFiles(context: Context, user: String) = withContext(Dispatchers.IO) {
    val account = context.getSharedPreferences("hosted-account-ui", Context.MODE_PRIVATE)
    account.edit { account.all.keys.filter { user in it.split('/') }.forEach { remove(it) } }
    val drafts = context.getSharedPreferences("hosted-play-drafts", Context.MODE_PRIVATE)
    drafts.edit { drafts.all.keys.filter { it.startsWith("$user/") }.forEach { remove(it) } }
    File(context.applicationInfo.dataDir, "shared_prefs").listFiles().orEmpty()
        .filter { it.name.startsWith("server-story_${user}_") && it.extension == "xml" }
        .forEach { context.deleteSharedPreferences(it.nameWithoutExtension) }
    context.noBackupFilesDir.listFiles().orEmpty().filter { it.name.startsWith("story-upload-$user-") }.forEach { it.delete() }
}
