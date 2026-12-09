package com.airang.app.hosted

import android.app.Application
import android.content.Context
import androidx.compose.ui.test.*
import androidx.compose.ui.graphics.asAndroidBitmap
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

    private fun launch(multi: Boolean = false) {
        val api = HostedApi(Transport { method, path, _, _ ->
            val session = json("id" to "session", "position" to 0, "elapsedSeconds" to 8, "version" to 2)
            val row = json("id" to "book", "kind" to "story", "title" to "구름 동화", "description" to "하늘 이야기")
            when {
                multi && path.startsWith("stories?") -> {
                    val second = path.endsWith("cursor=next")
                    val titles = if (second) listOf("도토리의 여행") else listOf("구름 동화", "숲속 음악회", "작은 별 이야기", "달빛 정원")
                    json("items" to JSONArray(titles.mapIndexed { i, title ->
                        json("id" to if (i == 0) "book" else "book$i", "title" to title, "description" to "함께 읽는 가족 동화")
                    }), "nextCursor" to if (second) org.json.JSONObject.NULL else "next").toString()
                }
                multi && path.startsWith("families/family/activities?") -> {
                    val second = path.endsWith("cursor=next")
                    val rows = (if (second) 6..6 else 1..5).map { i ->
                        json("id" to "r$i", "kind" to "play", "childName" to "하늘 · 바다", "authorId" to user,
                            "authorName" to "보호자", "title" to "산책 기억 $i", "durationSeconds" to 600,
                            "reaction" to "즐거워요", "memo" to "", "happenedAt" to "2026-11-21T02:00:00Z")
                    }
                    json("items" to JSONArray(rows), "nextCursor" to if (second) org.json.JSONObject.NULL else "next").toString()
                }
                path == "families/family/weekly-report" -> """{"byKind":{"play":6,"story":0},"activityCount":6}"""
                path == "auth/options" -> "{}"
                path == "users/me/profile" -> json("id" to user, "displayName" to "보호자", "email" to "qa@example.test").toString()
                path == "users/me/settings" -> """{"notificationsEnabled":false,"weeklyReportEnabled":false,"locale":"ko"}"""
                path == "users/me/auth-methods" -> """{"passwordEnabled":true,"googleLinked":false}"""
                path == "families" -> """[{"id":"family","name":"우리 가족","role":"owner"}]"""
                path == "families/family" -> """{"members":[]}"""
                path == "families/family/children" && multi -> """[{"id":"child","nickname":"하늘","birthDate":"2022-01-01"},{"id":"sibling","nickname":"바다","birthDate":"2023-02-14"}]"""
                path == "families/family/children" -> """[{"id":"child","nickname":"하늘","birthDate":"2022-01-01"}]"""
                path == "families/family/supplies" && multi -> json("items" to JSONArray(listOf("색종이","크레용","종이컵","테이프","공").mapIndexed { i, name ->
                    json("id" to "supply$i", "name" to name, "available" to true)
                })).getJSONArray("items").toString()
                path == "families/family/supplies" -> "[]"
                path == "families/family/dashboard" -> """{"today":{"activityCount":0,"durationSeconds":0},"recentActivities":[],"weekly":{"byKind":{"play":0,"story":0},"activityCount":0}}"""
                path == "users/me/favorites/book" -> """{"contentId":"book","favorite":true}"""
                multi && path == "users/me/favorites?limit=50&kind=play" ->
                    """{"items":[{"id":"blocks","kind":"play","title":"블록 쌓기","description":"블록으로 탑을 쌓아요"}]}"""
                path == "plays/blocks" ->
                    """{"id":"blocks","title":"블록 쌓기","description":"블록으로 탑을 쌓아요","durationMinutes":5,"details":{"steps":["탑을 쌓아요"]}}"""
                path == "users/me/favorites/blocks" -> """{"contentId":"blocks","favorite":true}"""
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
                path == "users/me/favorites?limit=50&kind=story" || path == "stories?limit=4" ->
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

    private fun preview(name: String, node: SemanticsNodeInteraction = ui.onRoot()) {
        if (InstrumentationRegistry.getArguments().getString("captureFamilyUx") != "true") return
        val image = node.captureToImage().asAndroidBitmap()
        java.io.File(app.filesDir, "$name.png").outputStream().use {
            image.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
        }
    }

    @Test fun familyPagesReplaceItemsAndKeepBothBookActionsReachable() {
        launch(multi = true)
        awaitNode(hasTestTag("tab_기록") and isEnabled()).performClick()
        click("다음 페이지")
        awaitNode(hasText("산책 기억 6")).assertExists()
        ui.onNodeWithText("산책 기억 5").assertDoesNotExist()
        ui.onNodeWithText("2페이지").performScrollTo()
        preview("records")
        click("이전 페이지")
        awaitNode(hasText("산책 기억 5")).assertExists()
        awaitNode(hasTestTag("tab_함께하기") and isEnabled()).performClick()
        click("책장 열기")
        awaitNode(hasText("달빛 정원")).assertExists()
        ui.onNodeWithText("다음 페이지").performScrollTo()
        preview("shelf")
        click("다음 페이지")
        awaitNode(hasText("도토리의 여행")).assertExists()
        ui.onNodeWithText("구름 동화").assertDoesNotExist()
        click("이전 페이지")
        click("가족 목소리로 읽어줘")
        awaitNode(hasText("가족 캐스팅 시작")).assertIsDisplayed()
        ui.onNodeWithText("동화 직접 읽어주기").assertIsDisplayed()
        preview("book")
    }

    @Test fun bothChildrenCanParticipateInPlay() {
        launch(multi = true)
        awaitNode(hasTestTag("tab_함께하기") and isEnabled()).performClick()
        click("지금 맞는 놀이 찾기")
        click("바다")
        ui.onNodeWithText("하늘").assertIsOn()
        ui.onNodeWithText("바다").assertIsOn()
        preview("children")
        ui.onNodeWithText("자세히 보기").performScrollTo()
        click("자세히 보기")
        awaitNode(hasText("종이컵")).assertExists()
        preview("supplies", ui.onNode(isDialog()))
    }

    @Test fun favoritePlayStartsWithBothChildrenFromDetails() {
        launch(multi = true)
        awaitNode(hasTestTag("tab_마이") and isEnabled()).performClick()
        click("찜 목록")
        click("놀이 살펴보기")
        click("바다")
        ui.onNodeWithText("하늘").assertIsOn()
        ui.onNodeWithText("바다").assertIsOn()
        val store = HostedPlayDraftStore(app, user, "family")
        try {
            click("함께 놀이 시작")
            awaitNode(hasText("놀이 마치고 기록") and hasClickAction())
            val draft = checkNotNull(store.read())
            assertEquals("blocks", draft.content)
            assertEquals("child", draft.child)
            assertEquals(listOf("sibling"), draft.additionalChildren)
        } finally { store.clear() }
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
        click("동화 직접 읽어주기")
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
