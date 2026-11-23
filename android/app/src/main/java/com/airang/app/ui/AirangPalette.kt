package com.airang.app.ui

import androidx.compose.material3.ColorScheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color

/**
 * Every colour the app draws with, once for the light page of the design and once for a dark room.
 * The dark set stays in the brand's lavender and plum: deep violet surfaces and tinted greys, never neutral grey.
 */
@Immutable internal class AirangPalette(
    val dark: Boolean,
    val primary: Color, val ink: Color, val secondary: Color, val muted: Color,
    val canvas: Color, val surface: Color, val topBar: Color, val soft: Color, val line: Color,
    val peach: Color, val mint: Color, val green: Color, val error: Color, val onPrimary: Color,
    val background: Brush, val feature: Brush, val button: Brush, val outing: Brush,
    /** Small illustration tiles fade from [tileStart] into one of the four activity tints. */
    val tileStart: Color, val tilePlay: Color, val tileStory: Color, val tileOuting: Color, val tileRecord: Color,
    val launch: List<Color>, val launchGlow: Color, val launchHalo: Color, val wordmark: Color,
)

internal val LightPalette = AirangPalette(
    dark = false,
    primary = Color(0xFF6A4CBF), ink = Color(0xFF252331), secondary = Color(0xFF625D70), muted = Color(0xFF65616F),
    canvas = Color(0xFFF7F7FA), surface = Color.White, topBar = Color(0xFFF7F7FA), soft = Color(0xFFF0EBFD), line = Color(0xFFEEECF3),
    peach = Color(0xFFFFF0E7), mint = Color(0xFFEAF6F0), green = Color(0xFF336C58), error = Color(0xFFB3261E), onPrimary = Color.White,
    background = Brush.linearGradient(listOf(Color(0xFFF4F0FB), Color(0xFFF7F7FA))),
    feature = Brush.linearGradient(listOf(Color(0xFFEAE0FD), Color(0xFFF7EDF8))),
    button = Brush.linearGradient(listOf(Color(0xFF7757C9), Color(0xFF7150C7))),
    outing = Brush.linearGradient(listOf(Color(0xFFE7F5EF), Color(0xFFF3F8EF))),
    tileStart = Color.White, tilePlay = Color(0xFFEAE0FE), tileStory = Color(0xFFFFE9D7),
    tileOuting = Color(0xFFDDF4E7), tileRecord = Color(0xFFFBE2EC),
    launch = listOf(Color(0xFFF3EDFE), Color(0xFFE9DDFB), Color(0xFFF9F2FB)),
    launchGlow = Color.White.copy(alpha = .7f), launchHalo = Color.White, wordmark = Color(0xFF6344B3),
)

internal val DarkPalette = AirangPalette(
    dark = true,
    primary = Color(0xFFBDA8F6), ink = Color(0xFFF1EDFA), secondary = Color(0xFFC6BED8), muted = Color(0xFFACA4C0),
    canvas = Color(0xFF14111C), surface = Color(0xFF211C2E), topBar = Color(0xFF211C2E), soft = Color(0xFF2F2747), line = Color(0xFF383248),
    peach = Color(0xFF3D2C26), mint = Color(0xFF1E352B), green = Color(0xFF9AD6BC), error = Color(0xFFFFB4AB), onPrimary = Color.White,
    background = Brush.linearGradient(listOf(Color(0xFF1A1526), Color(0xFF14111C))),
    feature = Brush.linearGradient(listOf(Color(0xFF2E2550), Color(0xFF3A2746))),
    button = Brush.linearGradient(listOf(Color(0xFF7757C9), Color(0xFF7150C7))),
    outing = Brush.linearGradient(listOf(Color(0xFF1D3A30), Color(0xFF27382A))),
    tileStart = Color(0xFF2B2539), tilePlay = Color(0xFF3F3266), tileStory = Color(0xFF4D3728),
    tileOuting = Color(0xFF214235), tileRecord = Color(0xFF4C2B3D),
    launch = listOf(Color(0xFF1A1526), Color(0xFF261D3F), Color(0xFF1D1628)),
    launchGlow = Color(0xFFBDA8F6).copy(alpha = .14f), launchHalo = Color(0xFFBDA8F6).copy(alpha = .45f), wordmark = Color(0xFFD3C5FA),
)

internal val LocalAirangPalette = staticCompositionLocalOf { LightPalette }

/** The names screens use. Each one reads the palette of the theme it is drawn in. */
object AirangColors {
    val Primary: Color @Composable @ReadOnlyComposable get() = LocalAirangPalette.current.primary
    val Ink: Color @Composable @ReadOnlyComposable get() = LocalAirangPalette.current.ink
    val Secondary: Color @Composable @ReadOnlyComposable get() = LocalAirangPalette.current.secondary
    val Muted: Color @Composable @ReadOnlyComposable get() = LocalAirangPalette.current.muted
    val Canvas: Color @Composable @ReadOnlyComposable get() = LocalAirangPalette.current.canvas
    /** Cards, fields, pinned footers and bars: what used to be plain white. */
    val Surface: Color @Composable @ReadOnlyComposable get() = LocalAirangPalette.current.surface
    /** The top bar. It matches the status bar area above it in both themes. */
    val TopBar: Color @Composable @ReadOnlyComposable get() = LocalAirangPalette.current.topBar
    val Soft: Color @Composable @ReadOnlyComposable get() = LocalAirangPalette.current.soft
    val Line: Color @Composable @ReadOnlyComposable get() = LocalAirangPalette.current.line
    val Peach: Color @Composable @ReadOnlyComposable get() = LocalAirangPalette.current.peach
    val Mint: Color @Composable @ReadOnlyComposable get() = LocalAirangPalette.current.mint
    val Green: Color @Composable @ReadOnlyComposable get() = LocalAirangPalette.current.green
    val Error: Color @Composable @ReadOnlyComposable get() = LocalAirangPalette.current.error
    /** Text and icons on the filled purple button. */
    val OnPrimary: Color @Composable @ReadOnlyComposable get() = LocalAirangPalette.current.onPrimary
    val Background: Brush @Composable @ReadOnlyComposable get() = LocalAirangPalette.current.background
    val Feature: Brush @Composable @ReadOnlyComposable get() = LocalAirangPalette.current.feature
    val Button: Brush @Composable @ReadOnlyComposable get() = LocalAirangPalette.current.button
    val Outing: Brush @Composable @ReadOnlyComposable get() = LocalAirangPalette.current.outing
    val TilePlay: Color @Composable @ReadOnlyComposable get() = LocalAirangPalette.current.tilePlay
    val TileStory: Color @Composable @ReadOnlyComposable get() = LocalAirangPalette.current.tileStory
    val TileOuting: Color @Composable @ReadOnlyComposable get() = LocalAirangPalette.current.tileOuting
    val TileRecord: Color @Composable @ReadOnlyComposable get() = LocalAirangPalette.current.tileRecord

    /** The diagonal wash behind a small illustration: from the tile's light corner into [tint]. */
    @Composable @ReadOnlyComposable fun tile(tint: Color): Brush =
        Brush.linearGradient(listOf(LocalAirangPalette.current.tileStart, tint))
}

/** Material components (switch, checkbox, progress, menu, snackbar) take their colours from the same palette. */
internal fun AirangPalette.materialScheme(): ColorScheme =
    if (!dark) lightColorScheme(primary = primary, background = canvas, surface = surface, onSurface = ink,
        onBackground = ink, secondaryContainer = soft)
    else darkColorScheme(
        primary = primary, onPrimary = Color(0xFF2A1C55), primaryContainer = soft, onPrimaryContainer = ink,
        inversePrimary = LightPalette.primary,
        secondary = secondary, onSecondary = canvas, secondaryContainer = soft, onSecondaryContainer = ink,
        tertiary = green, onTertiary = canvas, tertiaryContainer = mint, onTertiaryContainer = ink,
        background = canvas, onBackground = ink, surface = surface, onSurface = ink,
        surfaceVariant = line, onSurfaceVariant = secondary, surfaceTint = primary,
        inverseSurface = Color(0xFFE9E3F5), inverseOnSurface = LightPalette.ink,
        error = error, onError = Color(0xFF690005), errorContainer = Color(0xFF93000A), onErrorContainer = Color(0xFFFFDAD6),
        outline = Color(0xFF8A829F), outlineVariant = line, scrim = Color.Black,
        surfaceBright = Color(0xFF3A3350), surfaceDim = canvas,
        surfaceContainerLowest = Color(0xFF1A1526), surfaceContainerLow = surface, surfaceContainer = Color(0xFF282236),
        surfaceContainerHigh = Color(0xFF2D273D), surfaceContainerHighest = line,
    )
