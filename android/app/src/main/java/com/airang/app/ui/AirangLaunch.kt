package com.airang.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.Dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect

/** One shared timeline keeps the emblem, letters and hand-off in sync at any frame rate. */
object AirangLaunchMotion {
    const val DurationMillis = 1700
    const val HandoffMillis = 1370
    const val LetterStartMillis = 350
    const val LetterStaggerMillis = 65
    const val LetterDurationMillis = 380
}

private val LaunchBackground = Color(0xFFF3EDFE)
private val WordmarkColor = Color(0xFF6344B3)

private fun Float.phase(start: Int, end: Int): Float =
    FastOutSlowInEasing.transform(((this - start) / (end - start)).coerceIn(0f, 1f))

/**
 * A fresh launch gets one short brand opening. Mark it consumed as soon as it starts,
 * so even rotation/process restoration halfway through goes straight to the saved app.
 * This wrapper never changes the destination, draft or running timer in the ViewModel.
 */
@Composable fun AirangLaunch(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val motionEnabled = LocalAirangMotionEnabled.current
    var consumed by rememberSaveable { mutableStateOf(false) }
    val play = remember { !consumed && motionEnabled }
    var finished by remember { mutableStateOf(!play) }
    val elapsed = remember { Animatable(if (play) 0f else AirangLaunchMotion.DurationMillis.toFloat()) }
    val revealContent by remember(motionEnabled) {
        derivedStateOf { finished || !motionEnabled || elapsed.value >= AirangLaunchMotion.HandoffMillis }
    }
    val showingIntro = motionEnabled && !finished

    LaunchedEffect(motionEnabled, finished) {
        consumed = true
        if (!motionEnabled) finished = true
        else if (!finished) {
            // Let initial layout and asset requests settle before advancing the
            // visible timeline; skips/reduced motion cancel this immediately.
            withFrameNanos { }
            withFrameNanos { }
            elapsed.animateTo(AirangLaunchMotion.DurationMillis.toFloat(),
                tween(AirangLaunchMotion.DurationMillis, easing = LinearEasing))
            finished = true
        }
    }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { finished = true }

    Box(modifier.fillMaxSize().background(LaunchBackground)) {
        // Prepare the destination once, before the timeline starts. Its layout and
        // asynchronous assets are ready by hand-off instead of competing with it.
        // Only the opening fades: two full-screen alpha layers needlessly doubled work.
        Box(Modifier.fillMaxSize().graphicsLayer { alpha = if (revealContent) 1f else 0f }
            .focusProperties { onEnter = { if (showingIntro) cancelFocusChange() } }.focusGroup()
            .then(if (showingIntro) Modifier.clearAndSetSemantics { } else Modifier)) {
            CompositionLocalProvider(LocalAirangOpeningVisible provides showingIntro) { content() }
        }
        if (showingIntro) {
            BackHandler { finished = true }
            BrandOpening(elapsed = { elapsed.value }, onSkip = { finished = true })
        }
    }
}

@Composable private fun BrandOpening(elapsed: () -> Float, onSkip: () -> Unit) {
    Box(Modifier.fillMaxSize().testTag("brand_intro").graphicsLayer {
        alpha = 1f - elapsed().phase(AirangLaunchMotion.HandoffMillis, AirangLaunchMotion.DurationMillis)
    }.drawWithCache {
        val background = Brush.verticalGradient(listOf(LaunchBackground, Color(0xFFE9DDFB), Color(0xFFF9F2FB)))
        val center = Offset(size.width * .44f, size.height * .38f)
        val radius = size.minDimension * .85f
        val light = Brush.radialGradient(listOf(Color.White.copy(alpha = .7f), Color.Transparent), center, radius)
        onDrawBehind {
            drawRect(background)
            drawCircle(light, radius, center)
        }
    }
        .pointerInput(onSkip) { detectTapGestures(onTap = { onSkip() }) }) {
        Column(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing).padding(horizontal = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally) {
            BoxWithConstraints(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                val compact = maxHeight < 320.dp
                val compactEmblemSize = if (maxWidth < 360.dp) 64.dp else 96.dp
                if (compact) {
                    Row(Modifier.widthIn(max = 480.dp).fillMaxWidth().padding(vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        BrandEmblem(elapsed, compactEmblemSize)
                        Spacer(Modifier.width(16.dp))
                        Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                            BrandWordmark(elapsed)
                            Spacer(Modifier.height(8.dp))
                            BrandTagline(elapsed)
                        }
                    }
                } else {
                    Column(Modifier.widthIn(max = 360.dp).fillMaxWidth().padding(vertical = 12.dp),
                        horizontalAlignment = Alignment.CenterHorizontally) {
                        BrandEmblem(elapsed, 144.dp)
                        Spacer(Modifier.height(18.dp))
                        BrandWordmark(elapsed)
                        Spacer(Modifier.height(12.dp))
                        BrandTagline(elapsed)
                    }
                }
            }
            TextButton(onClick = onSkip, modifier = Modifier.heightIn(min = 48.dp).padding(bottom = 8.dp).testTag("skip_intro")) {
                AText("건너뛰기", 13, color = AirangColors.Secondary)
            }
        }
    }
}

@Composable private fun BrandEmblem(elapsed: () -> Float, size: Dp) {
    Box(Modifier.size(size), contentAlignment = Alignment.Center) {
        // A small cached halo moves with layer properties. The full-screen
        // background no longer rebuilds radial gradients on every frame.
        Box(Modifier.matchParentSize().graphicsLayer {
            val bloom = elapsed().phase(0, 680)
            alpha = bloom * .65f
            scaleX = .8f + bloom * .6f
            scaleY = scaleX
        }.drawWithCache {
            val midpoint = Offset(this.size.width / 2f, this.size.height / 2f)
            val halo = Brush.radialGradient(listOf(Color.White, Color.Transparent), midpoint, this.size.minDimension / 2f)
            onDrawBehind { drawCircle(halo) }
        })
        SvgAsset("hm01_illustration_heart", size, Modifier.testTag("brand_heart").graphicsLayer {
            val appear = elapsed().phase(80, 680)
            alpha = appear
            scaleX = .72f + .28f * appear
            scaleY = scaleX
            translationY = (1f - appear) * 16.dp.toPx()
        })
    }
}

@Composable private fun BrandTagline(elapsed: () -> Float) {
    AText("함께할수록, 더 가까이", 15, color = AirangColors.Secondary,
        modifier = Modifier.fillMaxWidth().graphicsLayer {
            val appear = elapsed().phase(720, 1120)
            alpha = appear
            translationY = (1f - appear) * 8.dp.toPx()
        }, align = TextAlign.Center)
}

@Composable private fun BrandWordmark(elapsed: () -> Float) {
    // This is the fixed-size brand mark, not body text. Other labels still follow
    // the user's font scale; the mark remains legible on narrow/large-font screens.
    val logoSize = with(LocalDensity.current) { 40.dp.toSp() }
    Row(Modifier.testTag("brand_wordmark").clearAndSetSemantics { contentDescription = "AIRANG" },
        horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
        "AIRANG".forEachIndexed { index, letter ->
            val start = AirangLaunchMotion.LetterStartMillis + index * AirangLaunchMotion.LetterStaggerMillis
            Text(letter.toString(), color = WordmarkColor, fontSize = logoSize, fontWeight = FontWeight.Bold,
                fontFamily = MaterialTheme.typography.bodyLarge.fontFamily, maxLines = 1,
                modifier = Modifier.graphicsLayer {
                    val appear = elapsed().phase(start, start + AirangLaunchMotion.LetterDurationMillis)
                    alpha = appear
                    translationY = (1f - appear) * 20.dp.toPx()
                    scaleX = .9f + .1f * appear
                    scaleY = scaleX
                })
        }
    }
}
