package com.airang.app.data

import com.airang.app.domain.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

interface StoryStorage { suspend fun read(): StoryLibrary; suspend fun write(value: StoryLibrary) }
interface StoryRepository {
    suspend fun load(): StoryLibrary
    suspend fun reader(update: (ReaderLibrary) -> ReaderLibrary): StoryLibrary
    suspend fun voice(update: (VoiceProfile) -> VoiceProfile): StoryLibrary
    suspend fun recording(book: StoryBook, sentence: StorySentence, clip: RecordedClip): StoryLibrary
    suspend fun finishVoiceDeletion(): StoryLibrary
}

/** One lock across instances: account switches and two features cannot overwrite each other's data. */
class MockStoryRepository(private val storage: StoryStorage, private val actor: String) : StoryRepository {
    companion object { private val lock = Mutex() }
    override suspend fun load() = lock.withLock { storage.read() }
    private suspend fun update(transform: (StoryLibrary) -> StoryLibrary) = lock.withLock {
        transform(storage.read()).also { storage.write(it) }
    }
    override suspend fun reader(update: (ReaderLibrary) -> ReaderLibrary) = update { library ->
        val edited = update(library.readers[actor] ?: ReaderLibrary())
        val owned = edited.readings.values.flatMap { it.prepared.values }.filter { it.voiceOwnerId.isNotEmpty() && it.file.isNotBlank() }.groupBy { it.voiceOwnerId }
        library.copy(readers = library.readers + (actor to edited), voices = library.voices.mapValues { (owner, profile) ->
            profile.copy(ownedFiles = profile.ownedFiles + owned[owner].orEmpty().map { it.file })
        })
    }
    override suspend fun voice(update: (VoiceProfile) -> VoiceProfile) = update { library ->
        val old = library.voices[actor] ?: VoiceProfile(actor)
        val edited = update(old)
        val profile = edited.copy(ownedFiles = old.ownedFiles + listOfNotNull(old.current?.file, old.draft?.file, edited.current?.file, edited.draft?.file))
        check(profile.ownerId == actor) { "내 목소리만 관리할 수 있어요." }
        val next = library.copy(voices = library.voices + (actor to profile))
        if (profile.version == old.version) next else invalidateFamilyVoice(next)
    }
    override suspend fun recording(book: StoryBook, sentence: StorySentence, clip: RecordedClip) = update { library ->
        val session = library.readers[actor]?.readings?.get(book.id)
        val choice = session?.casting?.get(sentence.role)
        check(choice?.ownerId == actor && choice.kind == VoiceKind.DIRECT) { "내가 직접 읽기로 맡은 문장만 녹음할 수 있어요." }
        library.copy(recordings = library.recordings + (StoryRules.directKey(actor, book.id, sentence.id) to clip),
            readers = library.readers.mapValues { (_, reader) -> reader.copy(readings = reader.readings.mapValues { (_, reading) ->
                if (reading.bookId == book.id && reading.casting[sentence.role]?.let { it.kind == VoiceKind.DIRECT && it.ownerId == actor } == true)
                    reading.copy(prepared = emptyMap(), preparing = false, jobId = "") else reading
            }) })
    }
    override suspend fun finishVoiceDeletion() = update { library ->
        check(library.voices[actor]?.status == VoiceJobState.DELETING)
        invalidateFamilyVoice(library.copy(voices = library.voices - actor))
    }
    private fun invalidateFamilyVoice(library: StoryLibrary) = library.copy(readers = library.readers.mapValues { (_, reader) ->
            reader.copy(readings = reader.readings.mapValues { (_, session) ->
                val affected = session.casting.values.any { it.ownerId == actor && it.kind == VoiceKind.FAMILY }
                if (!affected) session else session.copy(casting = session.casting.filterValues { it.ownerId != actor || it.kind != VoiceKind.FAMILY },
                    prepared = emptyMap(), preparing = false, jobId = "")
            })
        })
}

class UnconfiguredStoryRepository : StoryRepository {
    private fun missing(): Nothing = error("실제 동화·목소리 서비스가 설정되지 않았어요.")
    override suspend fun load(): StoryLibrary = missing()
    override suspend fun reader(update: (ReaderLibrary) -> ReaderLibrary): StoryLibrary = missing()
    override suspend fun voice(update: (VoiceProfile) -> VoiceProfile): StoryLibrary = missing()
    override suspend fun recording(book: StoryBook, sentence: StorySentence, clip: RecordedClip): StoryLibrary = missing()
    override suspend fun finishVoiceDeletion(): StoryLibrary = missing()
}
