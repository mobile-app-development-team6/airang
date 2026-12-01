package com.airang.app.hosted

import android.graphics.Bitmap
import android.view.View
import android.widget.DatePicker
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.test.core.app.ActivityScenario
import androidx.test.espresso.Espresso.onView
import androidx.test.espresso.UiController
import androidx.test.espresso.ViewAction
import androidx.test.espresso.action.ViewActions.click as clickView
import androidx.test.espresso.matcher.ViewMatchers.isAssignableFrom
import androidx.test.espresso.matcher.ViewMatchers.withId
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.MainActivity
import java.io.ByteArrayOutputStream
import java.net.URI
import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test

class HostedFamilyServicesTest {
    @get:Rule val compose = createEmptyComposeRule()
    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext

    private fun workspace(account: DeploymentAccount): FamilyWorkspace = runBlocking {
        val me = account.repo.load().me.id
        val id = account.repo.createFamily(me, "검증 가족")
        account.repo.child(me, id, null, "구름", LocalDate.now(korea).minusYears(4).toString())
        val family = account.repo.load(id).selected!!
        val run: (suspend () -> Unit) -> Unit = { action -> runBlocking { action() } }
        FamilyWorkspace(context, family, me, account.api, MyServices(account.api, run), run) {}
    }

    private fun waitFor(label: String) = compose.waitUntil(60_000) {
        compose.onAllNodesWithText(label).fetchSemanticsNodes().isNotEmpty()
    }
    private fun click(label: String) {
        waitFor(label)
        compose.waitUntil(60_000) {
            compose.onAllNodes(hasText(label) and isEnabled()).fetchSemanticsNodes().isNotEmpty()
        }
        compose.onNodeWithText(label).performScrollTo().performClick()
    }

    private fun openTab(label: String) {
        val target = hasTestTag("tab_$label") and isEnabled()
        compose.waitUntil(60_000) { compose.onAllNodes(target).fetchSemanticsNodes().isNotEmpty() }
        compose.onNode(target).performClick()
    }

    @Test fun deployedPlaceCatalogPagesAndFamilyRecommendations() {
        assumeTrue(InstrumentationRegistry.getArguments().getString("hostedWrites") == "true")
        val account = DeploymentAccount()
        runBlocking { account.register() }
        try {
            val f = workspace(account)
            val outings = f.outings
            outings.conditions()
            runBlocking {
                outings.transit.setMinutes(90)
                outings.transit.edit("흑석")
                outings.transit.lookup()
                val options = requireNotNull(outings.transit.options) { outings.transit.message.orEmpty() }
                outings.transit.choose(options.first { "흑석" in it.name })
            }
            outings.search(false)
            val first = requireNotNull(outings.places.items).map { it.getString("id") }
            assertTrue(first.size <= 6)
            assertTrue(outings.places.items.orEmpty().all { it.getInt("estimatedTravelMinutes") in 0..90 })
            if (outings.places.hasNext) {
                outings.nextPage()
                val second = requireNotNull(outings.places.items).map { it.getString("id") }
                if (outings.places.index == 1) {
                    assertTrue(second.size in 1..6)
                    assertTrue(first.intersect(second.toSet()).isEmpty())
                    outings.previousPage()
                    assertEquals(first, outings.places.items!!.map { it.getString("id") })
                }
            }
            outings.search(true)
            assertEquals(0, outings.places.index)
            val recommendations = requireNotNull(outings.places.items) { outings.placeError.orEmpty() }
            assertTrue(recommendations.all { it.getInt("estimatedTravelMinutes") in 0..90 })
        } finally {
            runBlocking { account.cleanup() }
        }
    }

    @Test fun deployedPrivateVisitToUnpublishedReview() {
        assumeTrue(InstrumentationRegistry.getArguments().getString("hostedWrites") == "true")
        val vault = SessionVault(context)
        assumeTrue(vault.load() == null && vault.deletion() == null)
        val owner = DeploymentAccount()
        var registered = false
        try {
            runBlocking { owner.register() }
            registered = true
            val family = workspace(owner)
            // Where the server has public sharing switched off, the app goes straight on to the family records
            // after a visit is saved. The draft is then written from the record instead of from that screen.
            val sharing = runBlocking { family.get("${family.familyPath}/review-policy").getBoolean("enabled") }
            vault.save(owner.store.load()!!)
            ActivityScenario.launch(MainActivity::class.java).use {
                waitFor("이번 주, 함께한 순간")
                openTab("함께하기")
                click("장소와 후기 둘러보기")
                compose.onNodeWithTag("outing_travel_90").performScrollTo().performClick()
                replace("outing_origin_input", "흑석")
                val option = hasClickAction() and hasAnyAncestor(hasTestTag("outing_origin_options")) and hasText("흑석", substring = true)
                compose.waitUntil(60_000) { compose.onAllNodes(option).fetchSemanticsNodes().isNotEmpty() }
                compose.onAllNodes(option).onFirst().performClick()
                tapEnabled("우리 가족 장소 찾기")
                tapEnabled("이 장소 자세히 보기")
                captureOuting("OT-03")
                tapEnabled("다녀왔어요 · 기록 남기기")
                replace("방문 시간(분)", "17")
                tapEnabled("즐거워요")
                replace("outing_memo", "가족에게만 남기는 메모")
                tapEnabled("가족 기록에 저장")
                if (sharing) {
                    waitFor("다른 부모에게도 알려줄까요?")
                    captureOuting("SH-01")
                    tapEnabled("공유할 내용 고르기")
                    compose.onNodeWithTag("outing_public_body").assertTextEquals("")
                    compose.onNodeWithText("가족에게만 남기는 메모").assertDoesNotExist()
                    replace("후기 제목", "산책하기 좋은 곳")
                    replace("공개할 동네", "상도동")
                    replace("outing_public_body", "그늘에서 쉬기 좋았어요")
                    tapEnabled("공개 미리보기")
                    waitFor("공개할 한 줄 후기")
                    compose.waitUntil(60_000) { compose.onAllNodesWithText("공개 사진 0장", substring = true).fetchSemanticsNodes().isNotEmpty() }
                    captureOuting("SH-02")
                    tapEnabled("미리보기 닫기")
                }
                compose.waitUntil(60_000) { compose.onAllNodesWithTag("screen_RC-01").fetchSemanticsNodes().isNotEmpty() }
            }
            runBlocking {
                val record = family.get("${family.familyPath}/activities?kind=outing&limit=10").getJSONArray("items").rows().single()
                assertEquals("가족에게만 남기는 메모", record.getString("memo"))
                assertEquals(1020, record.getInt("durationSeconds"))
                if (!sharing) {
                    family.detail(record.getString("id"))
                    family.outings.draft()
                    family.outings.previewDraft("산책하기 좋은 곳", "그늘에서 쉬기 좋았어요", "상도동", emptyList())
                }
                val review = family.get("users/me/reviews?limit=20").getJSONArray("items").rows().single()
                val preview = family.get("reviews/${review.getString("id")}/preview")
                assertEquals("draft", preview.getString("state"))
                assertEquals(0, preview.getInt("selectedImageCount"))
                assertEquals("그늘에서 쉬기 좋았어요", preview.getJSONObject("publicPreview").getString("body"))
                assertFalse(preview.toString().contains("가족에게만 남기는 메모"))
                val photo = createQaPhoto(context)
                try {
                    val o = family.outings
                    o.visit(false)
                    family.changeEntry { it.copy(title = "사진 산책", minutes = "1", reaction = "즐거워요", memo = "가족 사진", area = "상도동", files = listOf(photo.toString())) }
                    o.saveVisit()
                    val mediaId = family.record!!.ids("photoMediaIds").single()
                    assertTrue(owner.api.audio(mediaId).isNotEmpty())
                    o.draft()
                    o.previewDraft("산책 사진", "햇살이 좋아요", "상도동", listOf(mediaId))
                    assertEquals(1, o.preview!!.getInt("selectedImageCount"))
                    assertEquals("draft", o.preview!!.getString("state"))
                } finally { context.contentResolver.delete(photo, null, null) }
            }
        } finally {
            try { runBlocking { owner.cleanup() } }
            catch (e: ApiError) { if (registered || e.code != "INVALID_CREDENTIALS") throw e }
            finally { vault.clear() }
        }
    }

    private fun captureOuting(id: String) {
        if (InstrumentationRegistry.getArguments().getString("captureOutings") != "true") return
        compose.waitUntil(60_000) { compose.onAllNodesWithTag("screen_$id").fetchSemanticsNodes().isNotEmpty() }
        compose.onAllNodes(hasScrollAction()).onFirst().performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.ScrollBy) { it(0f, -10000f) }
        compose.mainClock.advanceTimeBy(500)
        java.io.File(context.filesDir, "live-$id.png").outputStream().use { file ->
            compose.onNodeWithTag("screen_$id").captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, file)
        }
    }

    private fun tapBack() {
        val target = hasTestTag("back") and isEnabled()
        compose.waitUntil(60_000) { compose.onAllNodes(target).fetchSemanticsNodes().isNotEmpty() }
        compose.onNode(target).performClick()
    }

    private fun tapEnabled(text: String) {
        val matcher = hasText(text) and hasClickAction() and isEnabled()
        compose.waitUntil(95_000) { compose.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty() }
        val node = compose.onNode(matcher)
        if (compose.onAllNodes(matcher and hasAnyAncestor(hasScrollAction())).fetchSemanticsNodes().isNotEmpty()) node.performScrollTo()
        node.performClick()
    }

    private fun replace(tag: String, value: String) {
        compose.waitUntil(60_000) { compose.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag(tag).performScrollTo().performTextReplacement(value)
    }

    @Test fun privateServicesAndTabs() {
        assumeTrue(InstrumentationRegistry.getArguments().getString("hostedWrites") == "true")
        val vault = SessionVault(context)
        assumeTrue(vault.load() == null && vault.deletion() == null)
        val owner = DeploymentAccount()
        runBlocking { owner.register() }
        var deleted = false
        try {
            val f = workspace(owner)
            val child = f.family.children.single().id
            f.home()
            assertEquals(0, f.dashboard!!.getJSONObject("today").getInt("activityCount"))
            f.save(json("childId" to child, "title" to "가족 산책", "memo" to "가족 메모",
                "reaction" to "즐거워요", "durationSeconds" to 70), emptyList(), emptyList(), requestKey())
            val id = f.record!!.getString("id")
            f.editor(true)
            f.save(json("memo" to "수정한 메모", "durationSeconds" to 75), emptyList(), emptyList(), requestKey())
            f.detail(id)
            assertEquals("수정한 메모", f.record!!.getString("memo"))
            f.weekly(LocalDate.now(korea))
            assertEquals(1, f.report!!.getJSONObject("byKind").getInt("memory"))
            val first = runBlocking { f.get("places?limit=1").getJSONArray("items").rows().firstOrNull() }
            first?.getString("id")?.let { place ->
                f.outings.detail(place)
                f.my.toggle(place, true)
                runBlocking { f.my.list() }
                assertEquals(place, f.my.items!!.single().getString("id"))
                f.my.toggle(place, false)
                runBlocking { f.my.list() }
                assertTrue(f.my.items!!.isEmpty())
            }
            f.outings.conditions()
            assertFalse(f.outings.transit.canSearch)
            assertNull(f.outings.places.items)
            f.outings.community()
            f.outings.visit(false)
            f.changeEntry { it.copy(title = "직접 방문", minutes = "2", reaction = "즐거워요", memo = "비공개 메모", area = "상도동") }
            f.outings.saveVisit()
            assertEquals("outing", f.record!!.getString("kind"))
            f.remove()
            runBlocking {
                val error = runCatching { owner.api.request("DELETE", "users/me", json("password" to "incorrect-password", "confirm" to true)) }.exceptionOrNull()
                assertEquals("INVALID_CREDENTIALS", (error as ApiError).code)
                assertEquals(f.user, owner.repo.load().me.id)
            }
            vault.save(owner.store.load()!!)
            ActivityScenario.launch(MainActivity::class.java).use {
                waitFor("이번 주, 함께한 순간")
                waitFor("전체 기록 1개")
                click("오늘의 활동과 최근 기록")
                waitFor("우리 가족의 오늘")
                waitFor("가족 산책")
                click("돌아가기")
                click("모아보기 ›")
                waitFor("전체 가족 기록")
                tapBack()
                waitFor("이번 주, 함께한 순간")
                openTab("함께하기")
                waitFor("오늘은 무엇을 해볼까요?")
                click("장소와 후기 둘러보기")
                waitFor("직접 방문 기록")
                val back = hasTestTag("outing_back") and isEnabled()
                compose.waitUntil(60_000) { compose.onAllNodes(back).fetchSemanticsNodes().isNotEmpty() }
                compose.onNode(back).performClick()
                waitFor("오늘은 무엇을 해볼까요?")
                openTab("기록")
                waitFor("가족 산책")
                openTab("마이")
                waitFor("찜 목록")
                click("찜 목록")
                waitFor("아직 찜한 활동이 없어요")
                f.detail(id)
                f.remove()
                tapBack()
                click("앱 설정")
                click("계정 탈퇴")
                compose.onNodeWithTag("현재 비밀번호").performScrollTo().performTextReplacement(owner.password)
                compose.onNode(isToggleable()).performScrollTo().performClick()
                tapEnabled("계정 탈퇴 요청")
                compose.onNode(hasText("계정 탈퇴 요청") and hasAnyAncestor(isDialog())).performClick()
                compose.waitUntil(60_000) { compose.onAllNodesWithTag("pull_to_refresh").fetchSemanticsNodes().isNotEmpty() }
                deleted = true
            }
            ActivityScenario.launch(MainActivity::class.java).use {
                compose.onNodeWithTag("pull_to_refresh").performTouchInput { swipeDown() }
                waitFor("계정 삭제 완료")
                click("로그인으로")
                waitFor("이메일로 로그인")
                assertNull(vault.deletion())
            }
        } finally {
            try { if (!deleted && vault.deletion() == null) runBlocking { owner.cleanup() } } finally { vault.clear() }
        }
    }

    @Test fun deployedRecordAndMyPages() {
        assumeTrue(InstrumentationRegistry.getArguments().getString("hostedWrites") == "true")
        val vault = SessionVault(context)
        assumeTrue(vault.load() == null && vault.deletion() == null)
        val owner = DeploymentAccount()
        runBlocking { owner.register() }
        try {
            val family = workspace(owner)
            val place = runBlocking { family.get("places?limit=1").getJSONArray("items").getJSONObject(0) }
            val placeId = place.getString("id")
            family.sharedPlaces.toggle(placeId, true)
            val date = LocalDate.now(korea).minusDays(1)
            vault.save(owner.store.load()!!)
            ActivityScenario.launch(MainActivity::class.java).use {
                waitFor("이번 주, 함께한 순간")
                openTab("기록")
                tapEnabled("새로운 기억 남기기")
                waitScreen("RC-03")
                replace("제목", "어제의 달")
                compose.onNode(hasAnyAncestor(hasTestTag("memory_date")) and hasClickAction()).performScrollTo().performClick()
                onView(isAssignableFrom(DatePicker::class.java)).perform(object : ViewAction {
                    override fun getConstraints() = isAssignableFrom(DatePicker::class.java)
                    override fun getDescription() = "Select memory date " + date
                    override fun perform(uiController: UiController, view: View) {
                        (view as DatePicker).updateDate(date.year, date.monthValue - 1, date.dayOfMonth)
                    }
                })
                onView(withId(android.R.id.button1)).perform(clickView())
                replace("기억할 이야기", "아이와 같이 본 달")
                tapEnabled("즐거워요")
                tapBack()
                tapEnabled("계속 작성")
                tapEnabled("기억 저장하기")
                waitScreen("RC-02")
                val record = runBlocking { family.get("${family.familyPath}/activities?kind=memory").getJSONArray("items").rows().single() }
                assertEquals("어제의 달", record.getString("title"))
                assertEquals(date, java.time.Instant.parse(record.getString("happenedAt")).atZone(korea).toLocalDate())
                assertEquals("아이와 같이 본 달", record.getString("memo"))
                tapBack()
                waitScreen("RC-01")
                tapEnabled("한 주의 기록 모아보기")
                waitFor("전체 가족 기록")
                waitScreen("RC-04")
                tapEnabled("이전 주")
                waitFor("다음 주")
                tapEnabled("활동 기록 보기")
                waitScreen("RC-01")
                openTab("마이")
                waitScreen("MY-01")
                tapEnabled("내 프로필")
                waitScreen("MY-03")
                replace("닉네임", "달빛보호자")
                replace("가족 안 호칭", "보호자")
                tapEnabled("프로필 저장")
                waitFor("달빛보호자")
                tapEnabled("앱 설정")
                waitScreen("MY-02")
                val ai = compose.onNode(hasText("AI 가족 음성 사용") and isToggleable())
                ai.performScrollTo().performClick()
                assertFalse(DeviceVoiceSetting(context, family.user).enabled)
                val before = runBlocking { owner.repo.load().me.settings }
                compose.onNode(hasText("알림 수신 희망") and isToggleable()).performScrollTo().performClick()
                tapEnabled("설정 저장")
                compose.waitUntil(60_000) {
                    compose.onAllNodes(hasText("설정 저장") and isNotEnabled()).fetchSemanticsNodes().isNotEmpty() &&
                        compose.onAllNodes(hasText("계정 탈퇴") and isEnabled()).fetchSemanticsNodes().isNotEmpty()
                }
                assertEquals(!before.notifications, runBlocking { owner.repo.load().me.settings.notifications })
                tapEnabled("계정 탈퇴")
                waitScreen("MY-04")
                compose.onNodeWithText("계정 탈퇴 요청").assertIsNotEnabled()
                tapEnabled("계속 함께할게요")
                waitScreen("MY-02")
                tapBack()
                tapEnabled("찜 목록")
                waitScreen("MY-05")
                tapEnabled("장소")
                waitFor(place.getString("title"))
                tapEnabled(place.getString("title"))
                waitScreen("OT-03")
                compose.onNodeWithTag("outing_back").performClick()
                waitScreen("MY-05")
                tapEnabled("찜 해제")
                tapEnabled("되돌리기")
                waitFor(place.getString("title"))
            }
            runBlocking { family.sharedPlaces.list() }
            assertEquals(placeId, family.sharedPlaces.items!!.single().getString("id"))
        } finally {
            try { runBlocking { owner.cleanup() } } finally { vault.clear() }
        }
    }

    private fun waitScreen(id: String) {
        compose.waitUntil(60_000) { compose.onAllNodesWithTag("screen_$id").fetchSemanticsNodes().isNotEmpty() }
        if (InstrumentationRegistry.getArguments().getString("captureRecordMy") == "true") {
            java.io.File(context.filesDir, "qa-$id.png").outputStream().use { out ->
                compose.onNodeWithTag("screen_$id").captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, out)
            }
        }
    }

    @Test fun localPublicReviewWithSeparateImageConsent() {
        assumeTrue(InstrumentationRegistry.getArguments().getString("localCommunityFixture") == "true")
        check(URI(HOSTED_API_BASE).host == "localhost")
        val owner = DeploymentAccount()
        val reader = DeploymentAccount()
        runBlocking { owner.register() }
        try {
            val f = workspace(owner)
            val outing = f.outings
            outing.community()
            assertTrue(outing.policy == true)
            val published = runBlocking { f.get("places?limit=1").getJSONArray("items").getJSONObject(0) }
            outing.detail(published.getString("id"))
            outing.visit(true)
            f.changeEntry { it.copy(minutes = "2", reaction = "즐거워요", memo = "가족 전용 메모", area = "상도동") }
            outing.saveVisit()
            val png = ByteArrayOutputStream().use { out ->
                Bitmap.createBitmap(8, 8, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, out)
                out.toByteArray()
            }
            val key = requestKey()
            val photo = runBlocking { JSONObject(f.api.upload(f.family.family.id, key, "image", png)).getString("id") }
            runBlocking {
                assertEquals(photo, JSONObject(f.api.upload(f.family.family.id, key, "image", png)).getString("id"))
                assertTrue(f.api.audio(photo).isNotEmpty())
            }
            f.editor(true)
            f.save(json("memo" to "가족 전용 메모"), listOf(photo), emptyList(), requestKey())
            outing.draft()
            outing.previewDraft("산책 후기", "걷기 편한 길이에요", "상도동", listOf(photo))
            val review = outing.preview!!.getString("id")
            assertFalse(outing.preview!!.getJSONObject("publicPreview").toString().contains("가족 전용 메모"))
            assertEquals(1, outing.preview!!.getInt("selectedImageCount"))
            assertThrows(IllegalArgumentException::class.java) { outing.publish(true, false) }
            outing.publish(true, true)
            assertEquals("published", outing.preview!!.getString("state"))
            outing.community()
            assertTrue(outing.feed.items!!.any { it.getString("id") == review })
            outing.own(review)
            outing.editPreview()
            outing.change("산책 후기", "유모차로 걷기 편해요", "상도동", true)
            runBlocking { reader.register() }
            try {
                val guest = workspace(reader).outings
                guest.openReview(review)
                runBlocking { guest.refreshPublicReview(review) }
                val image = guest.publicReview!!.getJSONArray("images").getJSONObject(0).getString("id")
                runBlocking { assertTrue(reader.api.publicPhoto(image).isNotEmpty()) }
                guest.helpful(true)
                assertEquals(HelpfulReaction(true, 1), guest.reaction)
                val restored = workspace(reader).outings
                restored.openReview(review)
                runBlocking { restored.refreshPublicReview(review) }
                assertEquals(HelpfulReaction(true, 1), restored.reaction)
                restored.helpful(false)
                runBlocking { guest.refreshPublicReview(review) }
                assertEquals(HelpfulReaction(false, 0), guest.reaction)
                guest.report("other", "테스트 후 정리")
            } finally { runBlocking { reader.cleanup() } }
            outing.mine()
            assertTrue(outing.mine.items!!.any { it.getString("id") == review })
            outing.delete()
            f.detail(f.record!!.getString("id"))
            assertEquals("가족 전용 메모", f.record!!.getString("memo"))
        } finally { runBlocking { owner.cleanup() } }
    }
}
