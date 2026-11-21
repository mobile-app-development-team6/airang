package com.airang.app.hosted

import android.content.Context
import android.net.Uri
import androidx.core.content.edit
import java.time.LocalDate
import com.airang.app.domain.OutingConditions
import androidx.compose.runtime.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject

internal class ServerList {
    var items by mutableStateOf<List<JSONObject>?>(null)
        private set
    var cursor by mutableStateOf<String?>(null)
        private set
    private var path: String? = null

    fun clear() {
        items = null
        cursor = null
        path = null
    }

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

internal data class HelpfulReaction(val selected: Boolean, val count: Int)

internal class OutingWorkspace(private val f: FamilyWorkspace) {
    private val catalog = PlacePages()
    private val neighborhoodPlaces = PlacePages()
    var browsingReviewArea by mutableStateOf(false)
        private set
    val places get() = if (browsingReviewArea) neighborhoodPlaces else catalog
    var feedArea by mutableStateOf("")
        private set
    var feedAge by mutableStateOf("")
        private set
    var draftOrigin = "detail"
        private set
    var previewOrigin = "mine"
        private set
    var previewId by mutableStateOf<String?>(null)
        private set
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
    private val reviewLock = Mutex()
    var reaction by mutableStateOf<HelpfulReaction?>(null)
        private set
    var reviewUnavailable by mutableStateOf(false)
        private set
    var ownReview by mutableStateOf(false)
        private set
    var publicReview by mutableStateOf<JSONObject?>(null)
        private set
    var preview by mutableStateOf<JSONObject?>(null)

    fun conditions() {
        browsingReviewArea = false
        f.screen = "outingConditions"
        if (areas == null) f.request { areas = f.get("places/areas").getJSONArray("items").rows() }
    }

    fun nextPage() = f.request { places.next(f::get) }

    fun search(matches: Boolean) = f.request {
        browsingReviewArea = false
        recommended = matches
        val path = buildString {
            if (matches) append("${f.familyPath}/place-recommendations?childId=$child&limit=3")
            else append("places?limit=6")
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
    var placeFromFavorite by mutableStateOf(false)
        private set
    fun detail(id: String, fromFavorite: Boolean = false) = f.request {
        place = f.get("places/$id")
        placeFromFavorite = fromFavorite
        f.screen = "place"
    }
    fun visit(catalog: Boolean) {
        f.startVisit(place.takeIf { catalog }, child)
    }
    fun saveVisit(title: String, seconds: Int, reaction: String, memo: String, area: String,
        visitedOn: LocalDate? = null, photoUri: String = "", photoKey: String = "") = f.request {
        val body = json("childId" to child, "durationSeconds" to seconds, "reaction" to reaction, "memo" to memo)
        place?.let { body.put("contentId", it.getString("id")) } ?: body.put("title", title.trim())
        if (area.isNotBlank()) body.put("neighborhood", area.trim())
        visitedOn?.let { body.put("happenedAt", it.atStartOfDay(korea).toInstant().toString()) }
        if (photoUri.isNotEmpty()) body.put("photoMediaIds", JSONArray().put(f.visitPhoto(photoUri, photoKey)))
        f.record = f.createEntry("${f.familyPath}/outings", body, photoKey)
        f.finishEntry()
        f.screen = "outingSaved"
    }
    private fun feedQuery(area: String, age: String) = buildString {
        append("public/reviews?limit=20")
        if (area.isNotBlank()) append("&neighborhood=${Uri.encode(area)}")
        if (age.isNotBlank()) append("&ageBand=${Uri.encode(age)}")
    }
    private suspend fun readFeed(area: String, age: String, more: Boolean = false) {
        try {
            feed.read(f, feedQuery(area, age), more)
        } catch (e: ApiError) {
            if (e.status != 503 || e.code != "PUBLIC_SHARING_DISABLED") throw e
            disablePublicSharing()
        }
    }
    private fun disablePublicSharing() {
        policy = false
        feed.clear()
    }
    fun community() = f.request {
        feed.clear()
        policy = null
        f.screen = "community"
        policy = f.get("${f.familyPath}/review-policy").getBoolean("enabled")
        if (policy == true) readFeed(feedArea, feedAge)
    }
    fun filterFeed(area: String, age: String) = f.request {
        if (policy != true) return@request
        feed.clear()
        feedArea = area.trim()
        feedAge = age
        readFeed(feedArea, feedAge)
    }
    fun moreFeed() = f.request { if (policy == true) readFeed(feedArea, feedAge, true) }
    var reviewId by mutableStateOf<String?>(null)
        private set

    fun openReview(id: String) {
        if (policy == false) return
        reviewId = id
        publicReview = null
        reaction = null
        ownReview = false
        reviewUnavailable = false
        f.screen = "public"
    }

    private fun handleReviewError(id: String, error: ApiError) {
        if (reviewId != id) return
        when {
            error.status == 503 && error.code == "PUBLIC_SHARING_DISABLED" -> disablePublicSharing()
            error.status == 404 -> reviewUnavailable = true
            else -> throw error
        }
        publicReview = null
        reaction = null
    }

    private suspend fun readReaction(id: String) {
        val result = f.get("reviews/$id/helpful")
        check(result.getString("reviewId") == id)
        if (reviewId == id) reaction = HelpfulReaction(result.getBoolean("helpful"), result.getInt("helpfulCount"))
    }

    suspend fun refreshPublicReview(id: String, reactionOnly: Boolean = false) = reviewLock.withLock {
        if (reviewId != id || policy == false) return@withLock
        reviewUnavailable = false
        reaction = null
        try {
            if (!reactionOnly || publicReview == null) {
                val latest = f.get("public/reviews/$id")
                check(latest.getString("id") == id)
                if (reviewId != id) return@withLock
                publicReview = latest
            }
            readReaction(id)
        } catch (e: ApiError) {
            handleReviewError(id, e)
        }
    }
    fun reviewAreaPlaces() = f.request {
        val area = checkNotNull(publicReview).getString("neighborhood")
        val field = if (area.endsWith("구") || area.endsWith("군")) "district" else "neighborhood"
        neighborhoodPlaces.first("places?limit=6&$field=${Uri.encode(area)}", f::get)
        browsingReviewArea = true
        f.screen = "places"
    }
    private val authorDrafts = HostedReviewDraft(f)
    private var reviewActivity: String? = null
    var editorReview by mutableStateOf<OwnReview?>(null)
        private set
    var reviewSync by mutableStateOf(ReviewSync.CURRENT)
        private set
    var pendingReviewInput: JSONObject? = null
        private set

    fun draft() = f.request {
        val activity = checkNotNull(f.record).getString("id")
        policy = f.get("${f.familyPath}/review-policy").getBoolean("enabled")
        val review = authorDrafts.lookup(activity)
        reviewActivity = activity
        draftOrigin = f.screen
        previewOrigin = draftOrigin
        editorReview = review
        reviewSync = ReviewSync.CURRENT
        pendingReviewInput = if (review == null) authorDrafts.pending(activity) else null
        if (review == null || review.state == "draft") f.screen = "draft"
        else loadPreview(review.id)
    }

    fun editPreview() = f.request {
        val r = checkNotNull(preview)
        val activity = reviewActivity
        val review = if (activity == null) OwnReview.preview(r, emptyList()) else authorDrafts.lookup(activity)
        if (review == null || review.id != r.getString("id") || review.state !in setOf("published", "draft")) {
            loadPreview(r.getString("id"))
            throw ApiError(409, "REVIEW_VERSION_OR_STATE")
        }
        editorReview = review
        pendingReviewInput = null
        reviewSync = ReviewSync.CURRENT
        f.screen = "reviewEdit"
    }

    private suspend fun reloadEditor() {
        reviewSync = ReviewSync.NEEDS_LOOKUP
        val activity = reviewActivity
        editorReview = if (activity != null) {
            val latest = authorDrafts.lookup(activity)
            if (latest?.state == "published") policy = f.get("${f.familyPath}/review-policy").getBoolean("enabled")
            latest
        } else {
            val latest = f.get("reviews/${checkNotNull(previewId)}/preview")
            preview = latest
            policy = latest.getBoolean("enabled")
            OwnReview.preview(latest, emptyList())
        }
        reviewSync = ReviewSync.CHANGED
    }

    fun refreshEditor() = f.request { reloadEditor() }
    fun confirmLatestReview() { if (reviewSync == ReviewSync.CHANGED) reviewSync = ReviewSync.CURRENT }
    fun viewExistingReview() = f.request { loadPreview(checkNotNull(editorReview).id) }

    fun previewDraft(title: String, body: String, area: String, photos: List<String>) = f.request {
        check(reviewSync == ReviewSync.CURRENT && editorReview == null)
        val activity = checkNotNull(reviewActivity)
        val text = ReviewText(title.trim(), body.trim(), area.trim())
        val id = try {
            authorDrafts.create(activity, text, photos)
        } catch (failure: Exception) {
            if (failure !is java.io.IOException && !(failure is ApiError && (failure.status >= 500 ||
                    failure.code in setOf("REVIEW_ALREADY_EXISTS", "IDEMPOTENCY_CONFLICT")))) throw failure
            reloadEditor()
            val existing = editorReview
            if (existing?.state == "draft" && existing.text == text && existing.photos == photos) {
                reviewSync = ReviewSync.CURRENT
                loadPreview(existing.id)
            } else if (existing == null && failure is ApiError && failure.status == 409) authorDrafts.forget(activity)
            return@request
        }
        loadPreview(id)
    }
    private suspend fun loadPreview(id: String) {
        previewId = id
        preview = null
        f.screen = "preview"
        preview = f.get("reviews/$id/preview").also { policy = it.getBoolean("enabled") }
    }
    fun refreshPreview() = f.request { loadPreview(checkNotNull(previewId)) }
    fun mine(more: Boolean = false) = f.request { mine.read(f, "users/me/reviews?limit=20", more); f.screen = "mine" }
    fun own(id: String) = f.request {
        reviewActivity = null
        editorReview = null
        reviewSync = ReviewSync.CURRENT
        previewOrigin = "mine"
        loadPreview(id)
    }
    fun publish(consent: Boolean, imageConsent: Boolean) = f.request {
        val r = checkNotNull(preview)
        require(r.optBoolean("enabled") && consent && (r.getInt("selectedImageCount") == 0 || imageConsent))
        withCurrentPreview(r) {
            preview = JSONObject(f.api.request("POST", "reviews/${r.getString("id")}/publish",
                json("version" to r.getInt("version"), "consent" to consent, "imageConsent" to imageConsent)))
        }
    }
    fun change(title: String, body: String, area: String, consent: Boolean) = f.request {
        val review = checkNotNull(editorReview)
        require(consent && reviewSync == ReviewSync.CURRENT && (review.state == "draft" ||
            (review.state == "published" && policy == true && f.screen == "reviewEdit")))
        val fields = ReviewText(title, body, area).json().put("version", review.version).put("consent", true)
        val latest = try {
            JSONObject(f.api.request("PATCH", "reviews/${review.id}", fields))
        } catch (failure: Exception) {
            if (failure !is java.io.IOException && !(failure is ApiError &&
                    (failure.status >= 500 || failure.status == 404 || failure.code == "REVIEW_VERSION_OR_STATE"))) throw failure
            reloadEditor()
            return@request
        }
        previewId = review.id
        preview = latest
        editorReview = OwnReview.preview(latest, review.photos)
        f.screen = "preview"
    }
    private suspend fun withCurrentPreview(current: JSONObject, write: suspend () -> Unit) {
        try {
            write()
        } catch (e: ApiError) {
            when {
                e.code == "REVIEW_VERSION_OR_STATE" -> loadPreview(current.getString("id"))
                e.status == 503 && e.code == "PUBLIC_SHARING_DISABLED" -> {
                    disablePublicSharing()
                    preview = JSONObject(current.toString()).put("enabled", false)
                }
            }
            throw e
        }
    }
    fun delete() = f.request {
        val r = checkNotNull(preview)
        try {
            withCurrentPreview(r) {
                f.api.request("DELETE", "reviews/${r.getString("id")}?version=${r.getInt("version")}")
            }
        } catch (e: ApiError) {
            // The review is already withdrawn when only the file cleanup is still pending. Show the new state.
            if (e.code != "PUBLIC_MEDIA_DELETE_PENDING") throw e
        }
        mine.read(f, "users/me/reviews?limit=20")
        f.screen = "mine"
    }
    fun helpful(add: Boolean) = f.request {
        val id = reviewId ?: return@request
        reviewLock.withLock {
            val current = reaction ?: return@withLock
            if (reviewId != id || policy == false || ownReview || current.selected == add) return@withLock
            reaction = null
            try {
                f.api.request(if (add) "PUT" else "DELETE", "reviews/$id/helpful")
                readReaction(id)
            } catch (e: ApiError) {
                if (e.status == 403 && e.code == "OWN_REVIEW_HELPFUL" && reviewId == id) {
                    ownReview = true
                    reaction = current
                } else handleReviewError(id, e)
            }
        }
    }
    fun report(reason: String, details: String) = f.request {
        f.api.request("POST", "reviews/${publicReview!!.getString("id")}/reports", json("reason" to reason, "details" to details))
        f.screen = "reported"
    }
}
