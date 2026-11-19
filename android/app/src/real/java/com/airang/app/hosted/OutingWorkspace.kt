package com.airang.app.hosted

import android.net.Uri
import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject

internal class ServerList {
    var items by mutableStateOf<List<JSONObject>?>(null)
        private set
    var cursor by mutableStateOf<String?>(null)
        private set
    private var path: String? = null

    suspend fun read(f: FamilyWorkspace, query: String, more: Boolean = false): JSONObject {
        val append = more && path == query && cursor != null
        val suffix = if (append) "&cursor=${Uri.encode(cursor)}" else ""
        val result = f.get(query + suffix)
        val rows = result.getJSONArray("items").rows()
        items = if (append) (items.orEmpty() + rows).distinctBy { it.getString("id") } else rows
        path = query
        cursor = result.textOrNull("nextCursor")
        return result
    }
}

internal class OutingWorkspace(private val f: FamilyWorkspace) {
    val places = ServerList()
    val feed = ServerList()
    val mine = ServerList()
    var place by mutableStateOf<JSONObject?>(null)
    var child by mutableStateOf(f.family.children.firstOrNull()?.id.orEmpty())
    var neighborhood by mutableStateOf("")
    var district by mutableStateOf("")
    var areas by mutableStateOf<List<JSONObject>?>(null)
    var recommended by mutableStateOf(false)
    var emptyReason by mutableStateOf<String?>(null)
    var policy by mutableStateOf<Boolean?>(null)
    var publicReview by mutableStateOf<JSONObject?>(null)
    var preview by mutableStateOf<JSONObject?>(null)
    private var query = "places?limit=20"
    fun search(matches: Boolean, more: Boolean = false) = f.request {
        if(areas == null) areas=f.get("places/areas").getJSONArray("items").rows()
        val path = if (more) query else buildString {
            if (matches) append("${f.familyPath}/place-recommendations?childId=$child&limit=20")
            else append("places?limit=20")
            if (neighborhood.isNotBlank()) append("&neighborhood=${Uri.encode(neighborhood.trim())}")
            if (district.isNotBlank()) append("&district=${Uri.encode(district)}")
        }
        val result = places.read(f, path, more)
        query = path
        if (!more) recommended = matches
        emptyReason = result.textOrNull("emptyReason")
        f.screen = "places"
    }
    fun area(value:String){district=value;neighborhood="";search(false)}
    fun neighborhood(value:String){neighborhood=value;search(false)}
    fun resetArea(){district="";neighborhood="";search(false)}
    fun detail(id: String) = f.request { place = f.get("places/$id"); f.screen = "place" }
    fun visit(catalog: Boolean) {
        if (!catalog) place = null
        f.screen = "visit"
    }
    fun saveVisit(title: String, seconds: Int, reaction: String, memo: String, area: String) = f.request {
        val body = json("childId" to child, "durationSeconds" to seconds, "reaction" to reaction, "memo" to memo)
        place?.let { body.put("contentId", it.getString("id")) } ?: body.put("title", title.trim())
        if (area.isNotBlank()) body.put("neighborhood", area.trim())
        f.record = f.create("${f.familyPath}/outings", body)
        f.screen = "detail"
    }
    fun community() = f.request {
        policy = f.get("${f.familyPath}/review-policy").getBoolean("enabled")
        f.screen = "community"
        if (policy == true) feed.read(f, "public/reviews?limit=20")
    }
    fun moreFeed() = f.request { feed.read(f, "public/reviews?limit=20", true) }
    fun openReview(id: String) = f.request { publicReview = f.get("public/reviews/$id"); f.screen = "public" }
    fun draft() = f.request {
        policy = f.get("${f.familyPath}/review-policy").getBoolean("enabled")
        f.screen = if (policy == true) "draft" else "community"
    }
    fun previewDraft(title: String, body: String, area: String, photos: List<String>) = f.request {
        val draft = f.create("${f.familyPath}/review-drafts", json("activityId" to f.record!!.getString("id"),
            "title" to title.trim(), "body" to body.trim(), "neighborhood" to area.trim(), "photoMediaIds" to JSONArray(photos)))
        preview = f.get("reviews/${draft.getString("id")}/preview")
        f.screen = "preview"
    }
    fun mine(more: Boolean = false) = f.request { mine.read(f, "users/me/reviews?limit=20", more); f.screen = "mine" }
    fun own(id: String) = f.request { preview = f.get("reviews/$id/preview"); f.screen = "preview" }
    fun publish(consent: Boolean, imageConsent: Boolean) = f.request {
        val r = checkNotNull(preview)
        require(consent && (r.getInt("selectedImageCount") == 0 || imageConsent))
        preview = JSONObject(f.api.request("POST", "reviews/${r.getString("id")}/publish",
            json("version" to r.getInt("version"), "consent" to consent, "imageConsent" to imageConsent)))
    }
    fun change(title: String, body: String, area: String, consent: Boolean) = f.request {
        val r = checkNotNull(preview)
        require(consent)
        val path = "reviews/${r.getString("id")}"
        f.api.request("PATCH", path, json("version" to r.getInt("version"), "title" to title, "body" to body,
            "neighborhood" to area, "consent" to consent))
        preview = f.get("$path/preview")
        f.screen = "preview"
    }
    fun delete() = f.request {
        val r = checkNotNull(preview)
        f.api.request("DELETE", "reviews/${r.getString("id")}?version=${r.getInt("version")}")
        mine.read(f, "users/me/reviews?limit=20")
        f.screen = "mine"
    }
    fun helpful(add: Boolean) = f.request {
        val id = publicReview!!.getString("id")
        f.api.request(if (add) "PUT" else "DELETE", "reviews/$id/helpful")
        publicReview = f.get("public/reviews/$id")
    }
    fun report(reason: String, details: String) = f.request {
        f.api.request("POST", "reviews/${publicReview!!.getString("id")}/reports", json("reason" to reason, "details" to details))
        f.screen = "reported"
    }
}
