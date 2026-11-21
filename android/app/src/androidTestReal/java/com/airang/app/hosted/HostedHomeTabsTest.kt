package com.airang.app.hosted

import android.app.Application
import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import java.io.File
import android.content.Context
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.ui.AirangTheme
import com.airang.app.domain.PlayTimer
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean
import org.junit.After
import org.junit.Rule
import org.junit.Test

class HostedHomeTabsTest {
    @get:Rule val compose = createComposeRule()
    private val app = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as Application
    private val user = requestKey()
    private val failDashboard = AtomicBoolean(false)

    private fun launch(noFamily: Boolean = false) {
        val session = MemorySessions().apply { save(Tokens("a", "r", Long.MAX_VALUE)) }
        val api = HostedApi(Transport { _, path, _, _ ->
            when (path) {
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
                "stories?limit=20", "places/areas" -> """{"items":[]}"""
                else -> error("Unexpected request: $path")
            }
        }, session)
        val vm = compose.runOnUiThread { HostedAccountModel(app, SessionVault(app), api) { _, _, _ -> error("Unexpected sign-in") } }
        compose.setContent { AirangTheme { HostedAccountApp(vm) } }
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
        compose.onNode(action).apply { if (scroll) performScrollTo() }.performClick()
    }

    private fun capture(screen: String) {
        if (InstrumentationRegistry.getArguments().getString("captureHome") != "true") return
        val image = compose.onNodeWithTag("screen_$screen").captureToImage().asAndroidBitmap()
        File(app.filesDir, "$screen.png").outputStream().use { image.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun retrySwitchFamilyAndReturnFromEachActivity() {
        failDashboard.set(true)
        launch()
        waitFor("하늘과 함께하는 오늘")
        click("다시 시도")
        waitFor("놀이 2번")
        waitFor("동화 1편")
        waitFor("추억 4개")
        compose.onNodeWithText("하늘과 함께하는 오늘").performScrollTo()
        capture("HM-01")
        compose.onNodeWithTag("tab_함께하기").performClick()
        capture("HM-02")
        click("지금 맞는 놀이 찾기")
        waitFor("우리에게 맞는 놀이 찾기")
        compose.onNodeWithTag("back").performClick()
        click("책장 열기")
        waitFor("아직 게시된 동화가 없어요")
        click("돌아가기")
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
        waitFor("추억 0개")
        compose.onNodeWithText("추억 4개").assertDoesNotExist()
        compose.onNodeWithText("우리에게 맞는 놀이 찾기").assertIsNotEnabled()
        compose.onNodeWithText("아이 추가").assertDoesNotExist()
        compose.onNodeWithTag("tab_함께하기").performClick()
        click("책장 열기")
        waitFor("아직 게시된 동화가 없어요")
    }

    @Test fun reopenedPlayReflectionShowsTheDateItFinishedInSeoul() {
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
        } finally {
            store.clear()
        }
    }

    @Test fun newAccountCanReachFamilySetupWithoutSampleData() {
        launch(noFamily = true)
        waitFor("우리 가족과 함께하는 오늘")
        compose.onNodeWithText("우리에게 맞는 놀이 찾기").assertIsNotEnabled()
        compose.onNodeWithText("추억 0개").assertDoesNotExist()
        compose.onNodeWithTag("tab_함께하기").performClick()
        waitFor("가족을 연결해주세요")
        click("새 가족 만들기")
        waitFor("가족 이름")
    }
}
