package com.airang.app.hosted

import android.net.Uri
import java.time.LocalDate
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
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

    private var generation = 0

    fun clear() {
        generation++
        pages.clear()
        index = 0
        query = ""
    }

    fun previous() {
        if (index > 0) { generation++; index-- }
    }

    suspend fun first(path: String, get: suspend (String) -> JSONObject) {
        clear()
        query = path
        load(false, get)
    }

    suspend fun next(get: suspend (String) -> JSONObject) {
        if (index < pages.lastIndex) { generation++; index++; return }
        if (current?.next != null) load(true, get)
    }

    private suspend fun load(more: Boolean, get: suspend (String) -> JSONObject) {
        val version = ++generation
        val cursor = if (more) current?.next ?: return else null
        val response = try { get(if (cursor == null) query else "$query&cursor=${Uri.encode(cursor)}") }
        catch (e: CancellationException) { throw e }
        catch (e: Exception) { if (version != generation) return else throw e }
        if (version != generation) return
        // The server pages in its own order. Within the page on screen the nearest place comes first, so the large
        // first card is the closest of those shown. Places without an estimate keep their order after the others.
        val rows = response.getJSONArray("items").rows()
            .sortedBy { (it.opt("estimatedTravelMinutes") as? Number)?.toInt() ?: Int.MAX_VALUE }
        val next = response.textOrNull("nextCursor")?.takeUnless { it == cursor }
        if (more && rows.isEmpty() && next == null) {
            pages[index] = pages[index].copy(next = null)
            return
        }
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
    val transit = OutingOriginSearch(f, ::invalidateCatalog)
    var placeError by mutableStateOf<String?>(null)
        private set
    var canRetryPlaces by mutableStateOf(false)
        private set
    private var failedNext = false
    var recommended by mutableStateOf(false)
        private set
    /** The list on screen is the whole catalogue, asked without an origin or a travel time. */
    var allPlaces by mutableStateOf(false)
        private set
    private val recommendable = mutableStateMapOf<String, Boolean>()
    /** Whether the server has any place it would recommend for the chosen child. Null until known. */
    var additionalChildren by mutableStateOf(emptyList<String>())
    private val childQuery get() = "childId=${Uri.encode(child)}" +
        (if (additionalChildren.isEmpty()) "" else "&additionalChildIds=${Uri.encode(additionalChildren.joinToString(","))}")
    val canRecommend get() = recommendable[childQuery]

    /**
     * Asked without an origin or travel time, so the server answers from its catalogue and spends no route lookup.
     * While the age review of every place is on hold the answer is "none", and a recommendation button
     * would only lead to an empty screen.
     */
    suspend fun lookupRecommendations() {
        val id = childQuery
        if (child.isBlank() || id in recommendable) return
        try {
            val result = f.get("${f.familyPath}/place-recommendations?$id&limit=1")
            recommendable[id] = result.getJSONArray("items").length() > 0
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { }
    }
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
        invalidateCatalog()
        browsingReviewArea = false
        f.screen = "outingConditions"
    }

    private fun invalidateCatalog() {
        catalog.clear()
        placeError = null
        canRetryPlaces = false
        failedNext = false
    }

    /**
     * The outing flow was left. Route estimates belong to the search on screen and are held in memory only,
     * so they go with it. Opening a place and coming back is not leaving: the pages and the position stay,
     * because asking again costs the server one route lookup per place.
     */
    fun leaveResults() {
        if (!browsingReviewArea) {
            catalog.clear()
            failedNext = false
            // A quota or configuration failure still applies after the user returns from a place.
            if (canRetryPlaces) placeError = null
            canRetryPlaces = false
        }
    }

    fun returnToResults() {
        f.screen = "places"
        // Only when the list is no longer held, for example after the outing screens were left in between.
        if (!browsingReviewArea && catalog.items == null && placeError == null) again()
    }

    private fun again() = if (allPlaces) browseAll() else search(recommended)

    fun previousPage() {
        places.previous()
        if (canRetryPlaces) placeError = null
        canRetryPlaces = false
        failedNext = false
    }

    fun nextPage() = f.request {
        if (placeError != null && !canRetryPlaces) return@request
        if (browsingReviewArea) neighborhoodPlaces.next(f::get)
        else readCatalog(more = true) { catalog.next(f::get) }
    }

    fun retryPlaces() {
        if (!canRetryPlaces) return
        if (failedNext) nextPage() else again()
    }

    /**
     * Every published place with the server's normal paging, without an origin or a travel time.
     * A place with no coordinates can never pass a travel-time filter, so this is the only list it appears in.
     * It needs no route lookup and works when the day's lookups are used up.
     */
    fun browseAll() = f.request {
        browsingReviewArea = false
        recommended = false
        allPlaces = true
        f.screen = "places"
        readCatalog(more = false) { catalog.first("places?limit=6", f::get) }
    }

    fun search(matches: Boolean) {
        val route = transit.routeQuery() ?: return
        if (matches && child.isBlank()) return
        val path = if (matches) "${f.familyPath}/place-recommendations?$childQuery&limit=3&$route"
            else "places?limit=6&$route"
        f.request {
            if (route != transit.routeQuery()) return@request
            browsingReviewArea = false
            recommended = matches
            allPlaces = false
            f.screen = "places"
            readCatalog(more = false) { catalog.first(path, f::get) }
        }
    }

    private suspend fun readCatalog(more: Boolean, load: suspend () -> Unit) {
        placeError = null
        canRetryPlaces = false
        failedNext = false
        try {
            load()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (e is ApiError && e.code == "SESSION_EXPIRED") throw e
            if (e is ApiError && e.code in setOf("STATION_NOT_FOUND", "INVALID_STATION_ID", "ORIGIN_NOT_FOUND", "INVALID_ORIGIN")) {
                transit.invalidateSelection()
                f.screen = "outingConditions"
                return
            }
            failedNext = more
            val code = (e as? ApiError)?.code
            val unsupported = (e is ApiError && e.status == 501) || code in setOf("UNSUPPORTED_TRAVEL_MODE", "TRAVEL_MODE_UNSUPPORTED")
            canRetryPlaces = !unsupported && code !in setOf("TRANSIT_QUOTA_EXCEEDED", "TRANSIT_NOT_CONFIGURED")
            placeError = if (unsupported) "지금은 ${transit.mode.label} 경로를 찾을 수 없어요. 조건에서 다른 이동수단을 선택해주세요."
            else when (code) {
                "TRANSIT_NOT_CONFIGURED" -> "${transit.mode.label} 경로 조회를 준비하고 있어요."
                "TRANSIT_BUSY" -> "이동시간을 조회하는 사람이 많아요. 잠시 후 다시 시도해주세요."
                "TRANSIT_UNAVAILABLE" -> "${transit.mode.label} 경로를 불러오지 못했어요. 잠시 후 다시 시도해주세요."
                "TRANSIT_QUOTA_EXCEEDED" -> "오늘의 이동시간 조회 한도를 모두 사용했어요. 나중에 다시 시도해주세요."
                else -> errorText(e)
            }
        }
    }

    var placeOrigin by mutableStateOf("places")
        private set
    fun detail(id: String, fromFavorite: Boolean = false) = f.request {
        place = f.get("places/$id")
        placeOrigin = if (fromFavorite) "external" else f.screen
        f.screen = "place"
    }
    fun visit(catalog: Boolean) {
        f.startVisit(place.takeIf { catalog }, child)
    }
    fun saveVisit() = f.request {
        val draft = f.entry?.takeIf { it.isVisit } ?: return@request
        val v = draft.fields
        val body = draft.pendingCreate?.let(::JSONObject) ?: json(
            "childId" to v.child, "durationSeconds" to v.minutes.toInt() * 60,
            "reaction" to v.reaction, "memo" to v.memo,
            "happenedAt" to LocalDate.parse(v.day).atStartOfDay(korea).toInstant().toString()
        ).apply {
            if (v.additionalChildren.isNotEmpty()) put("additionalChildIds", JSONArray(v.additionalChildren))
            val placeId = draft.originalPlace?.let(::JSONObject)?.getString("id")
            if (placeId == null) put("title", v.title.trim()) else put("contentId", placeId)
            if (v.area.isNotBlank()) put("neighborhood", v.area.trim())
            v.files.firstOrNull()?.let { uri -> put("photoMediaIds", JSONArray().put(f.visitPhoto(uri, draft.key))) }
        }
        f.record = f.createEntry("${f.familyPath}/outings", body, draft.key)
        f.finishEntry()
        // The next screen offers sharing only where the server allows it.
        lookupPolicy()
        f.screen = "outingSaved"
    }

    /**
     * Whether the server lets reviews be published, read once so screens do not lead to a feature that is switched off.
     * A failed read leaves it unknown and never fails the action around it; the reviews screen asks again when opened.
     */
    suspend fun lookupPolicy() {
        if (policy != null) return
        try { policy = f.get("${f.familyPath}/review-policy").getBoolean("enabled") }
        catch (e: CancellationException) { throw e }
        catch (_: Exception) { }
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
        invalidateCatalog()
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
    /**
     * The preview stays on screen while it is read again. The two publish consents are tied to the review's version,
     * so a pull keeps what was ticked unless the review itself changed.
     */
    fun refreshPreview() = f.request {
        val id = checkNotNull(previewId)
        preview = f.get("reviews/$id/preview").also { policy = it.getBoolean("enabled") }
    }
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
