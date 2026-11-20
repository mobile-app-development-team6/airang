package com.airang.app.hosted

import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.provider.MediaStore
import androidx.lifecycle.ViewModelProvider
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.*
import java.io.File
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
        val node = compose.onNode(hasText(text) and hasClickAction() and isEnabled())
        if (compose.onAllNodes(hasText(text) and hasClickAction() and hasAnyAncestor(hasScrollAction())).fetchSemanticsNodes().isNotEmpty())
            node.performScrollTo()
        node.performClick()
    }

    private fun capture(screen: String) {
        val node = compose.onNodeWithTag("screen_$screen")
        node.assertExists()
        val inst = InstrumentationRegistry.getInstrumentation()
        if (InstrumentationRegistry.getArguments().getString("capturePlay") == "true") {
            val file = File(inst.targetContext.filesDir, "$screen.png")
            file.outputStream().use { node.captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    private fun createPhoto(context: Context): Uri {
        val resolver = context.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, "airang-qa-${requestKey()}.png")
            put(MediaStore.Images.Media.MIME_TYPE, "image/png")
        }
        val uri = checkNotNull(resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values))
        try {
            checkNotNull(resolver.openOutputStream(uri)).use { out ->
                val image = Bitmap.createBitmap(16, 16, Bitmap.Config.ARGB_8888)
                image.eraseColor(android.graphics.Color.MAGENTA)
                check(image.compress(Bitmap.CompressFormat.PNG, 100, out))
            }
            return uri
        } catch (e: Exception) {
            resolver.delete(uri, null, null)
            throw e
        }
    }

    @Test fun recommendationToFamilyHistory() {
        val args = InstrumentationRegistry.getArguments()
        assumeTrue(args.getString("hostedWrites") == "true")
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val vault = SessionVault(context)
        assumeTrue("Use a dedicated signed-out device", vault.load() == null)
        val test = DeploymentAccount()
        var photo: Uri? = null
        var registered = false
        try {
            runBlocking { test.register() }
            registered = true
            val family = runBlocking {
                val me = test.repo.load().me.id
                val id = test.repo.createFamily(me, "놀이 검증 가족")
                test.repo.child(me, id, null, "구름", LocalDate.now().minusYears(4).toString())
                test.repo.supply(me, id, null, "종이컵", true)
                id
            }
            val repo = HostedPlayRepository(test.api, family)
            // Preload only this test account's real session. MainActivity restores it as on relaunch.
            vault.save(test.store.load()!!)
            ActivityScenario.launch(MainActivity::class.java).use { scenario ->
                click("성장 기록")
                waitText("첫 순간을 기다리고 있어요")
                compose.onNodeWithTag("tab_홈").performClick()
                click("함께 놀이")
                capture("PL-01")
                click("우리에게 맞는 놀이 찾기")
                waitText("지금 우리에게 맞는 놀이")
                val empty = compose.onAllNodesWithText("조건에 맞는 놀이가 없어요").fetchSemanticsNodes().isNotEmpty()
                if (empty) {
                    assertNotEquals("Seeded fixture must return a play", "true", args.getString("requirePlay"))
                    click("조건 바꾸기")
                    waitText("우리에게 맞는 놀이 찾기")
                    return@use
                }
                capture("PL-02")
                click("이 놀이 해보기")
                compose.waitUntil(95_000) {
                    compose.onAllNodes(hasText("함께 놀이 시작") and isEnabled()).fetchSemanticsNodes().isNotEmpty()
                }
                capture("PL-03")
                click("함께 놀이 시작")
                waitText("같이 노는 시간")
                capture("PL-04")
                click("잠깐 멈추기")
                click("계속하기")
                click("놀이 마치고 기록")
                click("즐거워요")
                // Supply the same content URI returned by Android's document picker.
                if (args.getString("withPhoto") == "true") {
                    val selected = createPhoto(context)
                    photo = selected
                    scenario.onActivity { ViewModelProvider(it)[HostedAccountModel::class.java].playFlow!!.photo(selected.toString()) }
                    waitText("사진 빼기")
                }
                capture("PL-05")
                compose.onNodeWithTag("memo_input").performScrollTo().performTextReplacement("함께한 놀이")
                click("우리 가족 기록에 저장")
                waitText("오늘의 기록 보기")
                capture("PL-06")
                click("오늘의 기록 보기")
                waitText("함께한 놀이")
                if (photo != null) compose.waitUntil(95_000) {
                    compose.onAllNodesWithContentDescription("첨부 사진").fetchSemanticsNodes().isNotEmpty()
                }
                capture("RC-02")
                compose.onNodeWithTag("back").performClick()
                click("활동 기록 목록")
                val record = runBlocking { repo.activities(null).items.single() }
                assertEquals("구름", record.child)
                assertEquals("즐거워요", record.reaction)
                assertTrue(record.seconds >= 1)
                if (photo != null) {
                    val mediaId = record.photos.single()
                    assertTrue(runBlocking { test.api.audio(mediaId) }.isNotEmpty())
                }
                waitText("놀이 1번 · 동화 0편 · 소중한 추억 1개")
                waitText(record.title)
                capture("RC-01")
                click("동화")
                waitText("아직 동화 기록이 없어요")
                click("전체 기록 보기")
                waitText(record.title)
                click(record.title)
                waitText("함께한 놀이")
                click("기록 수정")
                waitText("기억 메모")
                compose.onNodeWithTag("기억 메모").performScrollTo().performTextReplacement("수정한 놀이 기록")
                click("기억 저장")
                waitText("수정한 놀이 기록")
                assertEquals("수정한 놀이 기록", runBlocking { repo.record(record.id) }.memo)
                click("기록 삭제")
                compose.onNode(hasText("기록 삭제") and hasAnyAncestor(isDialog())).performClick()
                waitText("첫 순간을 기다리고 있어요")
                compose.onNodeWithTag("screen_RC-01").assertExists()
                assertTrue(runBlocking { repo.activities(null).items.isEmpty() })
            }
        } finally {
            try {
                photo?.let { context.contentResolver.delete(it, null, null) }
            } finally {
                try {
                    // Registration can succeed on the server even if its response times out.
                    runBlocking { test.cleanup() }
                } catch (e: ApiError) {
                    if (registered || e.code != "INVALID_CREDENTIALS") throw e
                } finally { vault.clear() }
            }
        }
    }
}
