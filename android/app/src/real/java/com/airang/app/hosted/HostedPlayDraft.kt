package com.airang.app.hosted

import android.content.Context
import android.provider.Settings
import androidx.core.content.edit
import com.airang.app.domain.PlayTimer
import org.json.JSONObject
import org.json.JSONArray
import java.util.UUID

internal data class HostedPlayDraft(val child: String, val content: String, val title: String, val timer: PlayTimer,
    val key: String = UUID.randomUUID().toString(), val finishedAt: String = "", val reaction: String = "",
    val memo: String = "", val submitted: Boolean = false, val plannedMinutes: Int? = null, val steps: List<String> = emptyList(),
    val step: Int = 0, val editedMinutes: String? = null, val photoUri: String = "", val photoMediaId: String = "", val additionalChildren: List<String> = emptyList()) {
    private val measuredSeconds get() = (timer.accumulatedMs / 1000).coerceIn(1, 86_400).toInt()
    val minutesInput get() = editedMinutes ?: ((measuredSeconds + 59) / 60).toString()
    val valid get() = minutesInput.toIntOrNull() in 1..1440 && reaction in com.airang.app.domain.PlayDraft.reactions
    val seconds: Int get() = editedMinutes?.toInt()?.times(60) ?: measuredSeconds
}

// The key and frozen payload must survive a lost response and a process restart together.
internal class HostedPlayDraftStore(private val context: Context, user: String, family: String) {
    private val prefs = context.getSharedPreferences("hosted-play-drafts", Context.MODE_PRIVATE)
    private val slot = "$user/$family"
    val boot = Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, 0)

    fun read(): HostedPlayDraft? {
        val row = prefs.getString(slot, null)?.let(::JSONObject) ?: return null
        val timer = PlayTimer(row.getLong("elapsed"), if (row.isNull("since")) null else row.getLong("since"),
            row.getInt("boot")).recover(boot)
        return HostedPlayDraft(row.getString("child"), row.getString("content"), row.getString("title"), timer,
            row.getString("key"), row.getString("finishedAt"), row.getString("reaction"), row.getString("memo"),
            row.getBoolean("submitted"), row.optInt("plannedMinutes").takeIf { it > 0 }, row.ids("steps"),
            row.optInt("step"), if (row.isNull("editedMinutes")) null else row.getString("editedMinutes"),
            row.localPhotoUri(), row.optString("photoMediaId"), row.ids("additionalChildren"))
    }

    fun save(d: HostedPlayDraft, durable: Boolean = false, pickedPhoto: String? = null) {
        val row = json("child" to d.child, "content" to d.content, "title" to d.title, "key" to d.key,
            "elapsed" to d.timer.accumulatedMs, "since" to (d.timer.runningSinceMs ?: JSONObject.NULL),
            "boot" to d.timer.bootCount, "finishedAt" to d.finishedAt, "reaction" to d.reaction,
            "memo" to d.memo, "submitted" to d.submitted, "plannedMinutes" to (d.plannedMinutes ?: JSONObject.NULL),
            "additionalChildren" to JSONArray(d.additionalChildren), "steps" to JSONArray(d.steps), "step" to d.step, "editedMinutes" to (d.editedMinutes ?: JSONObject.NULL),
            "photoUri" to d.photoUri, "photoMediaId" to d.photoMediaId)
        val previous = prefs.getString(slot, null)?.let { JSONObject(it).localPhotoUri() }.orEmpty()
        val editor = prefs.edit().putString(slot, row.toString())
        if (pickedPhoto != null || previous != row.localPhotoUri()) {
            DraftPhotoGrants.update(context, setOfNotNull(pickedPhoto)) { check(editor.commit()) }
        } else if (durable) {
            check(editor.commit())
        } else {
            editor.apply()
        }
    }

    fun filters(family: FamilyDetails): PlayFilters {
        val row = prefs.getString("$slot/conditions", null)?.let(::JSONObject)
        val child = family.children.find { it.id == row?.optString("child") } ?: family.children.firstOrNull()
        val materials = row?.optJSONArray("materials")?.let { choices ->
            val available = family.supplies.filter { it.available }.map { it.name }.toSet()
            List(choices.length(), choices::getString).filter { it in available }
        }
        return PlayFilters(child?.id.orEmpty(), row?.optInt("minutes", 10) ?: 10,
            row?.optString("mood", "보통") ?: "보통", row?.optString("space", "실내") ?: "실내", materials,
            row?.ids("additionalChildren").orEmpty().filter { id -> id != child?.id && family.children.any { it.id == id } })
    }

    fun saveFilters(filters: PlayFilters) {
        val row = json("child" to filters.child, "additionalChildren" to JSONArray(filters.additionalChildren), "minutes" to filters.minutes, "mood" to filters.mood, "space" to filters.space)
        filters.materials?.let { row.put("materials", JSONArray(it)) }
        prefs.edit { putString("$slot/conditions", row.toString()) }
    }

    fun clear() = DraftPhotoGrants.update(context) { check(prefs.edit().remove(slot).commit()) }

    companion object {
        // Read every account and family, including rows written before grant cleanup existed.
        fun referencedPhotos(context: Context): Set<String> {
            val rows = context.getSharedPreferences("hosted-play-drafts", Context.MODE_PRIVATE).all
            return rows.values.filterIsInstance<String>().mapNotNullTo(mutableSetOf()) { raw ->
                runCatching { JSONObject(raw).localPhotoUri() }.getOrNull()?.takeIf { it.isNotEmpty() }
            }
        }
    }
}

// A confirmed upload is sufficient for both activity retries and displaying the photo.
private fun JSONObject.localPhotoUri(): String =
    if (optString("photoMediaId").isEmpty()) optString("photoUri") else ""
