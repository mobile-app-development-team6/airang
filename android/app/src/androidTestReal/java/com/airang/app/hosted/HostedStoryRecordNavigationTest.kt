package com.airang.app.hosted

import android.app.Application
import android.content.Context
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.domain.Screen
import com.airang.app.ui.AirangTheme
import java.io.IOException
import java.util.concurrent.atomic.AtomicInteger
import org.json.JSONArray
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class HostedStoryRecordNavigationTest {
    @get:Rule val ui = createComposeRule()
    private val app = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as Application
    private val user = requestKey()
    private val attempts = AtomicInteger()
    private val favoriteWrites = java.util.concurrent.CopyOnWriteArrayList<String>()
    private val shared = mutableSetOf("park")
    private val personal = mutableSetOf("forest")
    private fun place(id: String) = json("id" to id, "kind" to "place",
        "title" to if (id == "park") "우리 가족 공원" else "내가 담아 둔 숲", "description" to "산책 장소")

    private fun launch() {
        val api = HostedApi(Transport { method, path, _, _ ->
            val session = json("id" to "session", "position" to 0, "elapsedSeconds" to 8, "version" to 2)
            val row = json("id" to "book", "kind" to "story", "title" to "구름 동화", "description" to "하늘 이야기")
            when {
                path == "auth/options" -> "{}"
                path == "users/me/profile" -> json("id" to user, "displayName" to "보호자", "email" to "qa@example.test").toString()
                path == "users/me/settings" -> """{"notificationsEnabled":false,"weeklyReportEnabled":false,"locale":"ko"}"""
                path == "users/me/auth-methods" -> """{"passwordEnabled":true,"googleLinked":false}"""
                path == "families" -> """[{"id":"family","name":"우리 가족","role":"owner"}]"""
                path == "families/family" -> """{"members":[]}"""
                path == "families/family/children" -> """[{"id":"child","nickname":"하늘","birthDate":"2022-01-01"}]"""
                path == "families/family/supplies" -> "[]"
                path == "families/family/dashboard" -> """{"weekly":{"byKind":{"play":0,"story":0},"activityCount":0}}"""
                path == "users/me/favorites/book" -> """{"contentId":"book","favorite":true}"""
                path == "users/me/favorites?limit=50&kind=play" -> """{"items":[]}"""
                path == "users/me/favorites?limit=50&kind=place" ->
                    json("items" to JSONArray(personal.map(::place))).toString()
                path == "users/me/favorites/forest" && method != "GET" -> {
                    favoriteWrites += "$method $path"
                    if (method == "PUT") personal.add("forest") else personal.remove("forest")
                    ""
                }
                path == "families/family/favorite-places?limit=50" ->
                    json("items" to JSONArray(shared.map(::place))).toString()
                path.startsWith("families/family/favorite-places/") -> {
                    val id = path.substringAfterLast('/')
                    if (method == "GET") json("contentId" to id, "favorite" to (id in shared)).toString()
                    else {
                        favoriteWrites += "$method $path"
                        when (method) {
                            "PUT" -> shared.add(id)
                            "DELETE" -> shared.remove(id)
                            else -> error("Unexpected favorite write $method")
                        }
                        ""
                    }
                }
                path == "places/forest" || path == "places/park" -> place(path.substringAfterLast('/')).put("details", json()).toString()
                path == "users/me/favorites?limit=50&kind=story" || path == "stories?limit=20" ->
                    json("items" to JSONArray().put(row)).toString()
                path == "stories/book" -> row.put("roles", JSONArray().put(json("roleId" to "role", "name" to "화자")))
                    .put("sentences", JSONArray().put(
                    json("sentenceId" to "one", "roleId" to "role", "position" to 0, "text" to "첫 문장이에요."))).toString()
                path.endsWith("/casting") -> """{"version":0,"assignments":[]}"""
                path.endsWith("/recordings") -> "[]"
                path.endsWith("/reading-sessions") || path == "reading-sessions/session" || path.endsWith("/progress") -> session.toString()
                path == "reading-sessions/session/completions" -> session.put("activityId", "saved-record").toString()
                path == "families/family/activities/saved-record" -> {
                    if (attempts.incrementAndGet() == 1) throw IOException("temporary outage")
                    json("id" to "saved-record", "kind" to "story", "contentId" to "book", "authorId" to user,
                        "title" to "방금 완독한 동화 기록", "childName" to "하늘", "authorName" to "보호자",
                        "durationSeconds" to 8, "reaction" to "즐거워요", "memo" to "완독 확인",
                        "happenedAt" to "2026-11-21T02:00:00Z", "version" to 1).toString()
                }
                else -> error("Unexpected request $method $path")
            }
        }, MemorySessions().apply { save(Tokens("access", "refresh", Long.MAX_VALUE)) })
        val model = ui.runOnUiThread { HostedAccountModel(app, SessionVault(app), api) { _, _ -> error("Unexpected sign-in") } }
        ui.setContent { AirangTheme { HostedAccountApp(model) } }
    }

    @After fun cleanup() {
        app.deleteSharedPreferences("server-story_${user}_family")
        app.getSharedPreferences("hosted-account-ui", Context.MODE_PRIVATE).edit().remove("family/$user").commit()
    }

    private fun awaitNode(matcher: SemanticsMatcher): SemanticsNodeInteraction {
        ui.waitUntil(15_000) { ui.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty() }
        return ui.onNode(matcher)
    }

    private fun click(label: String) {
        val node = awaitNode(hasText(label) and hasClickAction() and isEnabled())
        if (!node.isDisplayed()) node.performScrollTo()
        node.performClick()
    }

    private fun completeFrom(favorite: Boolean) {
        launch()
        val tab = if (favorite) "tab_마이" else "tab_함께하기"
        awaitNode(hasTestTag(tab) and isEnabled()).performClick()
        if (favorite) {
            click("찜 목록")
            click("동화")
            click("동화 소개 보기")
        } else {
            click("책장 열기")
            click("가족 목소리로 읽어줘")
        }
        click("동화 읽기")
        click("즐거워요")
        click("완독 기록 저장")
        click("완독 기록 보기")
        awaitNode(hasText("서버에 연결하지 못했어요. 잠시 뒤 다시 시도해주세요.")).assertExists()
        assertEquals(1, attempts.get())
        click("완독 기록 보기")
        awaitNode(hasText("방금 완독한 동화 기록")).assertExists()
        assertEquals(2, attempts.get())
        ui.onNodeWithTag("back").performClick()
        awaitNode(hasText("완독 기록 보기")).assertExists()
        click("가족 화면으로")
        val origin = if (favorite) Screen.FAVORITES else Screen.TOGETHER
        awaitNode(hasTestTag("screen_${origin.specId}")).assertExists()
    }

    @Test fun oldPersonalPlacesAreSharedOnlyAfterTappingTheFamilyHeart() {
        launch()
        awaitNode(hasTestTag("tab_마이") and isEnabled()).performClick()
        click("찜 목록")
        click("장소")
        awaitNode(hasText("우리 가족 공원")).assertExists()
        ui.onNodeWithText("내가 담아 둔 숲").assertDoesNotExist()
        click("이전에 나만 찜한 장소 보기")
        click("내가 담아 둔 숲")
        awaitNode(hasText("가족과 함께 찜하기")).assertIsOff()
        assertEquals(emptyList<String>(), favoriteWrites.toList())
        click("가족과 함께 찜하기")
        awaitNode(hasText("가족이 찜했어요")).assertIsOn()
        ui.onNodeWithTag("outing_back").performClick()
        awaitNode(hasText("✓ 장소")).assertIsSelected()
        awaitNode(hasText("내가 담아 둔 숲")).assertExists()
        assertEquals(listOf("PUT families/family/favorite-places/forest"), favoriteWrites.toList())
    }

    @Test fun oldPersonalPlaceCanBeRemovedAndBroughtBack() {
        launch()
        awaitNode(hasTestTag("tab_마이") and isEnabled()).performClick()
        click("찜 목록")
        click("장소")
        click("이전에 나만 찜한 장소 보기")
        awaitNode(hasText("내가 담아 둔 숲")).assertExists()
        // The first "찜 해제" belongs to the family list above; the second to the place only I had saved.
        ui.onAllNodes(hasText("찜 해제") and hasClickAction()).assertCountEquals(2)[1].performScrollTo().performClick()
        click("되돌리기")
        awaitNode(hasText("내가 담아 둔 숲")).assertExists()
        assertEquals(listOf("DELETE users/me/favorites/forest", "PUT users/me/favorites/forest"), favoriteWrites.toList())
        ui.onAllNodes(hasText("찜 해제") and hasClickAction())[1].performScrollTo().performClick()
        awaitNode(hasText("되돌리기")).assertExists()
        ui.onNodeWithText("내가 담아 둔 숲").assertDoesNotExist()
        awaitNode(hasText("우리 가족 공원")).assertExists()
        assertEquals(emptySet<String>(), personal)
        assertEquals(setOf("park"), shared)
    }

    @Test fun outingFavoritesReturnToTheSameListAfterRemovingAPlace() {
        launch()
        awaitNode(hasTestTag("tab_함께하기") and isEnabled()).performClick()
        click("장소와 후기 둘러보기")
        click("가족이 찜한 장소")
        click("우리 가족 공원")
        click("가족이 찜했어요")
        awaitNode(hasText("가족과 함께 찜하기")).assertIsOff()
        ui.onNodeWithTag("outing_back").performClick()
        awaitNode(hasText("아직 가족이 찜한 장소가 없어요")).assertExists()
        click("나들이 장소 찾기")
        awaitNode(hasTestTag("screen_OT-01")).assertExists()
    }

    @Test fun fromTogetherOpensSavedDetailAfterRetry() = completeFrom(favorite = false)
    @Test fun fromFavoriteOpensSavedDetailAfterRetry() = completeFrom(favorite = true)
}
