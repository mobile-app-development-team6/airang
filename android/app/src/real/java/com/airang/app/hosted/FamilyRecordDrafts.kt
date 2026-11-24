package com.airang.app.hosted

import android.content.Context
import androidx.compose.runtime.mutableStateMapOf
import org.json.JSONArray
import org.json.JSONObject

internal data class FamilyEntryFields(
    val child: String,
    val day: String,
    val title: String = "",
    val minutes: String = "",
    val seconds: String = "",
    val reaction: String = "",
    val memo: String = "",
    val area: String = "",
    val photos: List<String> = emptyList(),
    val files: List<String> = emptyList(),
    val additionalChildren: List<String> = emptyList(),
) {
    fun encode() = json("child" to child, "day" to day, "title" to title, "minutes" to minutes,
        "seconds" to seconds, "reaction" to reaction, "memo" to memo, "area" to area,
        "photos" to JSONArray(photos), "files" to JSONArray(files), "additionalChildren" to JSONArray(additionalChildren))

    companion object {
        fun decode(v: JSONObject) = FamilyEntryFields(v.getString("child"), v.getString("day"),
            v.optString("title"), v.optString("minutes"), v.optString("seconds"), v.optString("reaction"),
            v.optString("memo"), v.optString("area"), v.ids("photos"), v.ids("files"), v.ids("additionalChildren"))
    }
}

internal data class FamilyEntryDraft(
    val slot: String,
    val initial: FamilyEntryFields,
    val fields: FamilyEntryFields = initial,
    val key: String = requestKey(),
    val originalRecord: String? = null,
    val originalPlace: String? = null,
    val uploads: Map<String, String> = emptyMap(),
    val pendingCreate: String? = null,
) {
    val isVisit get() = slot.startsWith("visit/")
    val dirty get() = fields != initial
    val label get() = when {
        isVisit -> "방문 기록"
        originalRecord != null -> "기록 수정"
        else -> "가족 기억"
    }

    fun encode(): String = json("slot" to slot, "key" to key, "initial" to initial.encode(),
        "fields" to fields.encode(), "uploads" to JSONObject(uploads))
        .put("record", originalRecord).put("place", originalPlace).put("pendingCreate", pendingCreate).toString()

    companion object {
        fun decode(raw: String): FamilyEntryDraft {
            val v = JSONObject(raw)
            val uploads = v.optJSONObject("uploads")
            return FamilyEntryDraft(v.getString("slot"), FamilyEntryFields.decode(v.getJSONObject("initial")),
                FamilyEntryFields.decode(v.getJSONObject("fields")), v.getString("key"),
                v.textOrNull("record"), v.textOrNull("place"),
                uploads?.keys()?.asSequence()?.associateWith { uploads.getString(it) }.orEmpty(), v.textOrNull("pendingCreate"))
        }
    }
}

internal class FamilyRecordDrafts(private val context: Context, user: String, family: String) {
    private val prefs = preferences(context)
    private val prefix = "$user/$family/"
    val saved = mutableStateMapOf<String, FamilyEntryDraft>()

    init {
        prefs.all.filterKeys { it.startsWith(prefix) }.values.filterIsInstance<String>().forEach { raw ->
            val draft = FamilyEntryDraft.decode(raw)
            saved[draft.slot] = draft
        }
    }

    fun write(draft: FamilyEntryDraft, selected: Set<String> = emptySet()) {
        val before = saved[draft.slot]
        val keep = draft.dirty || draft.pendingCreate != null
        val photoChange = selected.isNotEmpty() || before?.fields?.files.orEmpty() != draft.fields.files
        val durable = photoChange || before?.uploads.orEmpty() != draft.uploads || before?.pendingCreate != draft.pendingCreate
        val mutate = {
            val editor = prefs.edit()
            if (keep) editor.putString(prefix + draft.slot, draft.encode()) else editor.remove(prefix + draft.slot)
            if (durable) check(editor.commit()) else editor.apply()
            if (keep) saved[draft.slot] = draft else saved.remove(draft.slot)
            Unit
        }
        if (photoChange)
            DraftPhotoGrants.update(context, selected, mutate)
        else mutate()
    }

    fun clear(slot: String, key: String) {
        if (saved[slot]?.key != key) return
        DraftPhotoGrants.update(context) {
            check(prefs.edit().remove(prefix + slot).commit())
            saved.remove(slot)
        }
    }

    companion object {
        private fun preferences(context: Context) = context.getSharedPreferences("family-record-drafts", Context.MODE_PRIVATE)

        fun referencedPhotos(context: Context): Set<String> = preferences(context).all.values
            .filterIsInstance<String>().flatMap { FamilyEntryDraft.decode(it).fields.files }.toSet()

        fun clearUser(context: Context, user: String) {
            val prefs = preferences(context)
            DraftPhotoGrants.update(context) {
                val editor = prefs.edit()
                prefs.all.keys.filter { it.startsWith("$user/") }.forEach(editor::remove)
                check(editor.commit())
            }
        }
    }
}
