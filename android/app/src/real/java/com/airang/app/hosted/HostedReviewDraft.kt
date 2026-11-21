package com.airang.app.hosted

import android.content.Context
import androidx.core.content.edit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

internal data class ReviewText(val title: String, val body: String, val area: String) {
    fun json() = json("title" to title.trim(), "body" to body.trim(), "neighborhood" to area.trim())

    companion object {
        fun read(row: JSONObject) = ReviewText(row.getString("title"), row.getString("body"), row.getString("neighborhood"))
    }
}

internal data class OwnReview(val id: String, val state: String, val version: Int, val text: ReviewText,
    val photos: List<String>, val imageCount: Int) {
    companion object {
        fun read(row: JSONObject): OwnReview {
            val photos = row.ids("photoMediaIds")
            return OwnReview(row.getString("id"), row.getString("state"), row.getInt("version"), ReviewText.read(row), photos, photos.size)
        }

        fun preview(row: JSONObject, knownPhotos: List<String>) = OwnReview(row.getString("id"), row.getString("state"),
            row.getInt("version"), ReviewText.read(row.getJSONObject("publicPreview")), knownPhotos, row.getInt("selectedImageCount"))
    }
}

internal enum class ReviewSync { CURRENT, NEEDS_LOOKUP, CHANGED }

/** The first POST can succeed after the device loses its response. Keep its exact body until the server answers. */
internal class HostedReviewDraft(private val f: FamilyWorkspace) {
    private val prefs = f.context.getSharedPreferences("hosted-account-ui", Context.MODE_PRIVATE)
    private fun slot(activity: String) = "review-create/${f.user}/${f.family.family.id}/$activity"

    fun pending(activity: String): JSONObject? = prefs.getString(slot(activity), null)?.let(::JSONObject)
    fun forget(activity: String) = prefs.edit { remove(slot(activity)) }

    suspend fun lookup(activity: String): OwnReview? {
        val response = f.get("${f.familyPath}/activities/$activity/review")
        return when (val row = response.get("review")) {
            JSONObject.NULL -> null
            is JSONObject -> OwnReview.read(row).also { forget(activity) }
            else -> throw org.json.JSONException("Expected a review or null")
        }
    }

    suspend fun create(activity: String, text: ReviewText, photos: List<String>): String {
        val body = withContext(Dispatchers.IO) {
            val pending = pending(activity)
            if (pending != null && ReviewText.read(pending) == text && pending.ids("photoMediaIds") == photos) pending
            else text.json().put("activityId", activity).put("photoMediaIds", JSONArray(photos)).put("idempotencyKey", requestKey()).also {
                check(prefs.edit().putString(slot(activity), it.toString()).commit())
            }
        }
        val id = JSONObject(f.api.request("POST", "${f.familyPath}/review-drafts", body)).getString("id")
        forget(activity)
        return id
    }
}
