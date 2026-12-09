package com.airang.app.hosted

import android.net.Uri
import com.airang.app.domain.ActivityRecord
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

internal data class PlayFilters(val child: String, val minutes: Int = 10, val mood: String = "보통",
    val space: String = "실내", val materials: List<String>? = null, val additionalChildren: List<String> = emptyList())
internal data class ServerPlay(val id: String, val title: String, val summary: String, val minutes: Int,
    val materials: List<String>, val steps: List<String>, val safety: String, val space: String?, val minMonths: Int?, val category: String?)
internal data class ServerActivity(val id: String, val title: String, val child: String, val author: String,
    val seconds: Int, val reaction: String, val memo: String, val happenedAt: Instant, val kind: String,
    val authorId: String, val contentId: String, val photos: List<String>, val version: Int) {
    fun display() = ActivityRecord(id, contentId, title, happenedAt.toEpochMilli(), seconds.toLong(), reaction, memo,
        authorId = authorId, childName = child, authorName = author, kind = kindLabels[kind] ?: "기록")
}

internal val kindLabels = mapOf("play" to "놀이", "story" to "동화", "outing" to "나들이", "memory" to "기억")
internal data class ActivityPage(val items: List<ServerActivity>, val next: String?)

private fun JSONArray?.strings(): List<String> = if (this == null) emptyList() else List(length(), ::getString)
private fun play(row: JSONObject) = ServerPlay(row.getString("id"), row.getString("title"),
    row.getString("description"), row.getInt("durationMinutes"), row.optJSONArray("requiredSupplies").strings(),
    row.optJSONObject("details")?.optJSONArray("steps").strings(), row.optJSONObject("details")?.optString("safety").orEmpty(),
    row.optJSONObject("details")?.textOrNull("space"), if (row.isNull("minAgeMonths")) null else row.getInt("minAgeMonths"),
    row.optJSONObject("details")?.textOrNull("category"))

internal fun serverActivity(row: JSONObject) = ServerActivity(row.getString("id"), row.getString("title"),
    row.getString("childName"), row.getString("authorName"), row.getInt("durationSeconds"),
    row.getString("reaction"), row.getString("memo"), Instant.parse(row.getString("happenedAt")),
    row.optString("kind"), row.optString("authorId"), row.textOrNull("contentId").orEmpty(),
    row.ids("photoMediaIds"), row.optInt("version"))

internal class HostedPlayRepository(private val api: HostedApi, family: String) {
    private val familyPath = "families/$family"

    suspend fun recommend(filters: PlayFilters, key: String): List<ServerPlay> {
        val body = json("childId" to filters.child, "minutes" to filters.minutes, "mood" to filters.mood,
            "space" to filters.space, "idempotencyKey" to key)
        if (filters.additionalChildren.isNotEmpty()) body.put("additionalChildIds", JSONArray(filters.additionalChildren))
        filters.materials?.let { body.put("materials", JSONArray(it)) }
        return JSONObject(api.request("POST", "$familyPath/play-recommendations", body))
            .getJSONArray("items").rows().map(::play)
    }

    suspend fun detail(id: String) = play(JSONObject(api.request("GET", "plays/$id")))

    suspend fun complete(draft: HostedPlayDraft): ServerActivity {
        val body = json("kind" to "play", "childId" to draft.child, "contentId" to draft.content,
            "idempotencyKey" to draft.key, "durationSeconds" to draft.seconds, "reaction" to draft.reaction,
            "memo" to draft.memo, "happenedAt" to draft.finishedAt)
        if (draft.additionalChildren.isNotEmpty()) body.put("additionalChildIds", JSONArray(draft.additionalChildren))
        if (draft.photoMediaId.isNotEmpty()) body.put("photoMediaIds", JSONArray().put(draft.photoMediaId))
        return serverActivity(JSONObject(api.request("POST", "$familyPath/activities", body)))
    }

    suspend fun activities(cursor: String?, kind: String? = null): ActivityPage {
        val path = "$familyPath/activities?limit=5" + kind?.let { "&kind=$it" }.orEmpty() + (cursor?.let { "&cursor=${Uri.encode(it)}" } ?: "")
        val page = JSONObject(api.request("GET", path))
        return ActivityPage(page.getJSONArray("items").rows().map(::serverActivity),
            if (page.isNull("nextCursor")) null else page.getString("nextCursor"))
    }

    suspend fun record(id: String) = serverActivity(JSONObject(api.request("GET", "$familyPath/activities/$id")))

    suspend fun weeklyCounts(): String {
        val report = JSONObject(api.request("GET", "$familyPath/weekly-report"))
        val counts = report.getJSONObject("byKind")
        return "놀이 ${counts.getInt("play")}번 · 동화 ${counts.getInt("story")}편 · 전체 기록 ${report.getInt("activityCount")}개"
    }

    suspend fun delete(record: ServerActivity) {
        api.request("DELETE", "$familyPath/activities/${record.id}?version=${record.version}")
    }
}
