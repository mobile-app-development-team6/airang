package com.airang.app.domain

import java.util.UUID

enum class Screen(val specId: String, val title: String, val nodeId: String) {
    HOME("HM-01", "홈", "155:426"), TOGETHER("HM-02", "함께하기", "155:550"),
    CONDITIONS("PL-01", "놀이 조건", "156:680"), RECOMMENDATIONS("PL-02", "함께 놀이", "156:780"),
    PLAY_DETAIL("PL-03", "놀이 상세", "156:852"), TIMER("PL-04", "놀이 진행", "156:932"),
    REFLECTION("PL-05", "놀이 기록", "156:995"), COMPLETE("PL-06", "놀이 기록 완료", "156:1089"),
    RECORDS("RC-01", "성장 기록", "162:1740"), RECORD_DETAIL("RC-02", "기록 상세", "162:1881"),
    MY("MY-01", "마이", "162:2139"),
    CONNECTION("ER-03", "연결 끊김 · 동기화 대기", "165:2226"),
    MEMORY("RC-03", "기억 작성 · 수정", "162:1953"), REPORT("RC-04", "주간 리포트", "162:2019"),
    SETTINGS("MY-02", "앱 설정", "162:2244"), PROFILE("MY-03", "내 프로필", "162:2315"),
    WITHDRAW("MY-04", "계정 탈퇴 확인", "162:2377"), FAVORITES("MY-05", "찜한 활동", "162:2436")
}

data class PlayConditions(
    val minutes: Int = 10,
    val mood: String = "보통",
    val space: String = "실내",
    val materials: Set<String> = setOf("종이컵", "블록", "신문지"),
    val age: Int = 4
)

data class Play(
    val id: String, val title: String, val description: String, val minutes: Int,
    val materialLabel: String, val requiredMaterials: Set<String>, val kind: String,
    val icon: String, val minAge: Int = 2, val maxAge: Int = 6, val space: String = "실내",
    val mood: String = "보통", val steps: List<String>, val tips: String
)

/** Monotonic clock: pausing, changing the wall clock and process death cannot add paused time. */
data class PlayTimer(
    val accumulatedMs: Long = 0,
    val runningSinceMs: Long? = null,
    val bootCount: Int = 0
) {
    val running: Boolean get() = runningSinceMs != null
    fun elapsed(now: Long): Long = accumulatedMs + (runningSinceMs?.let { (now - it).coerceAtLeast(0) } ?: 0)
    fun pause(now: Long) = copy(accumulatedMs = elapsed(now), runningSinceMs = null)
    fun resume(now: Long) = if (running) this else copy(runningSinceMs = now)
    fun checkpoint(now: Long) = copy(accumulatedMs = elapsed(now), runningSinceMs = if (running) now else null)
    fun recover(currentBoot: Int) = if (currentBoot == bootCount) this else copy(runningSinceMs = null, bootCount = currentBoot)
}

data class PlayDraft(
    val id: String = UUID.randomUUID().toString(), val playId: String,
    val createdAt: Long = System.currentTimeMillis(), val timer: PlayTimer,
    val step: Int = 0, val reaction: String = "", val minutesInput: String = "",
    val memo: String = "", val photoUri: String = "", val editing: Boolean = false,
    val finished: Boolean = false
) {
    val valid: Boolean get() = reaction in reactions && minutesInput.toIntOrNull() in 1..1440 && memo.length <= 200
    companion object { val reactions = listOf("즐거워요", "괜찮아요", "아쉬워요") }
}

internal fun activityDurationLabel(seconds: Long): String = when {
    seconds < 60 -> "${seconds}초"
    seconds % 60 == 0L -> "${seconds / 60}분"
    else -> "${seconds / 60}분 ${seconds % 60}초"
}

data class ActivityRecord(
    val id: String, val playId: String, val title: String, val createdAt: Long,
    val durationSeconds: Long, val reaction: String, val memo: String,
    val photoUri: String = "", val authorId: String = "mock-parent", val childName: String = "지우",
    val authorName: String = "아빠", val kind: String = "놀이",
    val placeId: String = "", val visitedOn: String = "", val strollerExperience: String = "", val voiceOwnerIds: Set<String> = emptySet()
) {
    val minutes: Long get() = (durationSeconds + 59) / 60
}

object PlayCatalog {
    val all = listOf(
        Play("cups", "종이컵 마음 탑", "컵을 하나씩 쌓으며\n오늘의 기분을 나눠요.", 10, "종이컵 6개", setOf("종이컵"), "마음", "play", minAge = 4,
            steps = listOf("오늘의 기분을 한 가지씩 말해요.", "이야기하며 종이컵을 쌓아봐요.", "마음 탑을 보며 서로 안아줘요."), tips = "대답을 재촉하지 않고, 먼저 자신의 기분을 이야기해보세요."),
        Play("mirror", "거울처럼 따라 해요", "표정과 몸짓으로 마음을 나눠요", 5, "준비물 없음", emptySet(), "몸짓", "smile", mood = "활발",
            steps = listOf("서로 마주 앉아 눈을 맞춰요.", "아이가 짓는 표정과 몸짓을 따라 해요.", "역할을 바꾸고 서로 웃어줘요."), tips = "잘 따라 하는 것보다 아이의 작은 움직임을 함께 즐겨주세요."),
        Play("story", "우리만의 이야기 한 줄", "한 문장씩 이어서 이야기를 만들어요", 10, "준비물 없음", emptySet(), "이야기", "book", mood = "차분",
            steps = listOf("좋아하는 동물을 하나 골라요.", "한 문장씩 번갈아 이야기를 이어가요.", "이야기 속 친구에게 인사해요."), tips = "엉뚱한 이야기여도 괜찮아요. 아이가 떠올린 내용을 그대로 받아주세요."),
        Play("blocks", "우리 동네 만들기", "블록으로 함께 살고 싶은 동네를 만들어요", 20, "블록", setOf("블록"), "만들기", "play",
            steps = listOf("어떤 집을 만들지 함께 정해요.", "번갈아 블록을 놓으며 집을 만들어요.", "완성한 동네를 서로 소개해요."), tips = "정답이 없는 놀이예요. 아이의 선택을 따라가 주세요."),
        Play("nature", "나뭇잎 색깔 산책", "주변의 색을 찾아 함께 걸어요", 20, "준비물 없음", emptySet(), "탐색", "pin", space = "실외",
            steps = listOf("안전한 산책길을 함께 골라요.", "같은 색 나뭇잎을 눈으로 찾아봐요.", "오늘 가장 좋았던 색을 이야기해요."), tips = "보호자와 손을 잡고 걸어요. 모르는 열매나 식물은 만지지 않아요.")
    )
    fun find(id: String?) = all.find { it.id == id }
}
