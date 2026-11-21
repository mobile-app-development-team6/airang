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
    private val paths = mutableListOf<String>()
    private val posts = mutableListOf<JSONObject>()
    private var error by mutableStateOf<String?>(null)
    private var failPreview = false
    private var selectedImages = 1
    private var published = false
    private var policy = true
    private var failVisit = false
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
            path.contains("favorite-places") -> """{"items":[],"nextCursor":null}"""
            path.endsWith("/review-policy") -> json("enabled" to policy).toString()
            path == "public/reviews/r" -> review.toString()
            path.startsWith("public/reviews?") -> json("items" to JSONArray().put(review)).toString()
            path.endsWith("/helpful") -> { review.put("helpfulCount", if (method == "PUT") 3 else 2); "{}" }
            path.endsWith("/outings") -> {
                posts += JSONObject(checkNotNull(body).toString())
                if (failVisit) { failVisit = false; throw IOException("기록 응답 유실") }
                json("id" to "visit", "title" to "모래 놀이터", "photoMediaIds" to JSONArray()).toString()
            }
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
    private fun shot(id: String) {
        val screen = compose.onNodeWithTag("screen_$id")
        screen.assertExists()
        if (InstrumentationRegistry.getArguments().getString("captureOutings") == "true") {
            compose.runOnIdle { focus.clearFocus(); keyboard?.hide() }
            compose.waitForIdle()
            compose.onAllNodes(hasScrollAction()).onFirst().performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.ScrollBy) { it(0f, -10000f) }
            compose.mainClock.advanceTimeBy(500)
            File(context.filesDir, "$id.png").outputStream().use { screen.captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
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
        field("방문 시간(분)", "12")
        click("즐거워요")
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
        compose.onNodeWithText("내 반응 취소").assertDoesNotExist()
        compose.onNodeWithTag("outing_helpful").performScrollTo().performClick()
        click("도움 됐어요")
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
