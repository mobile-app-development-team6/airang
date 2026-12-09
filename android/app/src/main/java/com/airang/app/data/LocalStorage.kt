package com.airang.app.data

import android.content.Context
import com.airang.app.domain.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

class LocalRecordStorage(context: Context, preferenceName: String = "airang_records_v1", private val connection: MockConnection? = null) : RecordStorage {
    private val prefs = context.getSharedPreferences(preferenceName, Context.MODE_PRIVATE)
    override suspend fun read(): List<ActivityRecord> = withContext(Dispatchers.IO) { readRecords() }

    private fun readRecords(): List<ActivityRecord> {
        // Parse errors propagate: a damaged store must never be mistaken for an empty family.
        val array = JSONArray(prefs.getString("records", "[]"))
        return List(array.length()) { i ->
            val o = array.getJSONObject(i)
            ActivityRecord(o.getString("id"), o.getString("playId"), o.getString("title"),
                o.getLong("createdAt"), o.getLong("durationSeconds"), o.getString("reaction"),
                o.getString("memo"), o.optString("photoUri"), o.getString("authorId"),
                o.getString("childName"), o.getString("authorName"), o.getString("kind"),
                o.optString("placeId"), o.optString("visitedOn"), o.optString("strollerExperience"),
                o.optJSONArray("voiceOwners")?.let { ids -> List(ids.length()) { ids.getString(it) }.toSet() }.orEmpty())
        }
    }
    override suspend fun write(records: List<ActivityRecord>) = withContext(Dispatchers.IO) {
        val array = JSONArray()
        records.forEach { r -> array.put(JSONObject().apply {
            put("id", r.id); put("playId", r.playId); put("title", r.title); put("createdAt", r.createdAt)
            put("durationSeconds", r.durationSeconds); put("reaction", r.reaction); put("memo", r.memo)
            put("photoUri", r.photoUri); put("authorId", r.authorId); put("childName", r.childName)
            put("authorName", r.authorName); put("kind", r.kind)
            put("voiceOwners", JSONArray(r.voiceOwnerIds.toList()))
            put("placeId", r.placeId); put("visitedOn", r.visitedOn); put("strollerExperience", r.strollerExperience)
        }) }
        val editor = prefs.edit().putString("records", array.toString())
        check(connection?.commit(prefs, editor) {
            val before = readRecords().associateBy(ActivityRecord::id)
            val after = records.associateBy(ActivityRecord::id)
            (before.keys + after.keys).filterTo(mutableSetOf()) { before[it] != after[it] }
        } ?: editor.commit()) { "기기에 저장하지 못했어요. 저장 공간을 확인하고 다시 시도해 주세요." }
    }
}

data class RestoredSession(
    val conditions: PlayConditions = PlayConditions(), val draft: PlayDraft? = null,
    val screen: Screen = Screen.HOME, val selectedPlay: String = "cups", val recordId: String? = null,
    val conditionOrigin: Screen = Screen.HOME, val recordFilter: String = "전체"
)

class SessionStorage(context: Context, preferenceName: String = "airang_session_v1") {
    private val prefs = context.getSharedPreferences(preferenceName, Context.MODE_PRIVATE)
    fun exists(): Boolean = prefs.contains("session")
    fun load(boot: Int): RestoredSession {
        val raw = prefs.getString("session", null) ?: return RestoredSession()
        return runCatching {
            val o = JSONObject(raw)
            val c = o.getJSONObject("conditions")
            val materials = c.getJSONArray("materials")
            val conditions = PlayConditions(c.getInt("minutes"), c.getString("mood"), c.getString("space"),
                List(materials.length()) { materials.getString(it) }.toSet(), c.getInt("age"))
            val draft = o.optJSONObject("draft")?.let { d ->
                val t = d.getJSONObject("timer")
                PlayDraft(d.getString("id"), d.getString("playId"), d.getLong("createdAt"),
                    PlayTimer(t.getLong("accumulated"), if (t.isNull("runningSince")) null else t.getLong("runningSince"), t.getInt("boot")).recover(boot),
                    d.getInt("step"), d.getString("reaction"), d.getString("minutes"), d.getString("memo"), d.optString("photo"), d.optBoolean("editing"),
                    d.optBoolean("finished", o.optString("screen") == Screen.REFLECTION.name || d.optString("minutes").isNotBlank() || d.optBoolean("editing")))
            }
            val screen = Screen.valueOf(o.getString("screen"))
            RestoredSession(conditions, draft,
                if (screen in listOf(Screen.TIMER, Screen.REFLECTION) && draft == null) Screen.HOME else screen,
                o.getString("play"), o.optString("record").takeIf { it.isNotBlank() },
                runCatching { Screen.valueOf(o.optString("conditionOrigin")) }.getOrDefault(Screen.HOME),
                o.optString("recordFilter", "전체"))
        }.getOrDefault(RestoredSession())
    }
    fun save(session: RestoredSession) {
        val c = session.conditions
        val o = JSONObject().apply {
            put("conditions", JSONObject().apply {
                put("minutes", c.minutes); put("mood", c.mood); put("space", c.space); put("age", c.age)
                put("materials", JSONArray(c.materials.toList()))
            })
            put("conditionOrigin", session.conditionOrigin.name); put("recordFilter", session.recordFilter)
            put("screen", session.screen.name); put("play", session.selectedPlay); put("record", session.recordId ?: "")
            session.draft?.let { d -> put("draft", JSONObject().apply {
                put("id", d.id); put("playId", d.playId); put("createdAt", d.createdAt); put("step", d.step)
                put("reaction", d.reaction); put("minutes", d.minutesInput); put("memo", d.memo)
                put("photo", d.photoUri); put("editing", d.editing); put("finished", d.finished)
                put("timer", JSONObject().apply {
                    put("accumulated", d.timer.accumulatedMs); put("runningSince", d.timer.runningSinceMs ?: JSONObject.NULL)
                    put("boot", d.timer.bootCount)
                })
            }) }
        }
        prefs.edit().putString("session", o.toString()).apply()
    }
}
