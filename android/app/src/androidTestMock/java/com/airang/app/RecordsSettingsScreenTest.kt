package com.airang.app

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import com.airang.app.data.*
import com.airang.app.domain.*
import kotlinx.coroutines.runBlocking
import org.junit.*
import org.junit.Assert.*

class RecordsSettingsScreenTest {
    @get:Rule val compose = createComposeRule()
    private lateinit var fixture: IdentityFixture
    @Before fun start() {
        fixture = IdentityFixture(compose, legacy = true)
        fixture.mount(withOutings = true)
        fixture.screen("HM-01")
    }
    @After fun close() = fixture.close()
    private fun back() = compose.onNodeWithTag("back").performClick()
    private fun tab(name: String) = compose.onNodeWithTag("tab_$name").performClick()
    private fun fixed(text: String) = compose.onNodeWithText(text).performClick()

    private fun saveRecord(kind: String, title: String) {
        val user = checkNotNull(fixture.model.state.value.data.account).id
        val record = ActivityRecord(kind, "", title, System.currentTimeMillis(), 600, "즐거워요", "$title 메모", authorId = user, kind = kind)
        runBlocking { checkNotNull(fixture.play).repository.save(record) }
    }

    private fun openFamilyOutingRecords() {
        fixture.click("주말 나들이")
        fixture.screen("OT-01")
        fixture.click("다른 부모들의 나들이 보기")
        fixture.screen("CM-01")
        fixture.click("강남구")
        fixture.text("우리 가족 나들이 기록 보기")
        fixture.click("우리 가족 나들이 기록 보기")
        fixture.screen("RC-01")
    }

    @Test fun outingFeedShowsOnlyFamilyVisitsFromMixedRecords() {
        saveRecord("놀이", "종이접기 기억")
        saveRecord("동화", "하늘 동화 완독")
        saveRecord("나들이", "가족 박물관 방문")
        tab("기록")
        fixture.text("종이접기 기억")
        fixture.text("하늘 동화 완독")
        tab("홈")
        fixture.screen("HM-01")
        openFamilyOutingRecords()
        fixture.text("가족 박물관 방문")
        compose.onNodeWithText("✓ 나들이").assertIsSelected()
        compose.onNodeWithText("종이접기 기억").assertDoesNotExist()
        compose.onNodeWithText("하늘 동화 완독").assertDoesNotExist()
        fixture.click("가족 박물관 방문")
        fixture.screen("RC-02")
        fixture.text("가족 박물관 방문 메모")
    }

    @Test fun emptyOutingRecordsLeadToOutingConditions() {
        saveRecord("놀이", "종이접기 기억")
        openFamilyOutingRecords()
        fixture.text("아직 나들이 기록이 없어요")
        compose.onNodeWithText("종이접기 기억").assertDoesNotExist()
        fixture.click("나들이 장소 찾기")
        fixture.screen("OT-01")
    }

    @Test fun legacyFavoritesMigrateOnceAndRemainScopedToFamily() {
        val family = fixture.prefix
        val storage = FamilyFavorites(fixture.application, family)
        try {
            storage.importLegacy(ActivityType.STORY, setOf("moon"))
            storage.importLegacy(ActivityType.OUTING, setOf("park"))
            storage.set(ActivityType.STORY, "moon", false)
            storage.set(ActivityType.PLAY, "cups", true, 500)
            val restored = FamilyFavorites(fixture.application, family)
            restored.importLegacy(ActivityType.STORY, setOf("moon"))
            assertEquals(listOf("cups", "park"), restored.entries.value.map { it.id })
            assertTrue(FamilyFavorites(fixture.application, "${family}_other").entries.value.isEmpty())
        } finally {
            fixture.application.deleteSharedPreferences("airang_favorites_$family")
            fixture.application.deleteSharedPreferences("airang_favorites_${family}_other")
        }
    }

    @Test fun memoryRetryEditAndWeeklyReport() {
        tab("기록")
        fixture.screen("RC-01")
        fixed("새로운 기억 남기기")
        fixture.screen("RC-03")
        fixture.input("제목", "같이 본 달")
        fixture.input("기억할 이야기", "달을 보며 웃었어요")
        fixture.hideKeyboard()
        back()
        fixed("계속 작성")
        compose.runOnIdle { fixture.play!!.simulate(Simulation.SAVE_ERROR) }
        fixed("기억 저장하기")
        fixture.text("저장하지 못했어요")
        fixed("기억 저장하기")
        fixture.screen("RC-02")
        fixture.click("기록 수정")
        fixture.input("제목", "달과 별")
        fixture.hideKeyboard()
        fixed("기억 저장하기")
        fixture.screen("RC-02")
        assertEquals(1, fixture.play!!.state.value.records.size)
        back()
        fixture.click("한 주의 기록 모아보기")
        fixture.screen("RC-04")
        fixture.text("1개")
        compose.onNodeWithText("다음 주").assertIsNotEnabled()
        fixture.click("이전 주")
        fixture.text("0개")
    }

    @Test fun profileSettingsWithdrawalAndFavoriteUndo() {
        tab("마이")
        fixture.click("내 프로필")
        fixture.screen("MY-03")
        compose.onNodeWithText("프로필 저장").assertIsNotEnabled()
        fixture.input("닉네임", "우리집보호자")
        fixture.hideKeyboard()
        fixed("프로필 저장")
        fixture.screen("MY-01")
        fixture.text("우리집보호자")
        fixture.click("앱 설정")
        fixture.screen("MY-02")
        fixture.click("계정 탈퇴")
        fixture.screen("MY-04")
        compose.onNodeWithText("계정 탈퇴 요청").assertIsNotEnabled()
        fixture.text("우리 가족의 유일한 관리자예요")
        fixture.click("계속 함께할게요")
        back()
        val store = fixture.play!!.favorites
        val original = store.entries.value.find { it.type == ActivityType.PLAY && it.id == "cups" }
        try {
            compose.runOnIdle { store.set(ActivityType.PLAY, "cups", true) }
            fixture.click("찜 목록")
            fixture.screen("MY-05")
            fixture.click("종이컵 마음 탑")
            fixture.screen("PL-03")
            compose.onNodeWithText("찜했어요").assertIsOn()
            fixture.click("찜했어요")
            compose.onNodeWithText("찜하기").assertIsOff()
            fixture.click("찜하기")
            compose.onNodeWithText("찜했어요").assertIsOn()
            back()
            fixture.screen("MY-05")
            fixture.click("찜 해제")
            fixture.click("되돌리기")
            fixture.text("종이컵 마음 탑")
        } finally {
            compose.runOnIdle { store.set(ActivityType.PLAY, "cups", original != null, original?.addedAt ?: 0) }
        }
    }
}
