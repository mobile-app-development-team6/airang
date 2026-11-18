package com.airang.app.domain

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit

interface SentenceAudioProvider {
    suspend fun prepare(book: StoryBook, sentence: StorySentence, choice: VoiceChoice, speed: Float, cacheKey: String): String
    fun exists(file: String): Boolean
}
interface FamilyVoiceProvider {
    suspend fun prepare(requestId: String, sample: RecordedClip)
    suspend fun delete(requestId: String)
}

/** First page first; at most three in flight. Exhausted failures require an explicit fallback choice. */
class StoryPreparation(private val provider: SentenceAudioProvider, private val allowAI: () -> Boolean = { true }) {
    suspend fun run(book: StoryBook, session: ReadingSession, onUpdate: suspend (String, PreparedSentence) -> Unit) = coroutineScope {
        val limit = Semaphore(3)
        suspend fun prepare(line: StorySentence) = limit.withPermit {
            val choice = session.casting.getValue(line.role)
            val key = StoryRules.cacheKey(book, line, choice, session.speed)
            val previous = session.prepared[line.id]?.takeIf { it.cacheKey == key }
            if (previous != null && provider.exists(previous.file)) return@withPermit
            if (choice.kind == VoiceKind.FAMILY && !allowAI()) {
                onUpdate(line.id, PreparedSentence(key, error = "새 AI 음성을 만들려면 연결 상태와 앱의 AI 가족 음성 설정을 확인해주세요."))
                return@withPermit
            }
            var attempts = previous?.attempts ?: 0
            while (attempts < 3) {
                attempts++
                try {
                    val file = provider.prepare(book, line, choice, session.speed, key)
                    check(provider.exists(file)) { "재생할 파일을 찾지 못했어요." }
                    onUpdate(line.id, PreparedSentence(key, file, attempts, voiceOwnerId = if (choice.kind == VoiceKind.FAMILY) choice.ownerId else ""))
                    return@withPermit
                } catch (e: CancellationException) { throw e }
                catch (e: Exception) { onUpdate(line.id, PreparedSentence(key, attempts = attempts, error = e.message ?: "문장을 준비하지 못했어요.")) }
            }
        }
        book.sentences.filter { it.page == 0 }.map { async { prepare(it) } }.awaitAll()
        book.sentences.filter { it.page != 0 }.map { async { prepare(it) } }.awaitAll()
    }
}
