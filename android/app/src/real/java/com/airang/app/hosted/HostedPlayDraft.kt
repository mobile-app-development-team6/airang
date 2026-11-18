package com.airang.app.hosted

import android.content.Context
import android.provider.Settings
import androidx.core.content.edit
import com.airang.app.domain.PlayTimer
import org.json.JSONObject
import java.util.UUID

internal data class HostedPlayDraft(val child: String, val content: String, val title: String, val timer: PlayTimer,
    val key: String = UUID.randomUUID().toString(), val finishedAt: String = "", val reaction: String = "",
    val memo: String = "", val submitted: Boolean = false) {
    val seconds: Int get() = (timer.accumulatedMs / 1000).coerceIn(1, 86_400).toInt()
}

// The key and frozen payload must survive a lost response and a process restart together.
internal class HostedPlayDraftStore(context: Context, user: String, family: String) {
    private val prefs = context.getSharedPreferences("hosted-play-drafts", Context.MODE_PRIVATE)
    private val slot = "$user/$family"
    val boot = Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, 0)

    fun read(): HostedPlayDraft? {
        val row = prefs.getString(slot, null)?.let(::JSONObject) ?: return null
        val timer = PlayTimer(row.getLong("elapsed"), if (row.isNull("since")) null else row.getLong("since"),
            row.getInt("boot")).recover(boot)
        return HostedPlayDraft(row.getString("child"), row.getString("content"), row.getString("title"), timer,
            row.getString("key"), row.getString("finishedAt"), row.getString("reaction"), row.getString("memo"),
            row.getBoolean("submitted"))
    }

    fun save(d: HostedPlayDraft, durable: Boolean = false) {
        val row = json("child" to d.child, "content" to d.content, "title" to d.title, "key" to d.key,
            "elapsed" to d.timer.accumulatedMs, "since" to (d.timer.runningSinceMs ?: JSONObject.NULL),
            "boot" to d.timer.bootCount, "finishedAt" to d.finishedAt, "reaction" to d.reaction,
            "memo" to d.memo, "submitted" to d.submitted)
        if (durable) check(prefs.edit().putString(slot, row.toString()).commit())
        else prefs.edit { putString(slot, row.toString()) }
    }

    fun clear() = prefs.edit { remove(slot) }
}
