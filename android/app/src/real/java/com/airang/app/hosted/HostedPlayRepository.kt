package com.airang.app.hosted

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

internal data class PlayFilters(val child: String, val minutes: Int = 10, val mood: String = "보통",
    val space: String = "실내", val materials: List<String>? = null)
internal data class ServerPlay(val id: String, val title: String, val summary: String, val minutes: Int,
    val materials: List<String>, val steps: List<String>, val safety: String)
internal data class ServerActivity(val id: String, val title: String, val child: String, val author: String,
    val seconds: Int, val reaction: String, val memo: String, val happenedAt: Instant)
internal data class ActivityPage(val items: List<ServerActivity>, val next: String?)

private fun JSONArray?.strings(): List<String> = if (this == null) emptyList() else List(length(), ::getString)
private fun play(row: JSONObject) = ServerPlay(row.getString("id"), row.getString("title"),
    row.getString("description"), row.getInt("durationMinutes"), row.optJSONArray("requiredSupplies").strings(),
    row.optJSONObject("details")?.optJSONArray("steps").strings(), row.optJSONObject("details")?.optString("safety").orEmpty())

private fun activity(row: JSONObject) = ServerActivity(row.getString("id"), row.getString("title"),
    row.getString("childName"), row.getString("authorName"), row.getInt("durationSeconds"),
    row.getString("reaction"), row.getString("memo"), Instant.parse(row.getString("happenedAt")))

internal class HostedPlayRepository(private val api: HostedApi, family: String) {
    private val familyPath = "families/$family"

    suspend fun recommend(filters: PlayFilters, key: String): List<ServerPlay> {
        val body = json("childId" to filters.child, "minutes" to filters.minutes, "mood" to filters.mood,
            "space" to filters.space, "idempotencyKey" to key)
        filters.materials?.let { body.put("materials", JSONArray(it)) }
        return JSONObject(api.request("POST", "$familyPath/play-recommendations", body))
            .getJSONArray("items").rows().map(::play)
    }

    suspend fun detail(id: String) = play(JSONObject(api.request("GET", "plays/$id")))

    suspend fun complete(draft: HostedPlayDraft): ServerActivity {
        val body = json("kind" to "play", "childId" to draft.child, "contentId" to draft.content,
            "idempotencyKey" to draft.key, "durationSeconds" to draft.seconds, "reaction" to draft.reaction,
            "memo" to draft.memo, "happenedAt" to draft.finishedAt)
        return activity(JSONObject(api.request("POST", "$familyPath/activities", body)))
    }

    suspend fun activities(cursor: String?): ActivityPage {
        val path = "$familyPath/activities?limit=20" + (cursor?.let { "&cursor=${Uri.encode(it)}" } ?: "")
        val page = JSONObject(api.request("GET", path))
        return ActivityPage(page.getJSONArray("items").rows().map(::activity),
            if (page.isNull("nextCursor")) null else page.getString("nextCursor"))
    }

    suspend fun record(id: String) = activity(JSONObject(api.request("GET", "$familyPath/activities/$id")))
}
