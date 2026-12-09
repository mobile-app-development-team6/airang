package com.airang.app.hosted

import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HostedMessagesTest {
    private fun message(status: Int, code: String) = errorText(ApiError(status, code))

    @Test fun serverRefusalsAreExplainedByTheirCauseNotByTheirStatus() {
        val conflict = message(409, "SOMETHING_ELSE")
        val badInput = message(400, "SOMETHING_ELSE")
        val missing = message(404, "SOMETHING_ELSE")
        // Each of these used to fall through to the generic text of its status code.
        assertTrue("저장 공간" in message(409, "MEDIA_QUOTA"))
        assertNotEquals(conflict, message(409, "MEDIA_QUOTA"))
        assertTrue("태어나기 전" in message(400, "ACTIVITY_BEFORE_BIRTH"))
        assertNotEquals(badInput, message(400, "ACTIVITY_BEFORE_BIRTH"))
        assertNotEquals(badInput, message(400, "INVALID_ACTIVITY_TIME"))
        for (code in listOf("MEDIA_NOT_FOUND", "VOICE_NOT_FOUND", "STORY_JOB_NOT_FOUND", "CHILD_NOT_FOUND"))
            assertNotEquals(code, missing, message(404, code))
        for (code in listOf("SESSION_COMPLETED", "STORY_JOB_INVALIDATED", "FAMILY_MEMBER_LIMIT"))
            assertNotEquals(code, conflict, message(409, code))
        // A missing resource is no longer described as a family or invite problem.
        assertFalse("초대" in missing)
        assertTrue("초대" in message(404, "FAMILY_NOT_FOUND"))
    }

    @Test fun refusedReviewTextSaysWhatToTakeOut() {
        val text = message(400, "PUBLIC_TEXT_PRIVACY")
        assertNotEquals(message(400, "SOMETHING_ELSE"), text)
        for (part in listOf("이름", "5살", "링크", "날짜", "상도동")) assertTrue(part, part in text)
        assertNotEquals(message(409, "SOMETHING_ELSE"), message(409, "PUBLIC_REVIEW_QUOTA"))
        assertNotEquals(message(404, "SOMETHING_ELSE"), message(404, "RESOURCE_NOT_FOUND"))
        assertNotEquals(message(409, "SOMETHING_ELSE"), message(409, "READING_NOT_FINISHED"))
    }

    @Test fun spentGoogleAttemptsAskToStartAgainInsteadOfToRetry() {
        val restart = message(401, "GOOGLE_RESTART_REQUIRED")
        assertEquals("Google 인증을 다시 시작해주세요.", restart)
        // Both used to fall through to "try again", which cannot work for an attempt that is already spent.
        assertEquals(restart, message(400, "GOOGLE_PKCE_INVALID"))
        assertEquals(restart, message(409, "GOOGLE_BROWSER_CODE_USED"))
        assertEquals(restart, message(500, "GOOGLE_BROWSER_CODE_USED"))
        assertFalse("서버" in message(404, "GOOGLE_BROWSER_API_UNAVAILABLE"))
    }

    @Test fun travelLimitReadsTheSameInThePickerAndInTheResultHeader() {
        assertEquals("30분", com.airang.app.domain.travelLimitLabel(30))
        assertEquals("1시간", com.airang.app.domain.travelLimitLabel(60))
        assertEquals("90분", com.airang.app.domain.travelLimitLabel(90))
    }

    @Test fun aPlaceAtTheStartingPointIsNotShownAsZeroMinutes() {
        assertEquals("출발지 바로 근처", com.airang.app.domain.travelTimeLabel("도보", 0))
        assertEquals("도보 약 1분", com.airang.app.domain.travelTimeLabel("도보", 1))
        assertEquals("대중교통 약 43분", com.airang.app.domain.travelTimeLabel("대중교통", 43))
    }

    @Test fun serverTimesAreShownInSeoulTime() {
        assertEquals("2026.11.24 14:12 (서울)", seoulTime("2026-11-24T05:12:33.123Z"))
        assertEquals("not a time", seoulTime("not a time"))
    }

    @Test fun onlyAFailedConnectionIsAnnouncedAsOne() {
        assertEquals("잠시 연결이 어려워요", errorTitle(errorText(IOException("offline"))))
        assertEquals("불러오지 못했어요", errorTitle(message(403, "OWNER_REQUIRED")))
        assertEquals("불러오지 못했어요", errorTitle(message(404, "ACTIVITY_NOT_FOUND")))
    }

    @Test fun usedUpRetriesPointToANewJobInsteadOfADeadEnd() {
        assertTrue("새로 준비" in message(409, "RETRY_LIMIT"))
    }

    @Test fun recordingWithoutSpeechNeedsANewSampleLikeAShortOne() {
        assertTrue(StoryWav.needsNewSample("SAMPLE_NOT_SPEECH"))
        assertTrue(StoryWav.needsNewSample("SAMPLE_TOO_SHORT"))
        assertFalse(StoryWav.needsNewSample("UNAVAILABLE"))
        assertFalse(StoryWav.needsNewSample(null))
        assertEquals(StoryWav.notSpeechHint, StoryWav.voiceFailureHint("SAMPLE_NOT_SPEECH"))
        assertEquals(StoryWav.notSpeechHint, message(400, "SAMPLE_NOT_SPEECH"))
        assertTrue("말소리" in StoryWav.notSpeechHint)
        // Until the server passes the new code through, the old generic handling stays.
        assertEquals("등록에 실패했어요. 상태를 확인하거나 다시 시도해 주세요.", StoryWav.voiceFailureHint("INVALID_REQUEST"))
    }

    @Test fun voiceConsentNamesTheProcessorTheStorageAndTheWayOut() {
        val text = voiceDataLines.joinToString(" ")
        assertTrue("ElevenLabs(미국)" in text)
        assertTrue("AIRANG 서버" in text)
        assertTrue("삭제하거나 탈퇴할 때까지" in text)
        assertTrue("목소리 등록 삭제" in text)
        assertTrue("문장의 글" in text)
    }

    @Test fun sharedInviteSaysWhatItIsAndThePastedMessageYieldsTheToken() {
        val token = "A".repeat(20) + "_-" + "b".repeat(21)
        assertEquals(43, token.length)
        val shared = inviteMessage("owner", "2026.11.24 10:00", token)
        assertTrue("가족 관리자" in shared)
        assertTrue("2026.11.24 10:00" in shared)
        assertTrue(shared.endsWith(token))
        assertTrue("가족 구성원" in inviteMessage("member", "2026.11.24 10:00", token))
        assertEquals(token, inviteTokenFrom(shared))
        assertEquals(token, inviteTokenFrom("  $token\n"))
        // Typing in progress is left alone, as is text that holds two different tokens.
        assertEquals("abc", inviteTokenFrom("abc"))
        val other = "c".repeat(43)
        assertEquals("$token $other".take(80), inviteTokenFrom("$token $other"))
    }

    @Test fun displayHelpersReadLikeTheRestOfTheApp() {
        assertEquals("2022년 11월 22일생", birthLabel("2022-11-22"))
        assertEquals("미정", birthLabel("미정"))
        val today = java.time.LocalDate.of(2026, 11, 23)
        assertEquals("AIRANG 자체 조사 · 11월 18일", placeSourceLabel("AIRANG Dongjak research 2026-11-18", today))
        assertEquals("AIRANG 자체 조사 · 2026년 11월 18일", placeSourceLabel("AIRANG Dongjak research 2026-11-18", today.plusYears(1)))
        assertEquals("동작구청", placeSourceLabel("동작구청"))
        assertNull(placeSourceLabel(null))
        assertTrue("되돌릴 수 없어요" in confirmDetail("준비물 삭제"))
        assertTrue("더 볼 수 없어요" in confirmDetail("가족에서 제외"))
        assertTrue("다시 로그인" in confirmDetail("로그아웃"))
    }

    @Test fun activityCannotBeDatedBeforeTheChildWasBorn() {
        val family = FamilyDetails(Family("f", "가족", true), emptyList(),
            listOf(Child("c", "아이", "2022-11-22"), Child("broken", "아이2", "unknown")), emptyList())
        assertEquals(java.time.LocalDate.of(2022, 11, 22), birthOf(family, "c"))
        assertNull(birthOf(family, "broken"))
        assertNull(birthOf(family, "missing"))
    }
}
