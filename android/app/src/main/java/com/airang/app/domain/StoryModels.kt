package com.airang.app.domain

import java.security.MessageDigest
import java.util.UUID

enum class StoryScreen(val specId: String, val title: String, val nodeId: String) {
    SHELF("BK-01", "동화 책장", "156:1265"), DETAIL("BK-02", "동화 상세", "156:1409"),
    CAST("BK-03", "가족 캐스팅", "156:1479"), CHOICE("BK-04", "목소리 선택", "156:1611"),
    PREPARE("BK-05", "동화 준비 중", "156:1760"), PLAYER("BK-07", "동화 듣기", "156:1849"),
    SETTINGS("BK-08", "읽기 설정", "156:1925"), COMPLETE("BK-09", "동화 듣기 완료", "156:1995"),
    LINES("DR-01", "내 문장 직접 읽기", "156:2061"), LINE_RECORD("DR-02", "문장 녹음", "156:2184"),
    CONSENT("VC-01", "목소리 사용 동의", "157:1311"), VOICE_RECORD("VC-02", "목소리 녹음", "157:1378"),
    REVIEW("VC-03", "녹음 확인", "157:1448"), VOICE_PREPARE("VC-04", "목소리 준비 중", "157:1523"),
    VOICE("VC-05", "내 목소리", "157:1609"), DELETE("VC-06", "목소리 삭제 확인", "157:1685")
}

data class StoryRole(val id: String, val name: String)
data class StorySentence(val id: String, val page: Int, val role: String, val text: String)
data class StoryBook(val id: String, val title: String, val description: String, val minAge: Int,
    val roles: List<StoryRole>, val sentences: List<StorySentence>, val version: Int = 1) {
    val pages get() = sentences.maxOf { it.page } + 1
    val source = "AIRANG 로컬 데모용 창작 예문 · 정식 콘텐츠 아님"
}

/** Replace through StoryCatalogProvider when the team's twenty approved books arrive. */
interface StoryCatalogProvider { suspend fun books(): List<StoryBook> }
object DemoStoryCatalog : StoryCatalogProvider {
    private val roles = listOf(StoryRole("narrator", "내레이터"), StoryRole("moon", "달님"), StoryRole("star", "별님"))
    val all = listOf(
        StoryBook("moon", "달님 이야기", "달님과 작은 별이 서로의 마음을 나누는\n짧고 포근한 이야기예요.", 2, roles, listOf(
            StorySentence("moon-1", 0, "narrator", "조용한 밤, 달님이 작은 별을 만났어요."),
            StorySentence("moon-2", 0, "moon", "오늘도 함께해서 반가워."),
            StorySentence("moon-3", 1, "star", "네가 있어 밤이 밝아."),
            StorySentence("moon-4", 1, "moon", "작은 빛도 함께 모이면 따뜻해."),
            StorySentence("moon-5", 2, "star", "우리 내일도 만나자."),
            StorySentence("moon-6", 2, "narrator", "달님과 별은 서로에게 다정한 인사를 건넸어요."))),
        StoryBook("rabbit", "토끼의 작은 걸음", "서두르지 않아도 괜찮아요.\n친구와 보폭을 맞추며 걸어요.", 4, roles, listOf(
            StorySentence("rabbit-1", 0, "narrator", "토끼가 친구와 함께 숲길을 걸었어요."),
            StorySentence("rabbit-2", 0, "moon", "천천히 가도 괜찮아."),
            StorySentence("rabbit-3", 1, "star", "함께 걸으니 더 즐거워."),
            StorySentence("rabbit-4", 1, "narrator", "친구들은 작은 꽃을 보며 잠시 쉬었어요."))),
        StoryBook("little-star", "작은 별 여행", "작은 별이 좋아하는 것을 찾아\n한 걸음씩 여행을 떠나요.", 3, roles, listOf(
            StorySentence("little-star-1", 0, "narrator", "작은 별이 새로운 길로 여행을 떠났어요."),
            StorySentence("little-star-2", 0, "moon", "오늘은 어떤 마음이니?"),
            StorySentence("little-star-3", 1, "star", "조금 떨리지만 함께라서 좋아."),
            StorySentence("little-star-4", 1, "narrator", "서로 손을 잡자 마음이 따뜻해졌어요.")))
    )
    override suspend fun books() = all
}

enum class VoiceKind { BASIC, FAMILY, DIRECT }
data class VoiceChoice(val kind: VoiceKind = VoiceKind.BASIC, val ownerId: String = "", val version: String = "basic-v1") {
    val key get() = "${kind.name}:$ownerId:$version"
}
enum class VoiceJobState { NONE, QUEUED, PROCESSING, READY, FAILED, DELETING }
data class RecordedClip(val file: String, val durationMs: Long, val peak: Int, val waveform: List<Int> = emptyList()) {
    fun issue(minMs: Long) = when {
        durationMs < minMs -> "${minMs / 1000}초 이상 읽어주세요."
        peak < 300 -> "소리가 너무 작아요. 마이크 가까이에서 다시 녹음해주세요."
        else -> null
    }
}
data class VoiceProfile(val ownerId: String, val current: RecordedClip? = null, val version: String = "",
    val draft: RecordedClip? = null, val jobId: String = "", val status: VoiceJobState = VoiceJobState.NONE,
    val consentAt: Long = 0, val consentVersion: String = "", val registeredAt: Long = 0, val error: String? = null,
    val ownedFiles: Set<String> = emptySet()) {
    val selectable get() = current != null && status != VoiceJobState.DELETING
}
data class PreparedSentence(val cacheKey: String, val file: String = "", val attempts: Int = 0,
    val error: String? = null, val fallback: Boolean = false, val voiceOwnerId: String = "")
data class ReadingSession(val id: String = UUID.randomUUID().toString(), val bookId: String,
    val casting: Map<String, VoiceChoice> = emptyMap(), val prepared: Map<String, PreparedSentence> = emptyMap(),
    val jobId: String = "", val preparing: Boolean = false, val position: Int = 0, val offsetMs: Int = 0,
    val elapsedMs: Long = 0, val complete: Boolean = false, val saved: Boolean = false,
    val speed: Float = 1f, val autoPage: Boolean = true, val highlight: Boolean = true,
    val childName: String = "", val startedAt: Long = System.currentTimeMillis(), val lastCasting: Map<String, VoiceChoice> = emptyMap())
data class ReaderLibrary(val selectedBook: String = "moon", val filter: String = "전체", val favorites: Set<String> = emptySet(),
    val readings: Map<String, ReadingSession> = emptyMap(), val directDraft: RecordedClip? = null, val draftSentence: String = "",
    val screen: StoryScreen? = null, val selectedRole: String = "", val selectedLine: String = "", val voiceReturn: StoryScreen? = null,
    val linesReturn: StoryScreen = StoryScreen.DETAIL, val lastPlayedBook: String = "")
data class StoryLibrary(val voices: Map<String, VoiceProfile> = emptyMap(), val readers: Map<String, ReaderLibrary> = emptyMap(),
    val recordings: Map<String, RecordedClip> = emptyMap())

object StoryRules {
    fun directKey(owner: String, book: String, sentence: String) = "$owner/$book/$sentence"
    fun cacheKey(book: StoryBook, sentence: StorySentence, voice: VoiceChoice, speed: Float): String =
        MessageDigest.getInstance("SHA-256").digest("${book.id}:${book.version}:${sentence.id}:${sentence.text}:${voice.key}:$speed".toByteArray())
            .joinToString("") { "%02x".format(it) }
    fun valid(choice: VoiceChoice, library: StoryLibrary, members: Set<String>): Boolean = when (choice.kind) {
        VoiceKind.BASIC -> true
        VoiceKind.DIRECT -> choice.ownerId in members
        VoiceKind.FAMILY -> choice.ownerId in members && library.voices[choice.ownerId]?.let { it.selectable && it.version == choice.version } == true
    }
    fun allCast(book: StoryBook, session: ReadingSession, library: StoryLibrary, members: Set<String>) =
        book.roles.all { session.casting[it.id]?.let { v -> valid(v, library, members) } == true }
    fun complete(session: ReadingSession, book: StoryBook, endedPosition: Int): ReadingSession =
        if (endedPosition == book.sentences.lastIndex && session.position == endedPosition) session.copy(complete = true, offsetMs = 0) else session
    fun record(session: ReadingSession, book: StoryBook, actor: String, author: String, casting: String): ActivityRecord {
        check(session.complete) { "마지막 문장을 끝까지 들은 뒤 저장할 수 있어요." }
        return ActivityRecord(session.id, book.id, book.title, session.startedAt, session.elapsedMs / 1000,
            "즐거워요", "가족 캐스팅: $casting", authorId = actor, childName = session.childName, authorName = author, kind = "동화",
            voiceOwnerIds = book.sentences.mapNotNull { line ->
                val prepared = session.prepared[line.id]
                val voice = session.casting[line.role]
                voice?.ownerId?.takeIf { it.isNotBlank() && voice.kind != VoiceKind.BASIC && prepared?.file?.isNotBlank() == true && !prepared.fallback }
            }.toSet())
    }
}
