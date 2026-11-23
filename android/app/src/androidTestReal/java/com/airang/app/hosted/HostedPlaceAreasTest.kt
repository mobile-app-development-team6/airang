package com.airang.app.hosted

import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.foundation.layout.height
import androidx.compose.ui.test.*
import androidx.compose.ui.unit.dp
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.domain.OutingTravelMode
import com.airang.app.ui.AirangTheme
import java.io.File
import java.io.IOException
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class HostedPlaceAreasTest {
    @get:Rule val compose = createComposeRule()
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val user = requestKey()
    private val family = FamilyDetails(Family("f", "가족", true), emptyList(), listOf(Child("kid", "아이", "2022-01-01")), emptyList(), null)
    private val prefs = context.getSharedPreferences("hosted-account-ui", Context.MODE_PRIVATE)
    private val stationKey = "$user/f/transit-station-id"
    private val line4 = "krrail:111111111111111111111111"
    private val line9 = "krrail:222222222222222222222222"
    private val cursor = "11111111-1111-4111-8111-111111111111"
    private val requests = CopyOnWriteArrayList<Uri>()
    private val cityHallId = "place:chuncheon-hall"
    private val cityHall = json("id" to cityHallId, "name" to "춘천시청", "address" to "강원특별자치도 춘천시 시청길 11",
        "latitude" to 37.8813, "longitude" to 127.7298)
    private var originSearch: (String) -> List<JSONObject> = { query ->
        if (query == "춘천") listOf(cityHall) else emptyList()
    }
    private val stationSearch: (String) -> List<JSONObject> = { query ->
        if (query == "동작") listOf(station(line4, "서울 도시철도 4호선"), station(line9, "서울 도시철도 9호선")) else emptyList()
    }
    private var restore: (String) -> JSONObject = { id ->
        if (id == line9) station(line9, "서울 도시철도 9호선") else throw ApiError(404, "STATION_NOT_FOUND")
    }
    private var places: (Uri) -> String = { uri ->
        val second = uri.getQueryParameter("cursor") != null
        val place = json("id" to if (second) "b" else "a", "title" to if (second) "두 번째 장소" else "첫 번째 장소", "neighborhood" to "상도동")
        if (uri.getQueryParameter("maxTravelMinutes") != null) place.put("estimatedTravelMinutes", if (second) 22 else 17)
        json("items" to JSONArray().put(place), "nextCursor" to if (second) JSONObject.NULL else cursor).toString()
    }
    private val api = HostedApi(Transport { method, path, body, bearer ->
        assertEquals("GET", method)
        assertNull(body)
        assertEquals("test-access", bearer)
        val uri = Uri.parse("https://fixture.invalid/$path")
        requests += uri
        when (uri.path) {
            "/transit/origins" -> json("items" to JSONArray(originSearch(requireNotNull(uri.getQueryParameter("query"))))).toString()
            "/transit/stations" -> json("items" to JSONArray(stationSearch(requireNotNull(uri.getQueryParameter("query"))))).toString()
            "/places", "/families/f/place-recommendations" -> places(uri)
            "/places/a" -> """{"id":"a","title":"첫 번째 장소","details":{}}"""
            else -> {
                check(uri.path.orEmpty().startsWith("/transit/stations/"))
                restore(requireNotNull(uri.lastPathSegment)).toString()
            }
        }
    }, MemorySessions().apply { save(Tokens("test-access", "refresh", Long.MAX_VALUE)) })

    private fun station(id: String, line: String) =
        json("id" to id, "name" to "동작", "line" to line, "longitude" to 126.98, "latitude" to 37.5)

    private fun workspace(actor: String = user): FamilyWorkspace {
        val request: (suspend () -> Unit) -> Unit = { runBlocking { it() } }
        return FamilyWorkspace(context, family, actor, api, MyServices(api, request), request) {}
    }

    private fun selectOrigin(o: OutingWorkspace) = runBlocking {
        o.transit.edit("춘천")
        o.transit.lookup()
        o.transit.choose(o.transit.options!!.single { it.id == cityHallId })
    }

    @After fun cleanup() {
        val edit = prefs.edit()
        prefs.all.keys.filter { it.startsWith("$user/") }.forEach(edit::remove)
        edit.commit()
    }

    @Test fun bothCatalogsApplyConfirmedOriginAndModeAndKeepStayDurationSeparate() {
        val f = workspace()
        val o = f.outings
        o.conditions()
        selectOrigin(o)
        for ((index, minutes) in listOf(30, 60, 90).withIndex()) {
            val mode = listOf(OutingTravelMode.TRANSIT, OutingTravelMode.CAR, OutingTravelMode.WALK)[index]
            o.transit.setMode(mode)
            o.transit.setMinutes(minutes)
            val recommended = index == 1
            o.search(recommended)
            val first = requests.last()
            assertEquals(if (recommended) "/families/f/place-recommendations" else "/places", first.path)
            assertEquals(if (recommended) "kid" else null, first.getQueryParameter("childId"))
            assertNull(first.getQueryParameter("originStationId"))
            assertEquals("37.8813", first.getQueryParameter("originLatitude"))
            assertEquals("127.7298", first.getQueryParameter("originLongitude"))
            assertEquals(mode.wire, first.getQueryParameter("travelMode"))
            assertEquals(minutes.toString(), first.getQueryParameter("maxTravelMinutes"))
            assertNull(first.getQueryParameter("neighborhood"))
            assertNull(first.getQueryParameter("district"))
            assertNull(first.getQueryParameter("cursor"))
            assertNull(first.getQueryParameter("maxDurationMinutes"))
            assertEquals(0, o.places.index)
            o.nextPage()
            val next = requests.last()
            assertEquals(first.path, next.path)
            first.queryParameterNames.forEach { assertEquals(first.getQueryParameter(it), next.getQueryParameter(it)) }
            assertEquals(cursor, next.getQueryParameter("cursor"))
            assertEquals("b", o.places.items!!.single().getString("id"))
            f.back()
            assertEquals("outingConditions", f.screen)
            assertNull(o.places.items)
        }
        val restored = workspace().outings.transit
        runBlocking { restored.lookup() }
        assertNull(restored.selected)
        assertFalse(restored.canSearch)
        assertEquals(90, restored.minutes)
        assertTrue(requests.none { it.path == "/places/areas" })
        assertNull(workspace("other-$user").outings.transit.selected)
        val saved = prefs.all.filterKeys { it.startsWith("$user/") }.values.joinToString()
        for (privateValue in listOf("estimatedTravelMinutes", cityHallId, "시청길", "37.8813", "127.7298")) {
            assertFalse(saved.contains(privateValue))
        }
    }

    @Test fun failedNextPageAndQuotaKeepConditionsAndAnEmptyResponseRemainsDistinct() {
        val f = workspace()
        val o = f.outings
        o.conditions()
        selectOrigin(o)
        o.search(false)
        val normal = places
        places = { throw IOException("offline") }
        o.nextPage()
        assertEquals(0, o.places.index)
        assertEquals("a", o.places.items!!.single().getString("id"))
        assertTrue(o.places.hasNext)
        assertNotNull(o.placeError)
        places = normal
        o.retryPlaces()
        assertEquals("b", o.places.items!!.single().getString("id"))

        val errors = listOf("TRANSIT_UNAVAILABLE", "TRANSIT_QUOTA_EXCEEDED").map { code ->
            places = { throw ApiError(503, code) }
            val start = requests.size
            o.search(false)
            assertEquals(start + 1, requests.size)
            assertNull(o.places.items)
            assertEquals(cityHallId, o.transit.selected!!.id)
            requireNotNull(o.placeError)
        }
        assertNotEquals(errors.first(), errors.last())

        places = normal
        o.search(false)
        places = { throw ApiError(503, "TRANSIT_QUOTA_EXCEEDED") }
        o.nextPage()
        assertFalse(o.canRetryPlaces)
        assertEquals("a", o.places.items!!.single().getString("id"))
        val pagedRequests = requests.count { it.path == "/places" }
        o.detail("a")
        f.back()
        assertEquals("places", f.screen)
        assertEquals(errors.last(), o.placeError)
        // The page that was on screen is still there after looking at one of its places.
        assertEquals("a", o.places.items!!.single().getString("id"))
        o.retryPlaces()
        o.nextPage()
        assertEquals(pagedRequests, requests.count { it.path == "/places" })

        places = { """{"items":[],"nextCursor":null}""" }
        o.search(false)
        assertTrue(o.places.items!!.isEmpty())
        assertNull(o.placeError)
    }

    @Test fun openingAPlaceAndComingBackKeepsThePagesAndThePositionWithoutAskingAgain() {
        val f = workspace()
        val o = f.outings
        o.conditions()
        selectOrigin(o)
        o.search(false)
        o.nextPage()
        assertEquals(1, o.places.index)
        fun asked() = requests.count { it.path == "/places" }
        val before = asked()
        repeat(3) {
            o.detail("a")
            assertEquals("place", f.screen)
            f.back()
        }
        assertEquals("places", f.screen)
        assertEquals(1, o.places.index)
        assertEquals("b", o.places.items!!.single().getString("id"))
        compose.setContent { AirangTheme { HostedOutingSearch(f, false, null) {} } }
        compose.onNodeWithText("두 번째 장소").assertIsDisplayed()
        compose.onNodeWithText("자동차 약 22분", substring = true).assertDoesNotExist()
        compose.onNodeWithText("대중교통 약 22분", substring = true).assertIsDisplayed()
        compose.runOnIdle { o.previousPage() }
        compose.onNodeWithText("첫 번째 장소").assertIsDisplayed()
        assertEquals(before, asked())

        // A changed condition is a new search.
        compose.runOnIdle { f.back() }
        assertEquals("outingConditions", f.screen)
        assertNull(o.places.items)
        compose.runOnIdle { o.transit.setMinutes(30); o.search(false) }
        assertEquals(before + 1, asked())
        assertEquals("30", requests.last().getQueryParameter("maxTravelMinutes"))

        // Leaving the outing screens drops the estimates; coming back to the list asks once more.
        compose.runOnIdle { o.detail("a"); o.leaveResults() }
        assertNull(o.places.items)
        compose.runOnIdle { f.back() }
        assertEquals("places", f.screen)
        assertEquals(before + 2, asked())
        compose.runOnIdle { o.detail("a"); f.screen = "home" }
        assertNull(o.places.items)
    }

    @Test fun recommendationIsOfferedOnlyWhenTheServerHasAPlaceForTheChildAndAskingCostsNoRoute() {
        val normal = places
        places = { uri ->
            if (uri.path == "/families/f/place-recommendations" && uri.getQueryParameter("maxTravelMinutes") == null)
                """{"items":[],"nextCursor":null,"emptyReason":"PLACE_RECOMMENDATION_REVIEW_REQUIRED"}"""
            else normal(uri)
        }
        val held = workspace()
        held.outings.conditions()
        compose.setContent { AirangTheme { HostedOutingSearch(held, false, null) {} } }
        compose.waitUntil(5_000) { held.outings.canRecommend == false }
        compose.onNodeWithText("우리 가족 장소 추천").assertDoesNotExist()
        compose.onNodeWithText("우리 가족 장소 찾기").assertExists()
        val check = requests.single { it.path == "/families/f/place-recommendations" }
        assertEquals("kid", check.getQueryParameter("childId"))
        assertEquals("1", check.getQueryParameter("limit"))
        for (name in listOf("originLatitude", "originLongitude", "originStationId", "travelMode", "maxTravelMinutes"))
            assertNull(name, check.getQueryParameter(name))

        places = normal
        val ready = workspace().outings
        runBlocking { ready.lookupRecommendations(); ready.lookupRecommendations() }
        assertEquals(true, ready.canRecommend)
        assertEquals(2, requests.count { it.path == "/families/f/place-recommendations" })
    }

    @Test fun everyPlaceCanBeBrowsedWithoutAnOriginFromTheConditionsAndFromAShortOrEmptyResult() {
        val f = workspace()
        val o = f.outings
        o.conditions()
        compose.setContent { AirangTheme { HostedOutingSearch(f, false, null) {} } }
        compose.onNodeWithText("우리 가족 장소 찾기").assertIsNotEnabled()
        compose.onNodeWithText(allPlacesLabel).performScrollTo().assertIsEnabled().performClick()
        compose.waitUntil(5_000) { o.places.items != null }
        assertTrue(o.allPlaces)
        val all = requests.last { it.path == "/places" }
        assertEquals("6", all.getQueryParameter("limit"))
        for (name in listOf("originLatitude", "originLongitude", "originStationId", "travelMode", "maxTravelMinutes", "cursor"))
            assertNull(name, all.getQueryParameter(name))
        compose.onNodeWithText("전체 장소").assertIsDisplayed()
        compose.onNodeWithText("첫 번째 장소").assertIsDisplayed()
        compose.onNodeWithText("약 17분", substring = true).assertDoesNotExist()
        compose.onNodeWithText(allPlacesLabel).assertDoesNotExist()
        compose.runOnIdle { o.nextPage() }
        assertEquals(cursor, requests.last().getQueryParameter("cursor"))
        assertNull(requests.last().getQueryParameter("maxTravelMinutes"))
        compose.onNodeWithText("두 번째 장소").assertIsDisplayed()
        // Opening a place from this list and coming back keeps it as well.
        val asked = requests.count { it.path == "/places" }
        compose.runOnIdle { o.detail("a"); f.back() }
        assertEquals(asked, requests.count { it.path == "/places" })
        assertEquals(1, o.places.index)

        // A travel-time search that finds nothing, or runs out of lookups, still leads to the whole list.
        compose.runOnIdle { f.back() }
        selectOrigin(o)
        val normal = places
        places = { uri -> if (uri.getQueryParameter("maxTravelMinutes") != null) """{"items":[],"nextCursor":null}""" else normal(uri) }
        compose.runOnIdle { o.search(false) }
        assertFalse(o.allPlaces)
        compose.onNodeWithText("조건에 맞는 장소가 없어요").assertIsDisplayed()
        compose.onNodeWithText(allPlacesLabel).performScrollTo().assertIsDisplayed()
        places = { uri -> if (uri.getQueryParameter("maxTravelMinutes") != null) throw ApiError(503, "TRANSIT_QUOTA_EXCEEDED") else normal(uri) }
        compose.runOnIdle { f.back(); o.search(false) }
        assertNotNull(o.placeError)
        compose.onNodeWithText(allPlacesLabel).performScrollTo().performClick()
        compose.waitUntil(5_000) { o.allPlaces && o.places.items != null }
        assertNull(o.placeError)
        compose.onNodeWithText("첫 번째 장소").assertIsDisplayed()
    }

    @Test fun placesOnAPageAreShownNearestFirstAndThoseWithoutAnEstimateLast() {
        fun place(id: String, minutes: Int?) = json("id" to id, "title" to "장소 $id", "neighborhood" to "상도동",
            "estimatedTravelMinutes" to (minutes ?: JSONObject.NULL))
        places = { json("items" to JSONArray(listOf(place("far", 52), place("unknown", null), place("near", 42),
            place("unknown2", null), place("mid", 50), place("same", 42))), "nextCursor" to JSONObject.NULL).toString() }
        val f = workspace()
        val o = f.outings
        o.conditions()
        selectOrigin(o)
        o.search(false)
        assertEquals(listOf("near", "same", "mid", "far", "unknown", "unknown2"), o.places.items!!.map { it.getString("id") })
        compose.setContent { AirangTheme { HostedOutingSearch(f, false, null) {} } }
        // The large first card with its own button is the nearest place.
        compose.onNodeWithText("대중교통 약 42분 · 상도동").assertIsDisplayed()
        compose.onNodeWithText("이 장소 자세히 보기").assertIsDisplayed()
    }

    @Test fun originSuggestionsAndTheStatusLineAreScrolledIntoViewOnAShortScreen() {
        val f = workspace()
        f.outings.conditions()
        // About what is left of a phone screen once the keyboard is up.
        compose.setContent {
            AirangTheme {
                androidx.compose.foundation.layout.Box(androidx.compose.ui.Modifier.height(400.dp)) { HostedOutingSearch(f, false, null) {} }
            }
        }
        val field = compose.onNodeWithTag("outing_origin_input")
        field.performScrollTo().performTextInput("춘천")
        compose.waitUntil(8_000) { f.outings.transit.options?.size == 1 }
        compose.onNodeWithTag("outing_origin_$cityHallId").assertIsDisplayed()
        field.assertIsDisplayed()
        field.performTextReplacement("없는주소")
        compose.waitUntil(8_000) { f.outings.transit.options?.isEmpty() == true }
        compose.onNodeWithTag("outing_origin_status").assertIsDisplayed()
            .assertTextEquals("검색 결과가 없어요. 장소명이나 주소를 확인해주세요.")
    }

    @Test fun invalidSavedIdAndUnavailableStationRequireReselectionButRateLimitKeepsTheId() {
        val legacy = "$user/f/outing-stations"
        prefs.edit().putString(legacy, """{"동작역":{"district":"동작구","neighborhood":"상도동"}}""")
            .putString("$legacy/selected", "동작역").commit()
        val old = workspace().outings.transit
        runBlocking { old.lookup() }
        assertNull(old.selected)
        assertTrue(requests.none { it.path.orEmpty().startsWith("/transit/stations/") })
        for (id in listOf("odsay:12", line4)) {
            prefs.edit().putString(stationKey, id).commit()
            val o = workspace().outings
            runBlocking { o.transit.lookup() }
            assertNull(o.transit.selected)
            assertFalse(o.transit.canSearch)
            assertNull(prefs.getString(stationKey, null))
        }
        prefs.edit().putString(stationKey, line9).commit()
        restore = { throw ApiError(429, "RATE_LIMITED") }
        val o = workspace().outings
        runBlocking { o.transit.lookup() }
        assertFalse(o.transit.canSearch)
        assertNotNull(o.transit.message)
        assertEquals(line9, prefs.getString(stationKey, null))
    }

    @Test fun oldDeploymentSupportsConfirmedTransitStationsWithoutSilentlyChangingOtherModes() = runBlocking {
        originSearch = { throw ApiError(404, "NOT_FOUND") }
        val o = workspace().outings
        o.transit.edit("동작")
        o.transit.lookup()
        assertEquals(listOf(line4, line9), o.transit.options.orEmpty().map { it.id })
        o.transit.choose(o.transit.options!!.single { it.id == line9 })
        o.search(false)
        val legacy = requests.last()
        assertEquals(line9, legacy.getQueryParameter("originStationId"))
        assertEquals("60", legacy.getQueryParameter("maxTravelMinutes"))
        assertNull(legacy.getQueryParameter("originLatitude"))
        assertNull(legacy.getQueryParameter("travelMode"))
        val restored = workspace().outings.transit
        restored.lookup()
        assertEquals(line9, restored.selected?.id)

        o.transit.setMode(OutingTravelMode.CAR)
        o.transit.edit("춘천")
        val stationCalls = requests.count { it.path == "/transit/stations" }
        val placeCalls = requests.count { it.path == "/places" }
        o.transit.lookup()
        o.search(false)
        assertFalse(o.transit.canSearch)
        assertEquals(stationCalls, requests.count { it.path == "/transit/stations" })
        assertEquals(placeCalls, requests.count { it.path == "/places" })
    }

    @Test fun transientOriginFailureRemainsRetryableWithoutSwitchingToStationSearch() = runBlocking {
        originSearch = { throw IOException("offline") }
        val o = workspace().outings
        o.transit.edit("춘천")
        o.transit.lookup()
        assertTrue(o.transit.canRetry)
        assertFalse(o.transit.canSearch)
        assertTrue(requests.none { it.path == "/transit/stations" })
        originSearch = { listOf(cityHall) }
        o.transit.retry()
        o.transit.lookup()
        assertEquals(cityHallId, o.transit.options!!.single().id)
    }

    @Test fun lateOriginResponseCannotOverwriteNewerInput() = runBlocking {
        val o = workspace().outings
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        originSearch = { query ->
            if (query == "사당") {
                entered.countDown()
                check(release.await(10, TimeUnit.SECONDS))
                listOf(JSONObject(cityHall.toString()).put("id", "old-location"))
            } else listOf(cityHall)
        }
        o.transit.edit("사당")
        val older = async(Dispatchers.Default) { o.transit.lookup() }
        try {
            assertTrue(entered.await(6, TimeUnit.SECONDS))
            o.transit.edit("춘천")
            o.transit.lookup()
        } finally { release.countDown() }
        older.await()
        assertEquals("춘천", o.transit.query)
        assertEquals(listOf(cityHallId), o.transit.options!!.map { it.id })
        assertFalse(o.transit.canSearch)
    }

    @Test fun slowPlacePageCannotReplaceNewFiltersOrTheirEmptyResult() = runBlocking {
        val o = workspace().outings
        o.conditions()
        selectOrigin(o)
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val normal = places
        places = { uri ->
            if (uri.getQueryParameter("maxTravelMinutes") == "60") {
                entered.countDown()
                check(release.await(10, TimeUnit.SECONDS))
                normal(uri)
            } else """{"items":[],"nextCursor":null}"""
        }
        val older = async(Dispatchers.Default) { o.search(false) }
        try {
            assertTrue(entered.await(6, TimeUnit.SECONDS))
            o.conditions()
            o.transit.setMinutes(30)
            o.search(false)
        } finally { release.countDown() }
        older.await()
        assertTrue(o.places.items!!.isEmpty())
        assertFalse(o.places.hasNext)
        assertNull(o.placeError)
        o.conditions()
        o.transit.clear()
        val before = requests.size
        o.search(false)
        o.search(true)
        assertEquals(before, requests.size)
    }

    private fun capture(name: String, screen: String) {
        if (InstrumentationRegistry.getArguments().getString("captureTransit") != "true") return
        File(context.cacheDir, "transit-$name.png").outputStream().use {
            compose.onNodeWithTag("screen_$screen").captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it)
        }
    }

    @Test fun modeAndTimePrecedeAConfirmedAddressAndResultsShowTheSelectedMode() {
        val f = workspace()
        f.outings.conditions()
        compose.setContent { AirangTheme { HostedOutingSearch(f, false, null) {} } }
        capture("conditions", "OT-01")
        compose.onNodeWithText("검색 지역").assertDoesNotExist()
        for (mode in OutingTravelMode.entries) {
            compose.onNodeWithTag("outing_mode_${mode.wire}").performScrollTo().assertIsEnabled().performClick().assertIsSelected()
        }
        compose.onNodeWithTag("outing_mode_car").performClick()
        compose.onNodeWithTag("outing_travel_30").performScrollTo().assertIsEnabled().performClick().assertIsSelected()
        val field = compose.onNodeWithTag("outing_origin_input")
        field.performScrollTo().performTextInput("없는주소")
        compose.waitUntil(8_000) { f.outings.transit.options?.isEmpty() == true }
        compose.onNodeWithText("우리 가족 장소 찾기").assertIsNotEnabled()
        assertTrue(requests.none { it.path == "/places" })
        field.performTextReplacement("춘천")
        compose.waitUntil(8_000) { f.outings.transit.options?.size == 1 }
        compose.onNodeWithText(cityHall.getString("address")).assertExists()
        val chosen = compose.onNodeWithTag("outing_origin_$cityHallId")
        chosen.assertExists()
        capture("origins", "OT-01")
        chosen.performClick()
        compose.onNodeWithText("우리 가족 장소 찾기").assertIsEnabled().performClick()
        compose.onNodeWithText("자동차 약 17분", substring = true).assertExists()
        capture("results", "OT-02")
        val path = requests.last { it.path == "/places" }
        assertEquals("car", path.getQueryParameter("travelMode"))
        assertEquals("37.8813", path.getQueryParameter("originLatitude"))
        assertEquals("30", path.getQueryParameter("maxTravelMinutes"))
    }
}
