package com.airang.app.data

import android.content.Context
import com.airang.app.domain.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

class LocalStoryStorage(context: Context, name: String, private val connection: MockConnection? = null) : StoryStorage {
    private val prefs = context.getSharedPreferences(name, Context.MODE_PRIVATE)
    override suspend fun read() = withContext(Dispatchers.IO) { StoryJson.decode(prefs.getString("library", "{}")!!) }
    override suspend fun write(value: StoryLibrary) = withContext(Dispatchers.IO) {
        val editor = prefs.edit().putString("library", StoryJson.encode(value))
        check(connection?.commit(prefs, editor) {
            val before = StoryJson.decode(prefs.getString("library", "{}")!!).recordings
            (before.keys + value.recordings.keys).filterTo(mutableSetOf()) { before[it] != value.recordings[it] }
        } ?: editor.commit()) { "저장 공간을 확인해주세요. 기존 파일은 그대로 보관하고 있어요." }
    }
}

internal object StoryJson {
    private fun <T> map(o: JSONObject?, parse: (JSONObject) -> T): Map<String, T> =
        o?.keys()?.asSequence()?.associateWith { parse(o.getJSONObject(it)) } ?: emptyMap()
    private fun <T> obj(values: Map<String, T>, encode: (T) -> JSONObject) = JSONObject().apply { values.forEach { (k, v) -> put(k, encode(v)) } }
    private fun clip(c: RecordedClip) = JSONObject().apply { put("file", c.file); put("duration", c.durationMs); put("peak", c.peak); put("wave", JSONArray(c.waveform)) }
    private fun clip(o: JSONObject) = RecordedClip(o.getString("file"), o.getLong("duration"), o.getInt("peak"),
        o.optJSONArray("wave")?.let { a -> List(a.length()) { a.getInt(it) } } ?: emptyList())
    private fun voice(v: VoiceProfile) = JSONObject().apply {
        put("owner", v.ownerId); v.current?.let { put("current", clip(it)) }; v.draft?.let { put("draft", clip(it)) }
        put("version", v.version); put("job", v.jobId); put("status", v.status.name); put("consent", v.consentAt)
        put("consentVersion", v.consentVersion); put("registered", v.registeredAt); put("error", v.error)
        put("ownedFiles", JSONArray(v.ownedFiles.toList()))
    }
    private fun voice(o: JSONObject) = VoiceProfile(o.getString("owner"), o.optJSONObject("current")?.let(::clip), o.optString("version"),
        o.optJSONObject("draft")?.let(::clip), o.optString("job"), VoiceJobState.valueOf(o.getString("status")), o.optLong("consent"),
        o.optString("consentVersion"), o.optLong("registered"), o.optString("error").takeIf { it.isNotBlank() },
        o.optJSONArray("ownedFiles")?.let { a -> List(a.length()) { a.getString(it) }.toSet() } ?: emptySet())
    private fun choice(v: VoiceChoice) = JSONObject().apply { put("kind", v.kind.name); put("owner", v.ownerId); put("version", v.version) }
    private fun choice(o: JSONObject) = VoiceChoice(VoiceKind.valueOf(o.getString("kind")), o.getString("owner"), o.getString("version"))
    private fun prepared(v: PreparedSentence) = JSONObject().apply {
        put("key", v.cacheKey); put("file", v.file); put("attempts", v.attempts); put("error", v.error); put("fallback", v.fallback)
        put("voiceOwner", v.voiceOwnerId)
    }
    private fun prepared(o: JSONObject) = PreparedSentence(o.getString("key"), o.getString("file"), o.getInt("attempts"),
        o.optString("error").takeIf { it.isNotBlank() }, o.optBoolean("fallback"), o.optString("voiceOwner"))
    private fun session(v: ReadingSession) = JSONObject().apply {
        put("id", v.id); put("book", v.bookId); put("casting", obj(v.casting, ::choice)); put("prepared", obj(v.prepared, ::prepared))
        put("job", v.jobId); put("preparing", v.preparing); put("position", v.position); put("offset", v.offsetMs); put("elapsed", v.elapsedMs)
        put("complete", v.complete); put("saved", v.saved); put("speed", v.speed.toDouble()); put("auto", v.autoPage); put("highlight", v.highlight)
        put("child", v.childName); put("started", v.startedAt)
        put("lastCasting", obj(v.lastCasting, ::choice))
    }
    private fun session(o: JSONObject) = ReadingSession(o.getString("id"), o.getString("book"), map(o.optJSONObject("casting"), ::choice),
        map(o.optJSONObject("prepared"), ::prepared), o.optString("job"), o.optBoolean("preparing"), o.optInt("position"), o.optInt("offset"),
        o.optLong("elapsed"), o.optBoolean("complete"), o.optBoolean("saved"), o.optDouble("speed", 1.0).toFloat(),
        o.optBoolean("auto", true), o.optBoolean("highlight", true), o.getString("child"), o.getLong("started"), map(o.optJSONObject("lastCasting"), ::choice))
    private fun reader(v: ReaderLibrary) = JSONObject().apply {
        put("book", v.selectedBook); put("filter", v.filter); put("favorites", JSONArray(v.favorites.toList())); put("readings", obj(v.readings, ::session))
        v.directDraft?.let { put("draft", clip(it)) }; put("sentence", v.draftSentence)
        put("screen", v.screen?.name); put("selectedRole", v.selectedRole); put("selectedLine", v.selectedLine)
        put("voiceReturn", v.voiceReturn?.name); put("linesReturn", v.linesReturn.name); put("lastPlayedBook", v.lastPlayedBook)
    }
    private fun reader(o: JSONObject) = ReaderLibrary(o.optString("book", "moon"), o.optString("filter", "전체"),
        o.optJSONArray("favorites")?.let { a -> List(a.length()) { a.getString(it) }.toSet() } ?: emptySet(),
        map(o.optJSONObject("readings"), ::session), o.optJSONObject("draft")?.let(::clip), o.optString("sentence"),
        o.optString("screen").takeIf { it.isNotBlank() }?.let(StoryScreen::valueOf), o.optString("selectedRole"), o.optString("selectedLine"),
        o.optString("voiceReturn").takeIf { it.isNotBlank() }?.let(StoryScreen::valueOf), StoryScreen.valueOf(o.optString("linesReturn", "DETAIL")), o.optString("lastPlayedBook"))
    fun encode(v: StoryLibrary) = JSONObject().apply {
        put("schema", 1); put("voices", obj(v.voices, ::voice)); put("readers", obj(v.readers, ::reader)); put("recordings", obj(v.recordings, ::clip))
    }.toString()
    fun decode(raw: String): StoryLibrary {
        val o = JSONObject(raw) // Corruption propagates; never overwrite with an empty library.
        check(o.optInt("schema", 1) == 1) { "더 새로운 버전에서 저장한 동화 정보예요." }
        return StoryLibrary(map(o.optJSONObject("voices"), ::voice), map(o.optJSONObject("readers"), ::reader), map(o.optJSONObject("recordings"), ::clip))
    }
}
