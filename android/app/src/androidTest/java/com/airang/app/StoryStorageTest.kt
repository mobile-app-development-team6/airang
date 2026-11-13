package com.airang.app

import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.data.*
import com.airang.app.domain.*
import kotlinx.coroutines.runBlocking
import org.junit.Test
import org.junit.Assert.*
import java.util.UUID

class StoryStorageTest {
    private val context=InstrumentationRegistry.getInstrumentation().targetContext
    @Test fun persistenceRoundTripsJobsConsentRecordingsAndReadingSettings()=runBlocking {
        val name="issue64_storage_${UUID.randomUUID()}";val disk=LocalStoryStorage(context,name)
        val clip=RecordedClip("sample.m4a",6000,16000,listOf(300,500,900))
        val original=StoryLibrary(voices=mapOf("me" to VoiceProfile("me",clip,"v1",clip,"job",VoiceJobState.PROCESSING,100,"v1",200,null,setOf("sample.m4a"))),
            readers=mapOf("me" to ReaderLibrary(favorites=setOf("moon"),readings=mapOf("moon" to ReadingSession(bookId="moon",jobId="stable",preparing=true,
                position=2,elapsedMs=7000,speed=.8f,autoPage=false,highlight=false,childName="지우",casting=mapOf("moon" to VoiceChoice(VoiceKind.DIRECT,"me","v1")),
                prepared=mapOf("moon-1" to PreparedSentence("key","sample.m4a",3,fallback=true)))),directDraft=clip,draftSentence="moon-2")),recordings=mapOf("me/moon/moon-2" to clip))
        try { disk.write(original);assertEquals(original,LocalStoryStorage(context,name).read()) } finally { context.deleteSharedPreferences(name) }
    }
    @Test fun corruptStorageIsNotTreatedAsEmptyAndCannotBeOverwritten()=runBlocking {
        val name="issue64_corrupt_${UUID.randomUUID()}";val prefs=context.getSharedPreferences(name,0)
        try {
            prefs.edit().putString("library","broken-json").commit()
            val repo=MockStoryRepository(LocalStoryStorage(context,name),"me")
            assertTrue(runCatching { repo.load() }.isFailure);assertTrue(runCatching { repo.reader { it.copy(filter="찜한 동화") } }.isFailure)
            assertEquals("broken-json",prefs.getString("library",null))
        } finally { context.deleteSharedPreferences(name) }
    }
    @Test fun audioFilePathsCannotEscapeFamilyDirectory() {
        val files=StoryFiles(context,"issue64_files_${UUID.randomUUID()}")
        try { assertTrue(runCatching { files.file("../other.wav") }.isFailure);assertFalse(files.exists(""));assertTrue(files.file("sample.wav").parentFile==files.root) }
        finally { files.root.deleteRecursively() }
    }
}
