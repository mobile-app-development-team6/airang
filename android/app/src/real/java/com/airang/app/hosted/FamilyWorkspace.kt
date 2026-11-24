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
/** A record cannot be dated before the child was born; the server refuses it with ACTIVITY_BEFORE_BIRTH. */
internal fun birthOf(family: FamilyDetails, child: String): LocalDate? =
    family.children.find { it.id == child }?.birthDate?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
private val birthDayFormat = java.time.format.DateTimeFormatter.ofPattern("yyyy년 M월 d일")
/** "2022-11-22" as people read it. An unreadable value is shown as it is. */
internal fun birthLabel(date: String) = runCatching { LocalDate.parse(date).format(birthDayFormat) + "생" }.getOrDefault(date)
internal fun elapsedLabel(seconds: Long) = "${seconds / 60}분 ${seconds % 60}초"

/** The family desk's own screens. Every other screen of the workspace belongs to the outing flow. */
private val recordScreens = setOf("home", "detail", "weekly", "editor")

internal class FamilyWorkspace(val context: Context, val family: FamilyDetails, val user: String,
    val api: HostedApi, val my: MyServices, val request: (suspend () -> Unit) -> Unit, val close: () -> Unit) {
    val drafts = FamilyRecordDrafts(context, user, family.family.id)
    var entry by mutableStateOf<FamilyEntryDraft?>(null)
        private set
    private var resumedFromList = false
    val outings = OutingWorkspace(this)
    val sharedPlaces = MyServices(api,request,family.family.id)
    val familyPath = "families/${family.family.id}"
    private var currentScreen by mutableStateOf("home")
    var screen: String
        get() = currentScreen
        set(value) {
            // A loaded place list stays while its places are opened. It goes when the outing screens are left.
            if (value in recordScreens) outings.leaveResults()
            currentScreen = value
        }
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
        val result = try { JSONObject(api.request("POST", path, body)) } catch (e: ApiError) {
            if (e.code == "ALREADY_DELETED") pending.edit { remove(slot) }
            throw e
        }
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
            area = place?.textOrNull("neighborhood").orEmpty(), additionalChildren = outings.additionalChildren)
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
            outings.additionalChildren = draft.fields.additionalChildren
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
        if (next.isVisit) {
            outings.child = fields.child
            outings.additionalChildren = fields.additionalChildren
        }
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
                // ALREADY_DELETED: the record this request once made was deleted since. With a new key
                // the next save makes a new record instead of being refused for good.
                val restored = current.copy(pendingCreate = null,
                    key = if (e.code == "ALREADY_DELETED") requestKey() else current.key)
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
        return cached ?: attachPhoto(Uri.parse(uri), key).also { rememberUpload(key, uri, it) }
    }

    /** Upload for the forms with a single photo (play record, visit). A failure names the photo as the cause. */
    suspend fun attachPhoto(uri: Uri, draft: String): String =
        try { uploadPhoto(uri, draft) } catch (e: Exception) { throw e.forSelectedPhoto(null) }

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
            "place" -> when (outings.placeOrigin) {
                "external" -> close()
                "familyFavorites" -> screen = "familyFavorites"
                else -> outings.returnToResults()
            }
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
private const val unshrinkablePhoto = "사진의 가로세로 크기가 너무 커서 줄이지 못했어요. 더 작은 사진으로 교체해 주세요."

/** Explains an upload failure as a problem with the photo. [number] is null where only one photo can be chosen. */
private fun Exception.forSelectedPhoto(number: Int?): Exception {
    val advice = when {
        this is PhotoAttachmentError -> feedback
        this is IOException -> "연결을 확인한 뒤 다시 저장해 주세요."
        this is ApiError && status == 429 -> "요청이 많아요. 잠시 뒤 다시 저장해 주세요."
        this is ApiError && status == 413 -> oversizedPhoto
        this is ApiError && code == "INVALID_MEDIA" -> unsupportedPhoto
        this is ApiError && code == "MEDIA_QUOTA" -> "가족 저장 공간이 가득 찼어요. 쓰지 않는 사진이나 녹음을 지운 뒤 다시 저장해 주세요."
        else -> return this
    }
    val which = if (number == null) "사진을" else "선택한 사진 ${number}번을"
    return PhotoAttachmentError("$which 첨부하지 못했어요. $advice", this)
}

private const val maxUploadBytes = 10 * 1024 * 1024
// A camera original can be larger than the upload limit. It is read and reduced on the phone instead of refused.
private const val maxSourceBytes = 40 * 1024 * 1024
/** The server keeps photos at 2048 px on the long edge; sending more only costs data and time. */
internal const val maxPhotoEdge = 2048

/**
 * Returns what is uploaded for a selected photo. A photo within [maxPhotoEdge] is sent as it is.
 * A larger one is scaled down and turned upright here, because re-encoding drops the camera's orientation mark.
 */
// The platform ExifInterface reads from a stream on every supported version (minSdk 26), so the orientation
// is read without adding the androidx.exifinterface dependency that lint suggests.
@android.annotation.SuppressLint("ExifInterface")
internal fun preparePhoto(bytes: ByteArray): ByteArray {
    val type = photoType(bytes)
    val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
    android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw PhotoAttachmentError(unsupportedPhoto)
    val longEdge = maxOf(bounds.outWidth, bounds.outHeight)
    if (longEdge <= maxPhotoEdge) {
        if (bytes.size > maxUploadBytes) throw PhotoAttachmentError(oversizedPhoto)
        return bytes
    }
    var sample = 1
    while (longEdge / (sample * 2) >= maxPhotoEdge) sample *= 2
    val decoded = try {
        android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size,
            android.graphics.BitmapFactory.Options().apply { inSampleSize = sample })
    } catch (_: OutOfMemoryError) { null } ?: throw PhotoAttachmentError(unshrinkablePhoto)
    val orientation = if (type == "image/png") android.media.ExifInterface.ORIENTATION_NORMAL else runCatching {
        android.media.ExifInterface(java.io.ByteArrayInputStream(bytes))
            .getAttributeInt(android.media.ExifInterface.TAG_ORIENTATION, android.media.ExifInterface.ORIENTATION_NORMAL)
    }.getOrDefault(android.media.ExifInterface.ORIENTATION_NORMAL)
    val scale = (maxPhotoEdge.toFloat() / maxOf(decoded.width, decoded.height)).coerceAtMost(1f)
    val matrix = android.graphics.Matrix().apply {
        postScale(scale, scale)
        when (orientation) {
            android.media.ExifInterface.ORIENTATION_ROTATE_90 -> postRotate(90f)
            android.media.ExifInterface.ORIENTATION_ROTATE_180 -> postRotate(180f)
            android.media.ExifInterface.ORIENTATION_ROTATE_270 -> postRotate(270f)
            android.media.ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> postScale(-1f, 1f)
            android.media.ExifInterface.ORIENTATION_FLIP_VERTICAL -> postScale(1f, -1f)
            android.media.ExifInterface.ORIENTATION_TRANSPOSE -> { postRotate(90f); postScale(-1f, 1f) }
            android.media.ExifInterface.ORIENTATION_TRANSVERSE -> { postRotate(270f); postScale(-1f, 1f) }
        }
    }
    val upright = try {
        android.graphics.Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
    } catch (_: OutOfMemoryError) { throw PhotoAttachmentError(unshrinkablePhoto) }
    val output = java.io.ByteArrayOutputStream()
    // Transparency survives only in PNG; every other photo becomes JPEG.
    val format = if (type == "image/png" && upright.hasAlpha()) android.graphics.Bitmap.CompressFormat.PNG
        else android.graphics.Bitmap.CompressFormat.JPEG
    val written = upright.compress(format, 90, output)
    if (upright !== decoded) upright.recycle()
    decoded.recycle()
    if (!written) throw PhotoAttachmentError(unshrinkablePhoto)
    return output.toByteArray().also { if (it.size > maxUploadBytes) throw PhotoAttachmentError(oversizedPhoto) }
}

internal fun readPhoto(context: Context, uri: Uri): ByteArray {
    if (uri.scheme != "content") throw PhotoAttachmentError(unreadablePhoto)
    val limit = maxSourceBytes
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
    val bytes = data.toByteArray()
    if (bytes.size <= maxUploadBytes) return preparePhoto(bytes)
    // Over the limit: usable only if it is a photo that shrinks under it. Otherwise the size is the reason to show.
    return try { preparePhoto(bytes) } catch (e: PhotoAttachmentError) {
        throw if (e.feedback == unshrinkablePhoto) e else PhotoAttachmentError(oversizedPhoto, e)
    }
}

internal fun photoType(bytes: ByteArray): String {
    if (bytes.size >= 3 && bytes[0] == 0xff.toByte() && bytes[1] == 0xd8.toByte() && bytes[2] == 0xff.toByte()) return "image/jpeg"
    if (bytes.size >= 8 && bytes.take(8).toByteArray().contentEquals(byteArrayOf(-119,80,78,71,13,10,26,10))) return "image/png"
    if (bytes.size >= 12 && String(bytes, 0, 4) == "RIFF" && String(bytes, 8, 4) == "WEBP") return "image/webp"
    throw PhotoAttachmentError(unsupportedPhoto)
}
