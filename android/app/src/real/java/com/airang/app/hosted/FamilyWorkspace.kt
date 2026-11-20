package com.airang.app.hosted

import android.content.Context
import android.net.Uri
import androidx.compose.runtime.*
import androidx.core.content.edit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.time.LocalDate
import java.time.ZoneId

internal fun JSONObject.textOrNull(key: String): String? = if (isNull(key)) null else getString(key).takeIf { it.isNotBlank() }
internal fun JSONObject.ids(key: String): List<String> = optJSONArray(key)?.let { a -> List(a.length(), a::getString) }.orEmpty()
internal val korea: ZoneId = ZoneId.of("Asia/Seoul")
internal fun elapsedLabel(seconds: Long) = "${seconds / 60}분 ${seconds % 60}초"

internal class FamilyWorkspace(val context: Context, val family: FamilyDetails, val user: String,
    val api: HostedApi, val my: MyServices, val request: (suspend () -> Unit) -> Unit, val close: () -> Unit) {
    val outings = OutingWorkspace(this)
    val sharedPlaces = MyServices(api,request,family.family.id)
    val familyPath = "families/${family.family.id}"
    var screen by mutableStateOf("home")
    var dashboard by mutableStateOf<JSONObject?>(null)
    var report by mutableStateOf<JSONObject?>(null)
    var week by mutableStateOf(LocalDate.now(korea))
    var record by mutableStateOf<JSONObject?>(null)
    var editing by mutableStateOf(false)
    private val pending = context.getSharedPreferences("family-writes", Context.MODE_PRIVATE)

    suspend fun get(path: String) = JSONObject(api.request("GET", path))
    suspend fun create(path: String, fields: JSONObject): JSONObject {
        // Persist the key before transmission. Re-entering the same input after a lost response reuses it.
        val slot = digest("$user/$path/$fields".toByteArray())
        val key = withContext(Dispatchers.IO) {
            pending.getString(slot, null) ?: requestKey().also { check(pending.edit().putString(slot, it).commit()) }
        }
        val body = JSONObject(fields.toString()).put("idempotencyKey", key)
        val result = JSONObject(api.request("POST", path, body))
        pending.edit { remove(slot) }
        return result
    }
    fun home() = request {
        dashboard = null
        dashboard = get("$familyPath/dashboard")
    }
    var requestedWeek by mutableStateOf(week)
        private set
    fun weekly(date: LocalDate) = request {
        requestedWeek = date
        if (screen != "weekly") {
            report = null
            week = date.with(java.time.DayOfWeek.MONDAY)
            screen = "weekly"
        }
        report = get("$familyPath/weekly-report?weekOf=$date")
        week = LocalDate.parse(report!!.getString("weekStart"))
    }
    fun detail(id: String, edit: Boolean = false) = request {
        record = get("$familyPath/activities/$id")
        if (edit && record!!.getString("authorId") == user) editor(true) else screen = "detail"
    }
    fun editor(edit: Boolean) { editing = edit; screen = "editor" }
    fun save(body: JSONObject, photos: List<String>, files: List<String>, draft: String) = request {
        val uploaded = files.map { uploadPhoto(Uri.parse(it), draft) }
        val payload = JSONObject(body.toString()).put("photoMediaIds", JSONArray(photos + uploaded))
        record = if (editing) {
            val current = checkNotNull(record)
            payload.put("version", current.getInt("version"))
            JSONObject(api.request("PATCH", "$familyPath/activities/${current.getString("id")}", payload))
        } else create("$familyPath/activities", payload.put("kind", "memory"))
        screen = "detail"
    }
    suspend fun uploadPhoto(uri: Uri, draft: String): String {
        val bytes = withContext(Dispatchers.IO) { readPhoto(context, uri) }
        val key = java.util.UUID.nameUUIDFromBytes(("$draft/" + digest(bytes)).toByteArray()).toString()
        return JSONObject(api.upload(family.family.id, key, "image", bytes)).getString("id")
    }
    fun remove() = request {
        val row = checkNotNull(record)
        api.request("DELETE", "$familyPath/activities/${row.getString("id")}?version=${row.getInt("version")}")
        record = null
        screen = "home"
    }
    fun back() {
        when (screen) {
            "editor" -> if (editing) screen = "detail" else close()
            "places" -> if (outings.browsingReviewArea) screen = "public" else outings.conditions()
            "community", "familyFavorites" -> outings.conditions()
            "place" -> if (outings.placeFromFavorite) close() else screen = "places"
            "visit" -> screen = if (outings.place == null) "outingConditions" else "place"
            "draft" -> screen = outings.draftOrigin
            "reviewEdit" -> screen = "preview"
            "preview" -> if (outings.previewOrigin == "mine") outings.mine() else screen = outings.previewOrigin
            "mine", "public" -> outings.community()
            "reported", "reportReview" -> screen = "public"
            else -> close()
        }
    }
}
private fun digest(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

internal fun readPhoto(context: Context, uri: Uri): ByteArray {
    require(uri.scheme == "content")
    val limit = 10 * 1024 * 1024
    val data = java.io.ByteArrayOutputStream()
    context.contentResolver.openInputStream(uri)!!.use { stream ->
        val chunk = ByteArray(8192)
        while (true) {
            val n = stream.read(chunk)
            if (n < 0) break
            require(data.size() + n <= limit) { "Image too large" }
            data.write(chunk, 0, n)
        }
    }
    return data.toByteArray().also { photoType(it) }
}

internal fun photoType(bytes: ByteArray): String {
    if (bytes.size >= 3 && bytes[0] == 0xff.toByte() && bytes[1] == 0xd8.toByte() && bytes[2] == 0xff.toByte()) return "image/jpeg"
    if (bytes.size >= 8 && bytes.take(8).toByteArray().contentEquals(byteArrayOf(-119,80,78,71,13,10,26,10))) return "image/png"
    if (bytes.size >= 12 && String(bytes, 0, 4) == "RIFF" && String(bytes, 8, 4) == "WEBP") return "image/webp"
    throw IllegalArgumentException("Unsupported image")
}
