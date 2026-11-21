package com.airang.app.hosted

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal fun requestKey() = UUID.randomUUID().toString()
internal data class BookRow(val id: String, val title: String, val description: String)
internal data class Role(val id: String, val name: String)
internal data class Line(val id: String, val role: String, val position: Int, val text: String)
internal data class Book(val row: BookRow, val roles: List<Role>, val lines: List<Line>)
internal data class Cast(val version: Int, val members: Map<String, String>)
internal data class Voice(val id: String, val owner: String, val state: String, val simulated: Boolean, val errorCode: String?)
internal data class Clip(val id: String, val sentence: String, val media: String, val owner: String)
internal data class Reading(val id: String, val position: Int, val seconds: Int, val version: Int, val activityId: String?) {
    val completed get() = activityId != null
}
internal data class SoundJob(val id: String, val state: String, val simulated: Boolean, val links: Map<String, String>,
    val needsRefresh: Boolean, val errorCode: String?, val expiresAtMillis: Long?,
    /** Sentences whose family audio could not be made. They have no link and will not get one by waiting. */
    val failed: Set<String> = emptySet()) {
    /** The audio can no longer be used but asking again prepares it: its time ran out, it was lost, or a newer job replaced it. */
    val expired get() = state == "invalidated" && errorCode in setOf("CACHE_EXPIRED", "SUPERSEDED")
    val superseded get() = state == "invalidated" && errorCode == "SUPERSEDED"
}

private fun bookRow(o: JSONObject) = BookRow(o.getString("id"), o.getString("title"), o.getString("description"))
private fun reading(raw: String) = JSONObject(raw).let {
    Reading(it.getString("id"), it.getInt("position"), it.getInt("elapsedSeconds"), it.getInt("version"), it.textOrNull("activityId"))
}
private fun cast(raw: String) = JSONObject(raw).let {
    Cast(it.getInt("version"), it.getJSONArray("assignments").rows().associate { row -> row.getString("roleId") to row.getString("memberId") })
}
private fun voice(o: JSONObject) = Voice(o.getString("id"), o.getString("ownerId"), o.getString("state"), o.getBoolean("simulated"), o.textOrNull("errorCode"))
private fun job(raw: String) = JSONObject(raw).let { o ->
    val sentences = o.getJSONArray("sentences").rows()
    val state = o.getString("state")
    // audioReady describes the whole book. A completed sentence can already have a signed URL.
    val links = if (o.getBoolean("simulated") || state == "invalidated") emptyMap() else
        sentences.filter { row ->
            val complete = row.optString("state") == "completed" || (row.isNull("state") && o.getBoolean("audioReady"))
            complete && !row.isNull("audioUrl") && Uri.parse(row.getString("audioUrl")).scheme == "https"
        }
            .associate { it.getString("sentenceId") to it.getString("audioUrl") }
    val pending = state == "queued" || state == "running" ||
        (state == "partial" && sentences.any { it.optString("state") == "pending" })
    val expiresAt = o.textOrNull("expiresAt")?.let { java.time.Instant.parse(it).toEpochMilli() }
    val failed = if (state == "invalidated") emptySet() else
        sentences.filter { it.optString("state") == "failed" }.map { it.getString("sentenceId") }.toSet()
    SoundJob(o.getString("id"), state, o.getBoolean("simulated"), links, pending, o.textOrNull("errorCode"), expiresAt, failed)
}

internal class StoryServer(private val api: HostedApi, private val family: String) {
    private fun path(book: String) = "families/$family/stories/$book"
    suspend fun shelf(cursor: String?): Pair<List<BookRow>, String?> {
        val suffix = cursor?.let { "&cursor=${Uri.encode(it)}" }.orEmpty()
        val o = JSONObject(api.request("GET", "stories?limit=20$suffix"))
        return o.getJSONArray("items").rows().map(::bookRow) to if (o.isNull("nextCursor")) null else o.getString("nextCursor")
    }
    suspend fun book(id: String): Book {
        val o = JSONObject(api.request("GET", "stories/$id"))
        return Book(bookRow(o), o.getJSONArray("roles").rows().map { Role(it.getString("roleId"), it.getString("name")) },
            o.getJSONArray("sentences").rows().map { Line(it.getString("sentenceId"), it.getString("roleId"), it.getInt("position"), it.getString("text")) })
    }
    suspend fun casting(id: String) = cast(api.request("GET", "${path(id)}/casting"))
    suspend fun saveCast(id: String, version: Int, members: Map<String, String>) = cast(api.request("PUT", "${path(id)}/casting",
        json("version" to version, "assignments" to JSONArray(members.map { json("roleId" to it.key, "memberId" to it.value) }))))
    suspend fun voices() = JSONArray(api.request("GET", "families/$family/voices")).rows().map(::voice)
    suspend fun voiceStatus(id: String) = voice(JSONObject(api.request("GET", "voices/$id")))
    suspend fun retryVoice(id: String) = voice(JSONObject(api.request("POST", "voices/$id/retry")))
    suspend fun deleteVoice(id: String) = api.request("DELETE", "voices/$id")
    suspend fun upload(key: String, purpose: String, wav: ByteArray) = JSONObject(api.upload(family, key, purpose, wav)).getString("id")
    suspend fun register(media: String, key: String) = voice(JSONObject(api.request("POST", "families/$family/voices",
        json("sampleMediaId" to media, "consent" to true, "shareWithFamily" to true, "idempotencyKey" to key))))
    suspend fun clips(book: String) = JSONArray(api.request("GET", "${path(book)}/recordings")).rows().map {
        Clip(it.getString("id"), it.getString("sentenceId"), it.getString("mediaId"), it.getString("recordedBy"))
    }
    suspend fun share(book: String, sentence: String, media: String, key: String) =
        api.request("POST", "${path(book)}/recordings", json("sentenceId" to sentence, "mediaId" to media,
            "shareWithFamily" to true, "idempotencyKey" to key))
    suspend fun removeClip(clip: Clip) {
        removeMedia(clip.media)
        api.request("DELETE", "story-recordings/${clip.id}")
    }
    suspend fun removeMedia(id: String) = api.request("DELETE", "media/$id")
    suspend fun audio(id: String) = api.audio(id)
    suspend fun linkAudio(url: String) = api.audioLink(url)
    suspend fun start(book: String, child: String, key: String) = reading(api.request("POST", "${path(book)}/reading-sessions",
        json("childId" to child, "idempotencyKey" to key)))
    suspend fun session(id: String) = reading(api.request("GET", "reading-sessions/$id"))
    suspend fun progress(r: Reading, position: Int, seconds: Int, key: String) = reading(api.request("PUT", "reading-sessions/${r.id}/progress",
        json("version" to r.version, "position" to position, "elapsedSeconds" to seconds, "idempotencyKey" to key)))
    suspend fun complete(id: String, reaction: String, memo: String) = reading(api.request("POST", "reading-sessions/$id/completions",
        json("reaction" to reaction, "memo" to memo)))
    suspend fun generate(book: String, key: String) = job(api.request("POST", "${path(book)}/jobs", json("idempotencyKey" to key)))
    suspend fun status(id: String) = job(api.request("GET", "story-jobs/$id"))
    suspend fun retryJob(id: String, key: String) = job(api.request("POST", "story-jobs/$id/retry", json("idempotencyKey" to key)))
}
