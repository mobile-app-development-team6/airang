package com.airang.app.hosted

import android.graphics.Bitmap
import android.widget.DatePicker
import androidx.test.espresso.Espresso.onView
import androidx.test.espresso.action.ViewActions
import androidx.test.espresso.matcher.ViewMatchers.isAssignableFrom
import androidx.test.espresso.matcher.ViewMatchers.withId
import androidx.compose.runtime.*
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.ui.AirangTheme
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import java.io.File
import java.io.IOException
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.TimeZone

class HostedOutingDetailsTest {
    @get:Rule val compose = createComposeRule()
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val family = FamilyDetails(Family("family", "테스트 가족", true), emptyList(),
        listOf(Child("child", "구름", "2022-01-01")), emptyList(), null)
    private val paths = java.util.concurrent.CopyOnWriteArrayList<String>()
    private val favoritePaths = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
    private val favoriteWrites = mutableListOf<String>()
    private var failFamilyFavorite = false
    private val posts = mutableListOf<JSONObject>()
    private var error by mutableStateOf<String?>(null)
    private var failPreview = false
    private var selectedImages = 1
    private var published = false
    private var policy = true
    private var failVisit = false
    private var markedHelpful = false
    private var failHelpfulRead = false
    private var helpfulWrites = 0
    private var helpfulReadError: ApiError? = null
    private var feedReadError: ApiError? = null
    private val publicText = json("title" to "모래 놀이터", "body" to "그늘이 많아요", "authorAlias" to "나들이 이웃",
        "neighborhood" to "상도동", "ageBand" to "3-5")
    private val review = JSONObject(publicText.toString()).put("id", "r").put("helpfulCount", 2).put("images", JSONArray())
    private val run: (suspend () -> Unit) -> Unit = { action ->
        error = null
        try { runBlocking { action() } } catch (e: IOException) { error = e.message }
    }
    private val api = HostedApi(Transport { method, path, body, _ ->
        paths += path
        when {
            path == "places/p" -> """{"id":"p","title":"모래 놀이터","description":"동네 놀이터","details":{}}"""
            path.startsWith("places?") -> """{"items":[],"nextCursor":null}"""
            path == "families/family/favorite-places/p" || path == "users/me/favorites/p" -> when (method) {
                "GET" -> {
                    if (path == "families/family/favorite-places/p" && failFamilyFavorite) throw IOException("가족 찜 조회 지연")
                    json("contentId" to "p", "favorite" to (path in favoritePaths)).toString()
                }
                "PUT" -> { favoriteWrites += "$method $path"; favoritePaths.add(path); "" }
                "DELETE" -> { favoriteWrites += "$method $path"; favoritePaths.remove(path); "" }
                else -> error("Unexpected favorite request $method")
            }
            path.endsWith("/review-policy") -> json("enabled" to policy).toString()
            path == "public/reviews/r" -> review.toString()
            path.startsWith("public/reviews?") -> {
                feedReadError?.let { throw it }
                val items = JSONArray()
                if ("ageBand=6-8" !in path) items.put(review)
                json("items" to items).toString()
            }
            path == "reviews/r/helpful" && method == "GET" -> {
                helpfulReadError?.let { throw it }
                if (failHelpfulRead) { failHelpfulRead = false; throw IOException("반응 조회 지연") }
                json("reviewId" to "r", "helpful" to markedHelpful, "helpfulCount" to if (markedHelpful) 3 else 2).toString()
            }
            path == "reviews/r/helpful" && method in setOf("PUT", "DELETE") -> {
                markedHelpful = method == "PUT"
                helpfulWrites++
                ""
            }
            path.endsWith("/outings") -> {
                posts += JSONObject(checkNotNull(body).toString())
                if (failVisit) { failVisit = false; throw IOException("기록 응답 유실") }
                json("id" to "visit", "title" to "모래 놀이터", "photoMediaIds" to JSONArray()).toString()
            }
            path.endsWith("/activities/visit/review") -> """{"review":null}"""
            path.endsWith("/review-drafts") -> {
                selectedImages = checkNotNull(body).getJSONArray("photoMediaIds").length()
                posts += JSONObject(checkNotNull(body).toString())
                """{"id":"r"}"""
            }
            path == "reviews/r/preview" -> {
                if (failPreview) { failPreview = false; throw IOException("미리보기 일시 오류") }
                preview()
            }
            path == "reviews/r/publish" -> { posts += JSONObject(checkNotNull(body).toString()); published = true; preview() }
            else -> error("예상하지 않은 요청 $method $path")
        }
    }, MemorySessions().apply { save(Tokens("a", "r", Long.MAX_VALUE)) })
    private fun preview() = json("id" to "r", "state" to if (published) "published" else "draft", "version" to 1,
        "enabled" to policy, "selectedImageCount" to selectedImages, "publicPreview" to publicText).toString()
    private val f = FamilyWorkspace(context, family, requestKey(), api, MyServices(api, run), run) {}
    private lateinit var focus: androidx.compose.ui.focus.FocusManager
    private var keyboard: androidx.compose.ui.platform.SoftwareKeyboardController? = null
    private fun host() = compose.setContent {
        focus = androidx.compose.ui.platform.LocalFocusManager.current
        keyboard = androidx.compose.ui.platform.LocalSoftwareKeyboardController.current
        AirangTheme {
            if (f.screen in outingDetailRoutes) HostedOutingDetails(f, false, error, { f.screen = "records" }) {}
            else if (f.screen == "places") HostedOutingSearch(f, false, error) {}
        }
    }
    private fun click(text: String) {
        val matcher = hasText(text) and hasClickAction() and isEnabled()
        val node = compose.onNode(matcher)
        if (compose.onAllNodes(matcher and hasAnyAncestor(hasScrollAction())).fetchSemanticsNodes().isNotEmpty()) node.performScrollTo()
        node.performClick()
    }
    private fun field(tag: String, value: String) = compose.onNodeWithTag(tag).performScrollTo().performTextReplacement(value)
    private fun shot(id: String, name: String = id) {
        val screen = compose.onNodeWithTag("screen_$id")
        screen.assertExists()
        if (InstrumentationRegistry.getArguments().getString("captureOutings") == "true") {
            compose.runOnIdle { focus.clearFocus(); keyboard?.hide() }
            compose.waitForIdle()
            val scroller = compose.onAllNodes(hasScrollAction()).onFirst()
            val offset = scroller.fetchSemanticsNode().config
                .get(androidx.compose.ui.semantics.SemanticsProperties.VerticalScrollAxisRange).value()
            if (offset > 0f) scroller.performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.ScrollBy) { it(0f, -offset) }
            compose.mainClock.advanceTimeBy(500)
            File(context.filesDir, "$name.png").outputStream().use { screen.captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    @Test fun placeHeartRetriesAndChangesOnlyTheFamilyFavorite() {
        val personal = "users/me/favorites/p"
        val shared = "families/family/favorite-places/p"
        favoritePaths.addAll(listOf(personal, shared))
        failFamilyFavorite = true
        f.outings.detail("p")
        host()
        compose.onNodeWithText("찜 상태 다시 확인").assertIsEnabled()
        compose.onAllNodes(isToggleable()).assertCountEquals(0)
        failFamilyFavorite = false
        click("찜 상태 다시 확인")
        compose.onAllNodes(isToggleable()).assertCountEquals(1)
        compose.onNodeWithText("가족이 찜했어요").assertIsOn()
        click("가족이 찜했어요")
        compose.onNodeWithText("가족과 함께 찜하기").assertIsOff()
        click("가족과 함께 찜하기")
        compose.onNodeWithText("가족이 찜했어요").assertIsOn()
        assertFalse(personal in paths)
        assertEquals(setOf(personal, shared), favoritePaths)
        assertEquals(listOf("DELETE $shared", "PUT $shared"), favoriteWrites)
    }

    @Test fun withSharingSwitchedOffASavedVisitGoesStraightOnToTheFamilyRecords() {
        policy = false
        f.outings.detail("p")
        host()
        click("다녀왔어요 · 기록 남기기")
        field("방문 시간(분)", "12")
        click("즐거워요")
        click("가족 기록에 저장")
        compose.waitUntil(5_000) { f.screen == "records" }
        compose.onNodeWithText("공유할 내용 고르기").assertDoesNotExist()
        assertEquals(1, posts.size)
        assertEquals(false, f.outings.policy)
    }

    @Test fun withSharingOnKeepingTheVisitInTheFamilyIsTheMainButton() {
        f.outings.policy = true
        f.screen = "outingSaved"
        f.record = json("id" to "visit", "title" to "공원", "photoMediaIds" to JSONArray())
        host()
        compose.onNodeWithText("공유할 내용 고르기").assertExists()
        compose.onNodeWithTag("outing_primary").assert(hasText("우리 가족만 간직할게요")).assertIsEnabled().performClick()
        compose.waitUntil(5_000) { f.screen == "records" }
        assertTrue(posts.isEmpty())
    }

    @Test fun sharingAsksBeforeDiscardingOnlyAfterInput() {
        f.screen = "outingSaved"
        f.record = json("id" to "visit", "title" to "공원", "photoMediaIds" to JSONArray())
        host()
        click("공유할 내용 고르기")
        compose.onNodeWithTag("outing_back").performClick()
        assertEquals("outingSaved", f.screen)
        click("공유할 내용 고르기")
        field("outing_public_body", "그늘이 많아요")
        compose.onNodeWithTag("outing_back").performClick()
        click("계속 작성하기")
        compose.onNodeWithTag("outing_public_body").assertTextEquals("그늘이 많아요")
        compose.onNodeWithTag("outing_back").performClick()
        click("저장하지 않고 나가기")
        assertEquals("outingSaved", f.screen)
        assertTrue(posts.isEmpty())
    }

    @Test fun visitRetryAndSharePreviewKeepPrivateInputsSeparate() {
        f.outings.detail("p")
        host()
        shot("OT-03")
        click("다녀왔어요 · 기록 남기기")
        compose.onNodeWithTag("outing_primary").assertIsNotEnabled()
        // The grey button is not a dead end: the form marks what is required and names what is still missing.
        compose.onNodeWithText("방문 시간(분) · 필수").assertExists()
        compose.onNodeWithText("우리 가족에게 어땠나요? · 필수").assertExists()
        compose.onNodeWithTag("missing_hint").assertTextEquals("가족의 반응, 방문 시간을 남기면 저장할 수 있어요.")
        field("방문 시간(분)", "12")
        compose.onNodeWithTag("missing_hint").assertTextEquals("가족의 반응을 남기면 저장할 수 있어요.")
        click("즐거워요")
        compose.onNodeWithTag("missing_hint").assertDoesNotExist()
        compose.onNodeWithTag("outing_primary").assertIsEnabled()
        field("outing_memo", "가족 전용 메모")
        shot("OT-04")
        failVisit = true
        click("가족 기록에 저장")
        compose.onNodeWithText("기록 응답 유실").assertExists()
        compose.onNodeWithTag("outing_memo").assertTextEquals("가족 전용 메모")
        click("가족 기록에 저장")
        assertEquals(posts[0].toString(), posts[1].toString())
        assertEquals(720, posts[1].getInt("durationSeconds"))
        assertTrue(posts[1].has("happenedAt"))
        shot("SH-01")
        click("공유할 내용 고르기")
        compose.onNodeWithTag("outing_public_body").assertTextEquals("")
        compose.onNodeWithText("가족 전용 메모").assertDoesNotExist()
        field("후기 제목", "모래 놀이터")
        field("공개할 동네", "상도동")
        field("outing_public_body", "그늘이 많아요")
        failPreview = true
        click("공개 미리보기")
        click("미리보기 다시 조회")
        assertEquals(1, paths.count { it.endsWith("/review-drafts") })
        val draft = posts.last()
        assertFalse(draft.toString().contains("가족 전용 메모"))
        assertEquals(0, draft.getJSONArray("photoMediaIds").length())
        shot("SH-02")
        compose.onNodeWithText("선택한 사진 속 모든 인물의 공개 동의를 확인했습니다.").assertDoesNotExist()
        assertFalse(published)
    }

    @Test fun visitUsesSeoulDayForPickerLimitAndSavedDateOutsideKorea() {
        val now = Instant.now()
        val today = now.atZone(korea).toLocalDate()
        val deviceZone = listOf(ZoneId.of("Etc/GMT+12"), ZoneId.of("Pacific/Kiritimati"))
            .first { now.atZone(it).toLocalDate() != today }
        val previousZone = TimeZone.getDefault()
        try {
            TimeZone.setDefault(TimeZone.getTimeZone(deviceZone))
            f.outings.detail("p")
            host()
            click("다녀왔어요 · 기록 남기기")
            compose.onNode(hasAnyAncestor(hasTestTag("outing_date")) and hasClickAction()).performScrollTo().performClick()
            onView(isAssignableFrom(DatePicker::class.java)).check { view, error ->
                if (error != null) throw error
                val picker = view as DatePicker
                assertEquals(today, LocalDate.of(picker.year, picker.month + 1, picker.dayOfMonth))
                assertEquals(today, Instant.ofEpochMilli(picker.maxDate).atZone(deviceZone).toLocalDate())
            }
            onView(withId(android.R.id.button1)).perform(ViewActions.click())
            field("방문 시간(분)", "12")
            click("즐거워요")
            click("가족 기록에 저장")
            assertEquals(today.atStartOfDay(korea).toInstant().toString(), posts.single().getString("happenedAt"))
        } finally {
            TimeZone.setDefault(previousZone)
        }
    }

    @Test fun selectedImageRequiresBothExplicitConsents() {
        f.outings.own("r")
        host()
        compose.onNodeWithTag("outing_primary").assertIsNotEnabled()
        click("이 문안을 공개하는 데 동의합니다.")
        compose.onNodeWithTag("outing_primary").assertIsNotEnabled()
        click("선택한 사진 속 모든 인물의 공개 동의를 확인했습니다.")
        click("후기 공개 게시")
        assertTrue(published)
        assertTrue(posts.last().getBoolean("imageConsent"))
    }

    @Test fun preparingFeedCanBeRefreshedAndEmptyFiltersCanBeCleared() {
        policy = false
        f.outings.community()
        host()
        compose.onNodeWithText("공개 후기를 준비 중이에요").assertExists()
        compose.onNodeWithText("우리 가족 나들이 기록 보기").assertIsEnabled()
        compose.onNodeWithText("내 후기 관리").assertIsEnabled()
        compose.onNodeWithText("동네 선택 · 전체").assertDoesNotExist()
        shot("CM-01", "CM-01-preparing")

        policy = true
        compose.onNodeWithTag("pull_to_refresh").performTouchInput { swipeDown() }
        compose.waitUntil(5_000) { compose.onAllNodesWithText("나들이 후기 읽기").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("공개 후기를 준비 중이에요").assertDoesNotExist()
        click("6–8세")
        compose.onNodeWithText("조건에 맞는 후기가 없어요").assertExists()
        click("전체 후기 보기")
        compose.onNodeWithText("나들이 후기 읽기").assertIsEnabled()
    }

    @Test fun publicFeedFiltersReviewDetailAndReturnsFromNeighborhood() {
        f.outings.community()
        host()
        shot("CM-01")
        click("3–5세")
        assertTrue(paths.last().contains("ageBand=3-5"))
        click("동네 선택 · 전체")
        compose.onNodeWithTag("동네 직접 선택").performTextReplacement("상도동")
        click("동네 적용")
        assertTrue(paths.last().contains("neighborhood="))
        click("나들이 후기 읽기")
        shot("CM-02")
        compose.waitUntil { f.outings.reaction == HelpfulReaction(false, 2) }
        click("도움 됐어요  2")
        compose.onNodeWithText("✓ 도움 됐어요  3").assertExists()
        compose.onNodeWithTag("outing_helpful").performScrollTo().performClick()
        compose.onNodeWithText("도움 됐어요  2").assertExists()
        click("이 동네 장소 보기")
        assertTrue(paths.last().startsWith("places?limit=6&neighborhood="))
        compose.onNodeWithTag("outing_back").performClick()
        compose.onNodeWithTag("screen_CM-02").assertExists()
        compose.onNodeWithTag("outing_back").performClick()
        compose.onNodeWithTag("screen_CM-01").assertExists()
        assertEquals("3-5", f.outings.feedAge)
    }

    @Test fun confirmedHelpfulWriteCanRetryTheReadWithoutVotingAgain() {
        markedHelpful = true
        f.outings.openReview("r")
        host()
        compose.waitUntil { f.outings.reaction == HelpfulReaction(true, 3) }
        failHelpfulRead = true
        click("✓ 도움 됐어요  3")
        assertFalse(markedHelpful)
        assertEquals(1, helpfulWrites)
        compose.onNodeWithText("그늘이 많아요").assertExists()
        click("내 도움 반응 다시 확인")
        compose.waitUntil { f.outings.reaction == HelpfulReaction(false, 2) }
        assertEquals(1, helpfulWrites)
        assertEquals(1, paths.count { it == "public/reviews/r" })
    }

    @Test fun unavailableSharingAndTransientErrorsHaveDistinctOutcomes() {
        f.outings.community()
        assertEquals("r", f.outings.feed.items!!.single().getString("id"))
        feedReadError = ApiError(503, "SERVICE_UNAVAILABLE")
        assertThrows(ApiError::class.java) { f.outings.community() }
        assertEquals(true, f.outings.policy)
        assertNull(f.outings.feed.items)
        feedReadError = null
        f.outings.community()
        assertNotNull(f.outings.feed.items)
        feedReadError = ApiError(503, "PUBLIC_SHARING_DISABLED")
        f.outings.filterFeed("상도동", "")
        assertEquals(false, f.outings.policy)
        assertNull(f.outings.feed.items)
        assertNull(f.outings.feed.cursor)
        f.outings.openReview("r")
        assertEquals("community", f.screen)
        assertFalse("reviews/r/helpful" in paths)
    }

    @Test fun eachReaderRestoresTheirOwnVoteAlongsideTheSharedTotal() = runBlocking {
        val voters = mutableSetOf<String>()
        val transport = Transport { method, path, _, bearer ->
            val user = requireNotNull(bearer)
            when ("$method $path") {
                "GET public/reviews/r" -> review.toString()
                "GET reviews/r/helpful" -> json("reviewId" to "r", "helpful" to (user in voters), "helpfulCount" to voters.size).toString()
                "PUT reviews/r/helpful" -> {
                    if (user == "author") throw ApiError(403, "OWN_REVIEW_HELPFUL")
                    voters.add(user)
                    ""
                }
                "DELETE reviews/r/helpful" -> { voters.remove(user); "" }
                else -> error("Unexpected request $method $path")
            }
        }
        suspend fun reader(user: String): OutingWorkspace {
            val api = HostedApi(transport, MemorySessions().apply { save(Tokens(user, "refresh", Long.MAX_VALUE)) })
            val o = FamilyWorkspace(context, family, user, api, MyServices(api, run), run) {}.outings
            o.openReview("r")
            o.refreshPublicReview("r")
            return o
        }

        val first = reader("first")
        first.helpful(true)
        val signedInAgain = reader("first")
        assertEquals(HelpfulReaction(true, 1), signedInAgain.reaction)
        val second = reader("second")
        assertEquals(HelpfulReaction(false, 1), second.reaction)
        val author = reader("author")
        author.helpful(true)
        assertTrue(author.ownReview)
        assertEquals(HelpfulReaction(false, 1), author.reaction)
        signedInAgain.helpful(false)
        first.refreshPublicReview("r")
        assertEquals(HelpfulReaction(false, 0), first.reaction)
    }

    @Test fun removedReviewDuringReactionLookupClearsVisibleContent() = runBlocking {
        f.outings.openReview("r")
        f.outings.refreshPublicReview("r")
        assertNotNull(f.outings.publicReview)
        helpfulReadError = ApiError(404, "REVIEW_NOT_FOUND")
        f.outings.refreshPublicReview("r", reactionOnly = true)
        assertNull(f.outings.publicReview)
        assertNull(f.outings.reaction)
        assertTrue(f.outings.reviewUnavailable)
    }

    @Test fun reviewsThatAreSwitchedOffOrFailedToLoadCanBeReadAgainWithAButton() {
        policy = false
        f.outings.community()
        host()
        compose.onNodeWithText("공개 후기를 준비 중이에요").assertExists()
        policy = true
        click("후기 다시 확인")
        compose.waitUntil(5_000) { compose.onAllNodesWithText("나들이 후기 읽기").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("후기 다시 확인").assertDoesNotExist()
        feedReadError = ApiError(503, "UNAVAILABLE")
        compose.runOnIdle { runCatching { f.outings.community() } }
        feedReadError = null
        click("후기 다시 확인")
        compose.waitUntil(5_000) { compose.onAllNodesWithText("나들이 후기 읽기").fetchSemanticsNodes().isNotEmpty() }
    }

    @Test fun readingThePreviewAgainKeepsTheConsentsThatWereTicked() {
        f.outings.own("r")
        host()
        compose.onNodeWithTag("outing_primary").assert(hasText("후기 공개 게시")).assertIsNotEnabled()
        click("이 문안을 공개하는 데 동의합니다.")
        click("선택한 사진 속 모든 인물의 공개 동의를 확인했습니다.")
        compose.onNodeWithTag("outing_primary").assertIsEnabled()
        compose.onNodeWithTag("pull_to_refresh").performTouchInput { swipeDown() }
        compose.waitUntil(5_000) { paths.count { it == "reviews/r/preview" } == 2 }
        compose.onNodeWithText("이 문안을 공개하는 데 동의합니다.").assertIsOn()
        compose.onNodeWithTag("outing_primary").assertIsEnabled()
        assertFalse(published)
    }

    @Test fun disabledPolicyOffersPrivatePreviewOnly() {
        policy = false
        f.outings.own("r")
        host()
        compose.onNodeWithText("후기 공개 게시").assertDoesNotExist()
        compose.onNodeWithText("미리보기 닫기").assertIsEnabled()
        assertThrows(IllegalArgumentException::class.java) { f.outings.publish(true, true) }
        assertFalse(paths.any { it.endsWith("/publish") })
    }
}
