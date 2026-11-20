package com.airang.app.hosted

import android.content.Context
import android.net.Uri
import androidx.core.content.edit
import com.airang.app.domain.OutingConditions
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

/** Holds only visited pages. A failed next request leaves the visible page and cursor available for retry. */
internal class PlacePages {
    private data class Page(val items: List<JSONObject>, val next: String?, val reason: String?)
    private val pages = mutableStateListOf<Page>()
    var index by mutableIntStateOf(0)
        private set
    private val current get() = pages.getOrNull(index)
    val items get() = current?.items
    val hasNext get() = index < pages.lastIndex || current?.next != null
    val emptyReason get() = current?.reason
    private var query = ""

    fun previous() { if (index > 0) index-- }

    suspend fun first(path: String, get: suspend (String) -> JSONObject) = load(path, false, get)
    suspend fun next(get: suspend (String) -> JSONObject) = load(query, true, get)

    private suspend fun load(path: String, more: Boolean, get: suspend (String) -> JSONObject) {
        if (more && index < pages.lastIndex) { index++; return }
        if (path != query) {
            pages.clear()
            index = 0
            query = path
        }
        val cursor = if (more) current?.next ?: return else null
        val response = get(if (cursor == null) path else "$path&cursor=${Uri.encode(cursor)}")
        val rows = response.getJSONArray("items").rows()
        val next = response.textOrNull("nextCursor")?.takeUnless { it == cursor }
        if (more && rows.isEmpty() && next == null) {
            pages[index] = pages[index].copy(next = null)
            return
        }
        if (!more) pages.clear()
        pages.add(Page(rows, next, response.textOrNull("emptyReason")))
        index = pages.lastIndex
    }
}

internal class OutingWorkspace(private val f: FamilyWorkspace) {
    val places = PlacePages()
    val feed = ServerList()
    val mine = ServerList()
    var place by mutableStateOf<JSONObject?>(null)
    var child by mutableStateOf(f.family.children.firstOrNull()?.id.orEmpty())
    private val prefs = f.context.getSharedPreferences("hosted-account-ui", Context.MODE_PRIVATE)
    private val originKey = "${f.user}/${f.family.family.id}/outing-stations"
    private val savedOrigins = JSONObject(prefs.getString(originKey, "{}") ?: "{}")
    var stations by mutableStateOf(savedOrigins.keys().asSequence().sorted().toList())
        private set
    var station by mutableStateOf(prefs.getString("$originKey/selected", "").orEmpty())
        private set
    var neighborhood by mutableStateOf(savedOrigins.optJSONObject(station)?.optString("neighborhood").orEmpty())
    var district by mutableStateOf(savedOrigins.optJSONObject(station)?.optString("district").orEmpty())
    var areas by mutableStateOf<List<JSONObject>?>(null)
    var recommended by mutableStateOf(false)
        private set
    var policy by mutableStateOf<Boolean?>(null)
    var publicReview by mutableStateOf<JSONObject?>(null)
    var preview by mutableStateOf<JSONObject?>(null)

    fun conditions() {
        f.screen = "outingConditions"
        if (areas == null) f.request { areas = f.get("places/areas").getJSONArray("items").rows() }
    }

    fun nextPage() = f.request { places.next(f::get) }

    fun search(matches: Boolean) = f.request {
        recommended = matches
        val path = buildString {
            if (matches) append("${f.familyPath}/place-recommendations?childId=$child&limit=3")
            else append("places?limit=10")
            if (neighborhood.isNotBlank()) append("&neighborhood=${Uri.encode(neighborhood.trim())}")
            if (district.isNotBlank()) append("&district=${Uri.encode(district)}")
        }
        places.first(path, f::get)
        f.screen = "places"
    }

    fun addStation(input: String) {
        val name = OutingConditions.stationName(input) ?: return
        val existing = stations.firstOrNull { it.equals(name, ignoreCase = true) }
        if (existing != null) { selectStation(existing); return }
        savedOrigins.put(name, json("district" to district, "neighborhood" to neighborhood))
        stations = savedOrigins.keys().asSequence().sorted().toList()
        station = name
        prefs.edit { putString(originKey, savedOrigins.toString()); putString("$originKey/selected", name) }
    }
    fun selectStation(name: String) {
        val origin = savedOrigins.optJSONObject(name) ?: return
        station = name
        prefs.edit { putString("$originKey/selected", name) }
        district = origin.getString("district")
        neighborhood = origin.getString("neighborhood")
        if (f.screen != "outingConditions") search(recommended)
    }

    private fun changeArea(region: String, local: String) {
        station = ""
        prefs.edit { remove("$originKey/selected") }
        district = region
        neighborhood = local
        if (f.screen != "outingConditions") search(false)
    }
    fun area(value: String) = changeArea(value, "")
    fun neighborhood(value: String) = changeArea(district, value)
    fun resetArea() = changeArea("", "")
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
