package com.airang.app

import com.airang.app.domain.*
import org.junit.Assert.*
import org.junit.Test

class PlayTimerTest {
    @Test fun pausedIntervalsAreExcludedAcrossMultipleResumes() {
        var timer = PlayTimer(bootCount = 7).resume(1_000)
        assertEquals(4_000, timer.elapsed(5_000))
        timer = timer.pause(5_000)
        assertEquals(4_000, timer.elapsed(90_000))
        timer = timer.resume(90_000).resume(95_000)
        assertEquals(9_000, timer.elapsed(95_000))
        timer = timer.pause(96_000).pause(99_000)
        assertEquals(10_000, timer.elapsed(120_000))
    }
    @Test fun processRestoreIncludesBackgroundTimeOnSameBoot() {
        val persisted = PlayTimer(bootCount = 7).resume(1_000).checkpoint(4_000)
        assertEquals(11_000, persisted.recover(7).elapsed(12_000))
    }
    @Test fun rebootRestoresLastCheckpointPaused() {
        val persisted = PlayTimer(bootCount = 7).resume(1_000).checkpoint(4_000)
        val recovered = persisted.recover(8)
        assertFalse(recovered.running)
        assertEquals(3_000, recovered.elapsed(50))
    }
    @Test fun reactionAndSensibleDurationAreRequired() {
        val draft = PlayDraft(playId = "cups", timer = PlayTimer())
        assertFalse(draft.copy(minutesInput = "10").valid)
        assertFalse(draft.copy(minutesInput = "0", reaction = "즐거워요").valid)
        assertFalse(draft.copy(minutesInput = "1441", reaction = "즐거워요").valid)
        assertTrue(draft.copy(minutesInput = "10", reaction = "즐거워요").valid)
    }
}
