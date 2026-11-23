package com.airang.app

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import com.airang.app.ui.AirangPalette
import com.airang.app.ui.DarkPalette
import com.airang.app.ui.LightPalette
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PaletteContrastTest {
    private fun contrast(a: Color, b: Color): Float {
        val (lighter, darker) = listOf(a.luminance(), b.luminance()).sortedDescending()
        return (lighter + .05f) / (darker + .05f)
    }

    // The two ends of each wash a text can sit on. Kept next to the palette values they repeat.
    private fun washes(palette: AirangPalette) = if (!palette.dark)
        listOf(Color(0xFFF4F0FB), Color(0xFFEAE0FD), Color(0xFFF7EDF8), Color(0xFFE7F5EF), Color(0xFFF3F8EF))
    else listOf(Color(0xFF1A1526), Color(0xFF2E2550), Color(0xFF3A2746), Color(0xFF1D3A30), Color(0xFF27382A))

    @Test fun bodyAndSmallTextReadOnEverySurfaceInBothThemes() {
        for (palette in listOf(LightPalette, DarkPalette)) {
            val name = if (palette.dark) "dark" else "light"
            val surfaces = listOf(palette.surface, palette.canvas, palette.soft) + washes(palette)
            for (text in listOf(palette.ink, palette.secondary, palette.muted, palette.primary)) {
                for (surface in surfaces) {
                    assertTrue("$name: $text on $surface is ${contrast(text, surface)}", contrast(text, surface) >= 4.5f)
                }
            }
            for (text in listOf(palette.green, palette.error)) {
                for (surface in listOf(palette.surface, palette.canvas)) {
                    assertTrue("$name: $text on $surface is ${contrast(text, surface)}", contrast(text, surface) >= 4.5f)
                }
            }
            // The label of a disabled button stays legible on its grey.
            assertTrue(contrast(palette.muted, palette.line) >= 4.5f)
        }
    }

    @Test fun theFilledButtonKeepsItsWhiteLabelReadable() {
        for (palette in listOf(LightPalette, DarkPalette)) {
            for (stop in listOf(Color(0xFF7757C9), Color(0xFF7150C7))) {
                assertTrue(contrast(palette.onPrimary, stop) >= 4.5f)
            }
        }
    }

    @Test fun theLightPaletteIsTheDesignedOne() {
        assertEquals(Color(0xFF6A4CBF), LightPalette.primary)
        assertEquals(Color(0xFF252331), LightPalette.ink)
        assertEquals(Color(0xFF625D70), LightPalette.secondary)
        assertEquals(Color(0xFF65616F), LightPalette.muted)
        assertEquals(Color(0xFFF7F7FA), LightPalette.canvas)
        assertEquals(Color.White, LightPalette.surface)
        assertEquals(LightPalette.canvas, LightPalette.topBar)
        assertEquals(Color(0xFFF0EBFD), LightPalette.soft)
        assertEquals(Color(0xFFEEECF3), LightPalette.line)
    }

    @Test fun darkSurfacesStayInTheBrandHueInsteadOfNeutralGrey() {
        for (surface in listOf(DarkPalette.canvas, DarkPalette.surface, DarkPalette.soft, DarkPalette.line)) {
            assertTrue("$surface should lean violet", surface.blue > surface.red && surface.red > surface.green)
            assertTrue("$surface should not be pure black", surface.luminance() > .004f)
        }
    }
}
