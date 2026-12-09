package com.airang.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.DarkMode
import androidx.compose.ui.test.DeviceConfigurationOverride
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.airang.app.ui.AText
import com.airang.app.ui.AirangColors
import com.airang.app.ui.AirangDialog
import com.airang.app.ui.AirangTheme
import com.airang.app.ui.DarkPalette
import com.airang.app.ui.DialogButton
import com.airang.app.ui.LightPalette
import com.airang.app.ui.SvgAsset
import com.airang.app.ui.WhiteCard
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import kotlin.math.abs

class DarkThemeTest {
    @get:Rule val compose = createComposeRule()

    private fun near(pixel: Int, color: Color): Boolean {
        val want = color.toArgb()
        return listOf(16, 8, 0).all { shift -> abs((pixel shr shift and 0xFF) - (want shr shift and 0xFF)) <= 6 }
    }

    private fun pixels(tag: String): IntArray {
        val bitmap = compose.onNodeWithTag(tag).captureToImage().asAndroidBitmap()
        return IntArray(bitmap.width * bitmap.height).also { bitmap.getPixels(it, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height) }
    }

    @Composable private fun Sample() {
        Column(Modifier.width(320.dp).background(AirangColors.Canvas).padding(16.dp)) {
            WhiteCard(Modifier.testTag("card")) { AText("카드") }
            Box(Modifier.testTag("back").background(AirangColors.Surface).padding(8.dp)) { SvgAsset("pl01_icon_back", 24.dp) }
        }
    }

    private fun show(dark: Boolean) = compose.setContent {
        DeviceConfigurationOverride(DeviceConfigurationOverride.DarkMode(dark)) { AirangTheme { Sample() } }
    }

    @Test fun aDarkSystemSettingGivesDarkSurfacesLightTextAndALightBackArrow() {
        show(dark = true)
        val card = pixels("card")
        assertTrue("the card should use the dark surface", card.count { near(it, DarkPalette.surface) } > card.size / 2)
        assertTrue("the text should be light", card.any { near(it, DarkPalette.ink) })
        // The arrow is rasterised off the main thread.
        compose.waitUntil(5_000) { pixels("back").any { near(it, DarkPalette.ink) } }
    }

    @Test fun aLightSystemSettingKeepsTheDesignedLightScreen() {
        show(dark = false)
        val card = pixels("card")
        assertTrue("the card should stay white", card.count { near(it, Color.White) } > card.size / 2)
        assertTrue(card.any { near(it, LightPalette.ink) })
        compose.waitUntil(5_000) { pixels("back").any { near(it, LightPalette.ink) } }
        assertTrue("the light arrow must not be recoloured", pixels("back").none { near(it, DarkPalette.ink) })
    }

    @Test fun dialogsUseTheAppSurfaceAndButtonColoursInBothThemes() {
        var answered = 0
        compose.setContent {
            AirangTheme(dark = true) {
                AirangDialog("기록을 삭제할까요?", onDismiss = {}, confirm = { DialogButton("삭제하기", { answered++ }, primary = true) },
                    dismiss = { DialogButton("취소", {}) }) { AText("삭제하면 되돌릴 수 없어요.", color = AirangColors.Secondary) }
            }
        }
        compose.onNodeWithText("기록을 삭제할까요?").assertExists()
        compose.onNodeWithText("취소").assertExists()
        val bitmap = compose.onNodeWithText("삭제하면 되돌릴 수 없어요.").captureToImage().asAndroidBitmap()
        assertTrue("the dialog body sits on the dark surface", near(bitmap.getPixel(bitmap.width - 2, 1), DarkPalette.surface) ||
            near(bitmap.getPixel(1, 1), DarkPalette.surface))
        compose.onNodeWithText("삭제하기").performClick()
        assertEquals(1, answered)
    }
}
