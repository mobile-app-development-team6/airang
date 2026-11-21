package com.airang.app.hosted

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class MemoryDurationTest {
    @Test fun minuteAndSecondInputsPreserveTheWholeServerRange() {
        for (seconds in 1..86400) {
            assertEquals(seconds, memoryDurationSeconds((seconds / 60).toString(), (seconds % 60).toString()))
        }
        assertEquals(1, memoryDurationSeconds("", "1"))
        assertEquals(60, memoryDurationSeconds("1", ""))
        assertEquals(86400, memoryDurationSeconds("1440", ""))
    }

    @Test fun invalidOrEmptyDurationsCannotBeSaved() {
        for ((minutes, seconds) in listOf("" to "", "0" to "0", "0" to "60", "1440" to "1", "1441" to "", "a" to "1")) {
            assertNull(memoryDurationSeconds(minutes, seconds))
        }
    }
}
