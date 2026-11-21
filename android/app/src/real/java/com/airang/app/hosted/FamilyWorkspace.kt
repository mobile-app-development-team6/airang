package com.airang.app.hosted

import android.content.Context
import android.net.Uri
import androidx.compose.runtime.*
import androidx.core.content.edit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.security.MessageDigest
import java.time.LocalDate
import java.time.ZoneId

internal fun JSONObject.textOrNull(key: String): String? = if (isNull(key)) null else getString(key).takeIf { it.isNotBlank() }
internal fun JSONObject.ids(key: String): List<String> = optJSONArray(key)?.let { a -> List(a.length(), a::getString) }.orEmpty()
internal val korea: ZoneId = ZoneId.of("Asia/Seoul")
internal fun elapsedLabel(seconds: Long) = "${seconds / 60}분 ${seconds % 60}초"

internal class FamilyWorkspace(val context: Context, val family: FamilyDetails, val user: String,
    val api: HostedApi, val my: MyServices, val request: (suspend () -> Unit) -> Unit, val close: () -> Unit) {
    val drafts = FamilyRecordDrafts(context, user, family.family.id)
    var entry by mutableStateOf<FamilyEntryDraft?>(null)
        private set
    private var resumedFromList = false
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

    private var uploadDraft: String? = null
    private val uploadedPhotos = mutableMapOf<String, String>()

    fun forgetUploadedPhoto(uri: String) { uploadedPhotos.remove(uri) }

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
    fun detail(id: String, edit: Boolean = false) = request { loadDetail(id, edit) }

    suspend fun loadDetail(id: String, edit: Boolean = false) {
        record = get("$familyPath/activities/$id")
        if (edit && record!!.getString("authorId") == user) editor(true) else screen = "detail"
    }
    fun editor(edit: Boolean) {
        val row = record.takeIf { edit }
        val duration = row?.optInt("durationSeconds", 60) ?: 60
        val day = row?.textOrNull("happenedAt")?.let { java.time.Instant.parse(it).atZone(korea).toLocalDate() } ?: LocalDate.now(korea)
        val fields = FamilyEntryFields(row?.optString("childId") ?: family.children.firstOrNull()?.id.orEmpty(),
            day.toString(), row?.optString("title").orEmpty(), (duration / 60).toString(),
            (duration % 60).takeIf { it > 0 }?.toString().orEmpty(), row?.optString("reaction").orEmpty(),
            row?.optString("memo").orEmpty(), photos = row?.ids("photoMediaIds").orEmpty())
        val slot = row?.let { "edit/" + it.getString("id") } ?: "memory"
        openEntry(drafts.saved[slot] ?: FamilyEntryDraft(slot, fields, originalRecord = row?.toString()), false)
    }

    fun startVisit(place: JSONObject?, child: String) {
        val fields = FamilyEntryFields(child, LocalDate.now(korea).toString(), place?.optString("title").orEmpty(),
            area = place?.textOrNull("neighborhood").orEmpty())
        val slot = "visit/" + (place?.getString("id") ?: "manual")
        openEntry(drafts.saved[slot] ?: FamilyEntryDraft(slot, fields, originalPlace = place?.toString()), false)
    }

    fun resumeEntry(slot: String) { drafts.saved[slot]?.let { openEntry(it, true) } }

    private fun openEntry(draft: FamilyEntryDraft, resumed: Boolean) {
        val original = draft.originalRecord?.let(::JSONObject)
        if (original?.textOrNull("authorId")?.let { it != user } == true ||
            original?.textOrNull("familyId")?.let { it != family.family.id } == true) return
        entry = draft
        resumedFromList = resumed
        uploadDraft = draft.key
        uploadedPhotos.clear()
        uploadedPhotos.putAll(draft.uploads)
        editing = original != null
        if (draft.isVisit) {
            outings.child = draft.fields.child
            outings.place = draft.originalPlace?.let(::JSONObject)
            screen = "visit"
        } else {
            record = original
            screen = "editor"
        }
    }

    fun changeEntry(selected: Set<String> = emptySet(), change: (FamilyEntryFields) -> FamilyEntryFields) {
        val current = entry ?: return
        if (current.pendingCreate != null) return
        val fields = change(current.fields)
        if (fields == current.fields) return
        val next = current.copy(fields = fields, uploads = current.uploads.filterKeys { it in fields.files })
        drafts.write(next, selected)
        entry = next
        if (next.isVisit) outings.child = fields.child
        uploadedPhotos.keys.retainAll(fields.files.toSet())
    }

    private fun rememberUpload(key: String, uri: String, id: String) {
        val current = entry ?: return
        if (current.key != key || uri !in current.fields.files) return
        val next = current.copy(uploads = current.uploads + (uri to id))
        drafts.write(next)
        entry = next
    }

    suspend fun createEntry(path: String, fields: JSONObject, draftKey: String): JSONObject {
        val current = entry?.takeIf { it.key == draftKey } ?: return create(path, fields)
        // Freeze the first POST before sending it. A lost response, including process death,
        // must replay the same body and key even if the server already created the activity.
        val frozen = current.pendingCreate ?: fields.toString().also { body ->
            val waiting = current.copy(pendingCreate = body)
            drafts.write(waiting)
            entry = waiting
        }
        try {
            return JSONObject(api.request("POST", path, JSONObject(frozen).put("idempotencyKey", draftKey)))
        } catch (e: ApiError) {
            if (e.status in 400..499 && e.status != 408 && e.code != "IDEMPOTENCY_CONFLICT") {
                val restored = current.copy(pendingCreate = null)
                drafts.write(restored)
                entry = restored
            }
            throw e
        }
    }

    fun finishEntry() {
        entry?.let { drafts.clear(it.slot, it.key) }
        entry = null
        uploadedPhotos.clear()
    }

    fun reloadEditedRecord() = request {
        val updated = get("$familyPath/activities/" + checkNotNull(record).getString("id"))
        finishEntry()
        record = updated
        screen = "detail"
    }

    fun save(body: JSONObject, photos: List<String>, files: List<String>, draft: String) = request {
        if (uploadDraft != draft) {
            uploadedPhotos.clear()
            uploadDraft = draft
        }
        uploadedPhotos.keys.retainAll(files.toSet())
        val uploaded = files.mapIndexed { index, uri ->
            uploadedPhotos[uri] ?: try {
                uploadPhoto(Uri.parse(uri), draft).also {
                    uploadedPhotos[uri] = it
                    rememberUpload(draft, uri, it)
                }
            } catch (e: Exception) {
                throw e.forSelectedPhoto(index + 1)
            }
        }
        val photoIds = (photos + uploaded).distinct()
        val payload = JSONObject(body.toString()).put("photoMediaIds", JSONArray(photoIds))
        record = if (editing) {
            val current = checkNotNull(record)
            payload.put("version", current.getInt("version"))
            JSONObject(api.request("PATCH", "$familyPath/activities/${current.getString("id")}", payload))
        } else createEntry("$familyPath/activities", payload.put("kind", "memory"), draft)
        finishEntry()
        screen = "detail"
    }

    suspend fun visitPhoto(uri: String, key: String): String {
        val cached = entry?.takeIf { it.key == key }?.uploads?.get(uri)
        return cached ?: uploadPhoto(Uri.parse(uri), key).also { rememberUpload(key, uri, it) }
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
            "editor" -> {
                finishEntry()
                if (editing && !resumedFromList) screen = "detail" else close()
            }
            "places" -> if (outings.browsingReviewArea) screen = "public" else outings.conditions()
            "community", "familyFavorites" -> outings.conditions()
            "place" -> if (outings.placeFromFavorite) close() else screen = "places"
            "visit" -> {
                finishEntry()
                if (resumedFromList) close() else screen = if (outings.place == null) "outingConditions" else "place"
            }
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

internal class PhotoAttachmentError(val feedback: String, cause: Throwable? = null) :
    IllegalArgumentException(feedback, cause)

private const val unreadablePhoto = "파일을 읽을 수 없어요. 사진을 다시 선택해 주세요."
private const val oversizedPhoto = "용량이 10MB를 넘어요. 더 작은 사진으로 교체해 주세요."
private const val unsupportedPhoto = "읽을 수 있는 JPG, PNG 또는 WebP 사진으로 교체해 주세요."

private fun Exception.forSelectedPhoto(number: Int): Exception {
    val advice = when {
        this is PhotoAttachmentError -> feedback
        this is IOException -> "연결을 확인한 뒤 다시 저장해 주세요."
        this is ApiError && status == 429 -> "요청이 많아요. 잠시 뒤 다시 저장해 주세요."
        this is ApiError && status == 413 -> oversizedPhoto
        this is ApiError && code == "INVALID_MEDIA" -> unsupportedPhoto
        else -> return this
    }
    return PhotoAttachmentError("선택한 사진 ${number}번을 첨부하지 못했어요. $advice", this)
}

internal fun readPhoto(context: Context, uri: Uri): ByteArray {
    if (uri.scheme != "content") throw PhotoAttachmentError(unreadablePhoto)
    val limit = 10 * 1024 * 1024
    val data = java.io.ByteArrayOutputStream()
    try {
        val input = context.contentResolver.openInputStream(uri) ?: throw PhotoAttachmentError(unreadablePhoto)
        input.use { stream ->
            val chunk = ByteArray(8192)
            while (true) {
                val n = stream.read(chunk)
                if (n < 0) break
                if (data.size() + n > limit) throw PhotoAttachmentError(oversizedPhoto)
                data.write(chunk, 0, n)
            }
        }
    } catch (e: IOException) {
        throw PhotoAttachmentError(unreadablePhoto, e)
    } catch (e: SecurityException) {
        throw PhotoAttachmentError(unreadablePhoto, e)
    }
    return data.toByteArray().also { photoType(it) }
}

internal fun photoType(bytes: ByteArray): String {
    if (bytes.size >= 3 && bytes[0] == 0xff.toByte() && bytes[1] == 0xd8.toByte() && bytes[2] == 0xff.toByte()) return "image/jpeg"
    if (bytes.size >= 8 && bytes.take(8).toByteArray().contentEquals(byteArrayOf(-119,80,78,71,13,10,26,10))) return "image/png"
    if (bytes.size >= 12 && String(bytes, 0, 4) == "RIFF" && String(bytes, 8, 4) == "WEBP") return "image/webp"
    throw PhotoAttachmentError(unsupportedPhoto)
}
