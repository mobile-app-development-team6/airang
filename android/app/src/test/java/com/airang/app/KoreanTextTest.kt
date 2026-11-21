package com.airang.app

import com.airang.app.domain.objectParticle
import com.airang.app.domain.withObjectParticle
import org.junit.Assert.assertEquals
import org.junit.Test

class KoreanTextTest {
    @Test fun nameWithoutFinalConsonantTakesReul() {
        assertEquals("물티슈를", "물티슈".withObjectParticle())
        assertEquals("종이를", " 종이 ".withObjectParticle())
    }

    @Test fun nameWithFinalConsonantTakesEul() {
        assertEquals("색연필을", "색연필".withObjectParticle())
        assertEquals("풍선을", "풍선".withObjectParticle())
    }

    @Test fun digitsFollowHowTheyAreRead() {
        assertEquals("을", objectParticle("블록 3"))
        assertEquals("를", objectParticle("블록 2"))
    }

    @Test fun undecidableEndingShowsBothForms() {
        assertEquals("을(를)", objectParticle("LEGO"))
        assertEquals("을(를)", objectParticle(""))
    }
}
