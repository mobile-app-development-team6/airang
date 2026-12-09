package com.airang.app.hosted

import android.Manifest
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

class HostedStoryDeviceTest {
    @get:Rule val compose = createEmptyComposeRule()

    private fun waitFor(text: String) = compose.waitUntil(30_000) {
        compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
    }
    private fun click(text: String) {
        val action = hasText(text) and hasClickAction() and isEnabled()
        compose.waitUntil(30_000) { compose.onAllNodes(action).fetchSemanticsNodes().isNotEmpty() }
        val node = compose.onNode(action)
        if (!node.isDisplayed()) node.performScrollTo()
        node.performClick()
    }

    @Test fun familyStoryRoundTrip() {
        val ins = InstrumentationRegistry.getInstrumentation()
        val args = InstrumentationRegistry.getArguments()
        assumeTrue(args.getString("hostedWrites") == "true")
        val seeded = args.getString("localStoryFixture") == "true"
        if (seeded) check(java.net.URI(HOSTED_API_BASE).host == "localhost") { "Synthetic audio fixture requires a loopback test server" }
        val vault = SessionVault(ins.targetContext)
        assumeTrue("Use a dedicated signed-out device", vault.load() == null)
        val account = DeploymentAccount()
        runBlocking { account.register() }
        try {
            val me = runBlocking { account.repo.load().me.id }
            val family = runBlocking {
                account.repo.createFamily(me, "동화 검증 가족").also {
                    account.repo.child(me, it, null, "구름", LocalDate.now().minusYears(4).toString())
                }
            }
            val api = StoryServer(account.api, family)
            val books = runBlocking { api.shelf(null).first }
            val requireStory = seeded || args.getString("requireReadableStory") == "true"
            if (requireStory) assertTrue("The catalog must contain a published story", books.isNotEmpty())
            if (seeded) ins.uiAutomation.grantRuntimePermission(ins.targetContext.packageName, Manifest.permission.RECORD_AUDIO)
            vault.save(account.store.load()!!)
            ActivityScenario.launch(MainActivity::class.java).use {
                click("가족 목소리")
                waitFor("아직 등록된 목소리가 없어요.")
                compose.onNodeWithTag("story_back").performClick()
                click("목소리 동화")
                if (books.isEmpty()) { waitFor("아직 게시된 동화가 없어요"); return@use }
                click("가족 목소리로 읽어줘")
                waitFor("동화 직접 읽어주기")
                if (!seeded) {
                    val detail = runBlocking { api.book(books.first().id) }
                    val readable = detail.lines.isNotEmpty() && detail.roles.isNotEmpty()
                    if (requireStory) assertTrue("The story must have text and roles", readable)
                    if (readable) {
                        click("가족 캐스팅 시작")
                        for (role in detail.roles) {
                            click(role.name)
                            click("테스트 보호자 · 직접 읽기")
                            click("이 목소리 선택")
                        }
                        click("배역 저장하고 계속")
                        waitFor("직접 읽을 수 있어요")
                        assertEquals(detail.roles.associate { it.id to me }, runBlocking { api.casting(detail.row.id).members })
                        click("동화 직접 읽기")
                        click("보호자 읽기 설정")
                        click("보호자예요")
                        click("조금 빠르게")
                        click("동화로 돌아가기")
                        waitFor(detail.lines.first().text)
                    }
                    return@use
                }

                val book = runBlocking { api.book(books.first().id) }
                // Use generated PCM for enrollment, independent of the emulator microphone used for direct reading.
                val voice = runBlocking {
                    val wav = StoryWav.encode(ByteArray(StoryWav.rate * 2 * StoryWav.minVoiceSeconds))
                    val media = api.upload(requestKey(), "voice", wav)
                    val registered = api.register(media, requestKey())
                    val ready = api.voiceStatus(registered.id)
                    assertTrue(ready.simulated)
                    assertEquals("ready", ready.state)
                    val casting = api.casting(book.row.id)
                    api.saveCast(book.row.id, casting.version, book.roles.associate { it.id to me })
                    ready
                }
                click("가족 캐스팅 시작")
                click("지난 배정 불러오기")
                click("이 목소리로 동화 준비")
                waitFor("서버 모의 처리")
                click("동화 직접 읽기")
                waitFor(book.lines.first().text)
                click("직접 녹음과 다시 읽기")
                click("녹음 시작")
                waitFor("녹음 마치기")
                Thread.sleep(2400)
                click("녹음 마치기")
                waitFor("내 녹음 미리 듣기")
                compose.onNode(isToggleable()).performScrollTo().performClick()
                click("문장 녹음 공유")
                click("테스트 보호자의 낭독 듣기")
                waitFor("재생 멈추기")
                val clip = runBlocking { api.clips(book.row.id).single() }
                val content = runBlocking { api.audio(clip.media) }
                assertEquals("RIFF", String(content, 0, 4))
                assertTrue(content.size >= 44 + StoryWav.rate * 2)
                book.lines.drop(1).forEach { line -> click("다음 문장"); waitFor(line.text) }
                click("즐거워요")
                compose.onNodeWithTag("완독 메모").performScrollTo().performTextReplacement("함께 읽은 이야기")
                click("완독 기록 저장")
                waitFor("가족 활동 기록에 저장했어요.")
                runBlocking {
                    val record = HostedPlayRepository(account.api, family).activities(null).items.single()
                    assertEquals("함께 읽은 이야기", record.memo)
                    assertEquals(book.row.title, record.title)
                    api.removeClip(clip)
                    assertTrue(api.clips(book.row.id).isEmpty())
                    api.deleteVoice(voice.id)
                    assertTrue(api.voices().isEmpty())
                }
            }
        } finally {
            try { runBlocking { account.cleanup() } } finally { vault.clear() }
        }
    }
}
