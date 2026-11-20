package com.airang.app.hosted

import android.content.Context
import android.net.Uri
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.ui.AirangTheme
import java.io.IOException
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.json.JSONArray
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class HostedPlaceAreasTest {
    @get:Rule val compose = createComposeRule()
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val user = requestKey()
    private val family = FamilyDetails(Family("f", "가족", true), emptyList(), listOf(Child("kid", "아이", "2022-01-01")), emptyList(), null)
    private val paths = mutableListOf<String>()
    private var failNext = false
    private val cursor = "11111111-1111-4111-8111-111111111111"
    private val api = HostedApi(Transport { method, path, _, _ ->
        check(method == "GET")
        paths += path
        when {
            path == "places/areas" -> """{"items":[{"district":"동작구","unassignedNeighborhoodCount":0,"neighborhoods":[{"name":"상도동"}]}]}"""
            path == "places/b" -> """{"id":"b","title":"두 번째 장소","description":"","details":{}}"""
            path.contains("&cursor=") && failNext -> throw IOException("offline")
            path.contains("&cursor=") -> page("b", "두 번째 장소", null)
            path.startsWith("places?") || path.startsWith("families/f/place-recommendations?") -> page("a", "첫 번째 장소", cursor)
            else -> error("Unexpected request: $path")
        }
    }, MemorySessions().apply { save(Tokens("a", "r", Long.MAX_VALUE)) })

    private fun page(id: String, title: String, next: String?) = json("items" to JSONArray().put(
        json("id" to id, "title" to title, "neighborhood" to "상도동")), "nextCursor" to (next ?: JSONObject.NULL)).toString()
    private fun workspace(actor: String = user): FamilyWorkspace {
        val request: (suspend () -> Unit) -> Unit = { runBlocking { it() } }
        return FamilyWorkspace(context, family, actor, api, MyServices(api, request), request) {}
    }
    @After fun cleanup() {
        val prefs = context.getSharedPreferences("hosted-account-ui", Context.MODE_PRIVATE)
        val edit = prefs.edit()
        prefs.all.keys.filter { it.startsWith("$user/") }.forEach(edit::remove)
        edit.commit()
    }

    @Test fun failedNextPageKeepsCurrentAndCachedPagesRetainTheirFilters() {
        val f = workspace()
        val o = f.outings
        o.conditions()
        o.area("동작구")
        o.neighborhood("상도동")
        o.addStation("  장승배기  ")
        o.search(true)
        val firstPath = "families/f/place-recommendations?childId=kid&limit=3&neighborhood=${Uri.encode("상도동")}&district=${Uri.encode("동작구")}"
        assertEquals(firstPath, paths.last())
        o.child = "changed-after-search"
        failNext = true
        assertThrows(IOException::class.java) { o.nextPage() }
        assertEquals(0, o.places.index)
        assertEquals("a", o.places.items!!.single().getString("id"))
        assertTrue(o.places.hasNext)
        failNext = false
        o.nextPage()
        assertEquals("$firstPath&cursor=$cursor", paths.last())
        o.detail("b")
        f.back()
        assertEquals(1, o.places.index)
        assertFalse(o.places.hasNext)
        o.places.previous()
        val count = paths.size
        o.nextPage()
        assertEquals(count, paths.size)
        assertEquals("b", o.places.items!!.single().getString("id"))
        val restored = workspace().outings
        assertEquals("장승배기역", restored.station)
        assertEquals("상도동", restored.neighborhood)
        assertTrue(workspace("other-$user").outings.stations.isEmpty())
        o.resetArea()
        assertEquals("places?limit=10", paths.last())
        assertEquals(0, o.places.index)
        o.selectStation("장승배기역")
        assertEquals("동작구", o.district)
        assertEquals("상도동", o.neighborhood)
        assertFalse(paths.last().contains("cursor="))
    }

    @Test fun plusAddsStationAndNextReplacesVisibleResults() {
        val f = workspace()
        f.outings.conditions()
        compose.setContent { AirangTheme { HostedOutingSearch(f, false, null) {} } }
        compose.onNodeWithText("＋ 기준역 추가").performScrollTo().performClick()
        compose.onNodeWithText("추가").assertIsNotEnabled()
        compose.onNodeWithTag("역 이름").performTextInput("사당")
        compose.onNodeWithText("추가").performClick()
        compose.onNodeWithText("사당역").assertExists()
        compose.onNodeWithText("우리 가족 장소 찾기").performClick()
        compose.onNodeWithText("첫 번째 장소").assertExists()
        compose.onNodeWithText("이전 페이지").assertIsNotEnabled()
        compose.onNodeWithText("다음 페이지").performScrollTo().performClick()
        compose.onNodeWithText("2페이지").assertExists()
        compose.onNodeWithText("두 번째 장소").assertExists()
        compose.onNodeWithText("첫 번째 장소").assertDoesNotExist()
        compose.onNodeWithText("다음 페이지").assertIsNotEnabled()
        compose.onNodeWithText("이전 페이지").performScrollTo().performClick()
        compose.onNodeWithText("첫 번째 장소").assertExists()
    }
}
