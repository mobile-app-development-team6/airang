package com.airang.app.hosted

import android.app.Application
import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import java.io.File
import android.content.Context
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.ui.AirangTheme
import com.airang.app.domain.PlayTimer
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import org.junit.After
import org.junit.Rule
import org.junit.Test

class HostedHomeTabsTest {
    @get:Rule val compose = createComposeRule()
    private val app = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as Application
    private val user = requestKey()
    private val failDashboard = AtomicBoolean(false)
    private val restoration = StateRestorationTester(compose)
    private var hasOutingRecord = true

    private fun activity(kind: String, title: String) = json("id" to kind, "kind" to kind, "title" to title,
        "childName" to "하늘", "authorName" to "보호자", "authorId" to user, "durationSeconds" to 600,
        "reaction" to "즐거워요", "memo" to "$title 메모", "happenedAt" to "2026-11-20T02:00:00Z", "version" to 1)

    private val acceptedTokens = java.util.concurrent.CopyOnWriteArrayList<String>()

    private fun launch(noFamily: Boolean = false, signedIn: Boolean = true, beforeRequest: (String) -> Unit = {}) {
        val session = MemorySessions().apply { if (signedIn) save(Tokens("a", "r", Long.MAX_VALUE)) }
        var savedPlay: org.json.JSONObject? = null
        val api = HostedApi(Transport { method, path, body, _ ->
            beforeRequest(path)
            when (path) {
                "invites/preview" -> {
                    val owner = body!!.getString("token").startsWith("a")
                    json("familyName" to if (owner) "구름 가족" else "별 가족",
                        "role" to if (owner) "owner" else "member",
                        "expiresAt" to "2027-01-01T00:00:00Z", "alreadyMember" to false).toString()
                }
                "invites/accept" -> {
                    acceptedTokens += body!!.getString("token")
                    json("familyId" to "b").toString()
                }
                "auth/options" -> "{}"
                "users/me/profile" -> json("id" to user, "displayName" to "보호자", "email" to "qa@example.test").toString()
                "users/me/settings" -> """{"notificationsEnabled":false,"weeklyReportEnabled":true,"locale":"ko"}"""
                "users/me/auth-methods" -> """{"passwordEnabled":true,"googleLinked":false}"""
                "families" -> if (noFamily) "[]" else """[{"id":"a","name":"구름 가족","role":"owner"},{"id":"b","name":"별 가족","role":"member"}]"""
                "families/a", "families/b" -> """{"members":[]}"""
                "families/a/children" -> """[{"id":"child","nickname":"하늘","birthDate":"2022-02-02"}]"""
                "families/b/children", "families/a/supplies", "families/b/supplies" -> "[]"
                "families/a/dashboard" -> {
                    if (failDashboard.getAndSet(false)) throw IOException("offline")
                    """{"weekly":{"byKind":{"play":2,"story":1},"activityCount":4}}"""
                }
                "families/b/dashboard" -> """{"weekly":{"byKind":{"play":0,"story":0},"activityCount":0}}"""
                "families/a/review-policy" -> """{"enabled":false}"""
                "families/a/weekly-report" -> """{"byKind":{"play":1,"story":1},"activityCount":3}"""
                "families/a/activities" -> {
                    check(method == "POST" && body != null)
                    activity("play", "어제의 놀이").put("id", "saved-play").put("happenedAt", body.getString("happenedAt"))
                        .put("durationSeconds", body.getInt("durationSeconds")).also { savedPlay = it }.toString()
                }
                "families/a/activities?limit=20", "families/a/activities?limit=20&kind=outing" -> {
                    val rows = org.json.JSONArray()
                    if (!path.contains("kind=outing")) {
                        savedPlay?.let { rows.put(it) }
                        rows.put(activity("play", "종이접기 기억")).put(activity("story", "하늘 동화 완독"))
                    }
                    if (hasOutingRecord) rows.put(activity("outing", "가족 박물관 방문"))
                    json("items" to rows).toString()
                }
                "families/a/activities/outing" -> activity("outing", "가족 박물관 방문").toString()
                "stories?limit=20" -> """{"items":[]}"""
                else -> error("Unexpected request: $path")
            }
        }, session)
        val vm = compose.runOnUiThread { HostedAccountModel(app, SessionVault(app), api) { _, _ -> error("Unexpected sign-in") } }
        restoration.setContent { AirangTheme { HostedAccountApp(vm) } }
    }

    @After fun cleanup() {
        app.getSharedPreferences("hosted-account-ui", Context.MODE_PRIVATE).edit().remove("family/$user").commit()
    }

    private fun waitFor(text: String) {
        compose.waitUntil(15_000) { compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty() }
    }

    private fun click(text: String, scroll: Boolean = true) {
        val action = hasText(text) and hasClickAction() and isEnabled()
        compose.waitUntil(15_000) { compose.onAllNodes(action).fetchSemanticsNodes().isNotEmpty() }
        // Buttons in a fixed footer, such as the ways in on the first screen, have nothing to scroll.
        val scrollable = compose.onAllNodes(action and hasAnyAncestor(hasScrollAction())).fetchSemanticsNodes().isNotEmpty()
        compose.onNode(action).apply { if (scroll && scrollable) performScrollTo() }.performClick()
    }

    private fun capture(screen: String) {
        if (InstrumentationRegistry.getArguments().getString("captureHome") != "true") return
        val image = compose.onNodeWithTag("screen_$screen").captureToImage().asAndroidBitmap()
        File(app.filesDir, "$screen.png").outputStream().use { image.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun openFamilyOutingRecords() {
        click("주말 나들이")
        // Public sharing is switched off on this server: the card offers the family's own records, not reviews.
        click("우리 가족 나들이 기록")
        compose.onNodeWithText("부모들의 후기").assertDoesNotExist()
    }

    @Test fun outingFeedShowsOnlyFamilyVisitsFromMixedRecords() {
        val activityQueries = java.util.concurrent.CopyOnWriteArrayList<String>()
        launch { path -> if (path.startsWith("families/a/activities?")) activityQueries += path }
        waitFor("하늘과 함께하는 오늘")
        compose.onNodeWithTag("tab_기록").performClick()
        waitFor("종이접기 기억")
        waitFor("하늘 동화 완독")
        compose.onNodeWithTag("tab_홈").performClick()
        openFamilyOutingRecords()
        waitFor("가족 박물관 방문")
        compose.onNodeWithText("✓ 나들이").assertIsSelected()
        compose.onNodeWithText("종이접기 기억").assertDoesNotExist()
        compose.onNodeWithText("하늘 동화 완독").assertDoesNotExist()
        org.junit.Assert.assertEquals(listOf("families/a/activities?limit=20", "families/a/activities?limit=20&kind=outing"), activityQueries)
        click("가족 박물관 방문")
        waitFor("가족 박물관 방문 메모")
    }

    @Test fun emptyOutingRecordsLeadToOutingConditions() {
        hasOutingRecord = false
        launch()
        openFamilyOutingRecords()
        waitFor("아직 나들이 기록이 없어요")
        compose.onNodeWithText("종이접기 기억").assertDoesNotExist()
        click("나들이 장소 찾기")
        waitFor("직접 방문 기록")
        compose.onNodeWithTag("screen_OT-01").assertExists()
    }

    @Test fun retrySwitchFamilyAndReturnFromEachActivity() {
        failDashboard.set(true)
        launch()
        waitFor("하늘과 함께하는 오늘")
        click("다시 시도")
        waitFor("놀이 2번")
        waitFor("동화 1편")
        waitFor("전체 기록 4개")
        compose.onNodeWithText("하늘과 함께하는 오늘").performScrollTo()
        capture("HM-01")
        compose.onNodeWithTag("tab_함께하기").performClick()
        capture("HM-02")
        click("지금 맞는 놀이 찾기")
        waitFor("우리에게 맞는 놀이 찾기")
        compose.onNodeWithTag("back").performClick()
        click("책장 열기")
        waitFor("아직 게시된 동화가 없어요")
        // The shelf has the top bar's back arrow and no second button for the same thing.
        compose.onNodeWithText("돌아가기").assertDoesNotExist()
        compose.onNodeWithTag("story_back").performClick()
        click("장소와 후기 둘러보기")
        waitFor("직접 방문 기록")
        val back = hasTestTag("outing_back") and isEnabled()
        compose.waitUntil(60_000) { compose.onAllNodes(back).fetchSemanticsNodes().isNotEmpty() }
        compose.onNode(back).performClick()
        compose.onNodeWithTag("tab_함께하기").assertIsSelected()
        compose.onNodeWithTag("tab_홈").performClick()
        click("구름 가족", scroll = false)
        click("별 가족")
        waitFor("등록된 아이가 없어요.")
        click("돌아가기")
        waitFor("별 가족과 함께하는 오늘")
        waitFor("전체 기록 0개")
        compose.onNodeWithText("전체 기록 4개").assertDoesNotExist()
        compose.onNodeWithText("우리에게 맞는 놀이 찾기").assertIsNotEnabled()
        compose.onNodeWithText("아이 추가").assertDoesNotExist()
        compose.onNodeWithTag("tab_함께하기").performClick()
        click("책장 열기")
        waitFor("아직 게시된 동화가 없어요")
    }

    @Test fun homeRemainsInteractiveWhenPublicOptionsFailAndDashboardIsSlow() {
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        try {
            launch { path ->
                if (path == "auth/options") throw IOException("Public options offline")
                if (path.endsWith("/dashboard")) {
                    started.countDown()
                    check(release.await(15, TimeUnit.SECONDS))
                }
            }
            waitFor("하늘과 함께하는 오늘")
            org.junit.Assert.assertTrue(started.await(5, TimeUnit.SECONDS))
            compose.onNodeWithTag("tab_함께하기").assertIsEnabled().performClick()
            compose.onNodeWithTag("tab_함께하기").assertIsSelected()
        } finally { release.countDown() }
    }

    @Test fun emailFormRemainsUsableWhileLoginOptionsAreLoading() {
        val release = CountDownLatch(1)
        try {
            launch(signedIn = false) { if (it == "auth/options") check(release.await(15, TimeUnit.SECONDS)) }
            click("이메일로 로그인")
            compose.onNodeWithTag("이메일").assertIsEnabled()
            release.countDown()
            compose.onNodeWithTag("이메일").assertIsEnabled()
        } finally { release.countDown() }
    }

    @Test fun reopenedPlayKeepsSeoulDateAndOpensAllFamilyRecordsAfterSaving() {
        val store = HostedPlayDraftStore(app, user, "a")
        val timer = PlayTimer(accumulatedMs = 60_000, bootCount = store.boot)
        try {
            store.save(HostedPlayDraft("child", "play", "어제의 놀이", timer,
                finishedAt = "2025-12-31T15:00:00Z"), durable = true)
            launch()
            waitFor("하늘과 함께하는 오늘")
            compose.onNodeWithTag("tab_함께하기").performClick()
            click("지금 맞는 놀이 찾기")
            waitFor("2026.01.01 · 1분")
            click("즐거워요")
            click("우리 가족 기록에 저장")
            waitFor("전체 기록 보기")
            compose.onAllNodesWithText("전체 기록 보기").assertCountEquals(1)
            click("전체 기록 보기")
            waitFor("하늘 동화 완독")
            compose.onNodeWithText("✓ 전체").assertIsSelected()
            compose.onNodeWithText("어제의 놀이").assertExists()
            compose.onNodeWithText("가족 박물관 방문").assertExists()
        } finally {
            store.clear()
        }
    }

    @Test fun previewAndTypedTokenStayTogetherAcrossRecreationAndOnlyReviewedInviteIsAccepted() {
        val first = "a".repeat(43)
        val second = "b".repeat(43)
        launch(noFamily = true)
        waitFor("우리 가족과 함께하는 오늘")
        compose.onNodeWithTag("tab_함께하기").performClick()
        click("초대로 가족 참여")
        val token = compose.onNodeWithTag("초대 토큰")
        token.performScrollTo().performTextReplacement(first)
        click("초대 확인")
        waitFor("참여 권한 · 가족 관리자")
        restoration.emulateSavedInstanceStateRestore()
        token.assertTextEquals(first)
        compose.onNodeWithText("구름 가족").assertExists()

        token.performScrollTo().performTextReplacement(second)
        compose.onNodeWithText("확인하고 가족에 참여").assertDoesNotExist()
        click("초대 확인")
        waitFor("참여 권한 · 가족 구성원")
        compose.onNodeWithText("별 가족").assertExists()
        click("확인하고 가족에 참여")
        compose.waitUntil(5_000) { acceptedTokens.isNotEmpty() }
        org.junit.Assert.assertEquals(listOf(second), acceptedTokens.toList())
    }

    @Test fun newAccountCanReachFamilySetupWithoutSampleData() {
        launch(noFamily = true)
        waitFor("우리 가족과 함께하는 오늘")
        compose.onNodeWithText("우리에게 맞는 놀이 찾기").assertIsNotEnabled()
        compose.onNodeWithText("전체 기록 0개").assertDoesNotExist()
        compose.onNodeWithTag("tab_함께하기").performClick()
        waitFor("가족을 연결해주세요")
        click("새 가족 만들기")
        waitFor("가족 이름")
        val name = compose.onNodeWithTag("가족 이름")
        name.performScrollTo().performTextReplacement("우리 가족")
        restoration.emulateSavedInstanceStateRestore()
        name.assertTextEquals("우리 가족")
    }
}
