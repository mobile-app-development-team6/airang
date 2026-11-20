package com.airang.app.hosted

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class StoryWavTest {
    @Test fun acceptsAndNormalizesSupportedVoiceSamples() {
        for (rate in listOf(16000, 48000)) {
            val sample = StoryWav.encode(ByteArray(rate * 2 * 60), rate)
            assertArrayEquals(sample, StoryWav.validateVoice(sample))
        }
    }

    @Test fun rejectsShortAndStereoSamplesBeforeUpload() {
        val short = StoryWav.encode(ByteArray(StoryWav.rate * 2 * 59))
        assertEquals("목소리 등록용 파일은 60초 이상이어야 해요.",
            assertThrows(StoryWav.InvalidVoiceFile::class.java) { StoryWav.validateVoice(short) }.message)
        val stereo = StoryWav.encode(ByteArray(StoryWav.rate * 2 * 60)).also {
            it[22] = 2 // WAV channel count
        }
        assertThrows(StoryWav.InvalidVoiceFile::class.java) { StoryWav.validateVoice(stereo) }
    }
}
