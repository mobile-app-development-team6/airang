package com.airang.app.hosted

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.MainActivity
import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test

class HostedPlayDeviceTest {
    @get:Rule val compose = createEmptyComposeRule()

    private fun waitText(text: String) = compose.waitUntil(95_000) {
        compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
    }

    private fun click(text: String) {
        compose.waitUntil(95_000) {
            compose.onAllNodes(hasText(text) and hasClickAction() and isEnabled()).fetchSemanticsNodes().isNotEmpty()
        }
        compose.onNodeWithText(text).performScrollTo().performClick()
    }

    @Test fun recommendationToFamilyHistory() {
        val args = InstrumentationRegistry.getArguments()
        assumeTrue(args.getString("hostedWrites") == "true")
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val vault = SessionVault(context)
        assumeTrue("Use a dedicated signed-out device", vault.load() == null)
        val test = DeploymentAccount()
        runBlocking { test.register() }
        try {
            val family = runBlocking {
                val me = test.repo.load().me.id
                val id = test.repo.createFamily(me, "놀이 검증 가족")
                test.repo.child(me, id, null, "구름", LocalDate.now().minusYears(4).toString())
                id
            }
            val repo = HostedPlayRepository(test.api, family)
            // Preload only this test account's real session. MainActivity restores it as on relaunch.
            vault.save(test.store.load()!!)
            ActivityScenario.launch(MainActivity::class.java).use {
                click("성장 기록")
                waitText("아직 활동 기록이 없어요")
                click("돌아가기")
                click("함께 놀이")
                click("놀이 추천받기")
                waitText("지금 우리에게 맞는 놀이")
                val empty = compose.onAllNodesWithText("조건에 맞는 놀이가 없어요").fetchSemanticsNodes().isNotEmpty()
                if (empty) {
                    assertNotEquals("Seeded fixture must return a play", "true", args.getString("requirePlay"))
                    click("조건 바꾸기")
                    waitText("놀이 추천받기")
                    return@use
                }
                compose.onAllNodes(hasText("분", substring = true) and hasClickAction())
                    .onFirst().performScrollTo().performClick()
                click("놀이 시작")
                click("잠깐 멈추기")
                click("계속하기")
                click("놀이 마치기")
                click("즐거워요")
                compose.onNodeWithTag("기억할 한 줄").performScrollTo().performTextReplacement("함께한 놀이")
                click("활동 기록 저장")
                click("저장한 기록 보기")
                waitText("함께한 놀이")
                click("돌아가기")
                click("활동 기록 목록")
                val record = runBlocking { repo.activities(null).items.single() }
                assertEquals("구름", record.child)
                assertEquals("즐거워요", record.reaction)
                assertTrue(record.seconds >= 1)
                click(record.title)
                waitText("함께한 놀이")
            }
        } finally {
            try { runBlocking { test.cleanup() } } finally { vault.clear() }
        }
    }
}
