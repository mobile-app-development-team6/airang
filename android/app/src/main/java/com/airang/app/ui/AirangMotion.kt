package com.airang.app.ui

import android.content.Context
import android.database.ContentObserver
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.accessibility.AccessibilityManager
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp

/** Authored for the Android app; these timings are not exported Figma keyframes. */
object AirangMotion {
    const val RevealMillis = 420
    const val ScreenMillis = 260
    const val FeedbackMillis = 160
}

@Stable private class RevealViewportState {
    var bounds by mutableStateOf<Rect?>(null)
}

private val LocalRevealViewport = staticCompositionLocalOf<RevealViewportState?> { null }
private val LocalRevealHandled = staticCompositionLocalOf { false }

/** The visible scroll area excludes the fixed action, bottom tabs, keyboard and system bars. */
@Composable fun RevealViewport(modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) {
    val viewport = remember { RevealViewportState() }
    RefreshViewport(modifier.clipToBounds().onGloballyPositioned { viewport.bounds = it.boundsInWindow() }) {
        CompositionLocalProvider(LocalRevealViewport provides viewport) { content() }
    }
}

/** Keep layout and scroll range intact. Reveal once when a small portion enters the viewport. */
@Composable fun RevealOnScroll(
    modifier: Modifier = Modifier,
    delayMillis: Int = 0,
    emphasize: Boolean = false,
    content: @Composable () -> Unit
) {
    val viewport = LocalRevealViewport.current
    if (viewport == null || LocalRevealHandled.current) {
        Box(modifier.fillMaxWidth()) { content() }
        return
    }
    val enabled = LocalAirangMotionEnabled.current
    val openingVisible = LocalAirangOpeningVisible.current
    var revealed by rememberSaveable { mutableStateOf(!enabled) }
    var bounds by remember { mutableStateOf<Rect?>(null) }
    val progress = remember { Animatable(if (revealed || !enabled) 1f else 0f) }
    val visible by remember(viewport) {
        derivedStateOf {
            val item = bounds
            val window = viewport.bounds
            if (item == null || window == null || window.height <= 0f) false
            else {
                val overlap = minOf(item.bottom, window.bottom) - maxOf(item.top, window.top)
                val threshold = minOf(item.height * .12f, window.height * .12f)
                item.right > window.left && item.left < window.right && overlap > 0f && overlap >= threshold
            }
        }
    }
    LaunchedEffect(visible, enabled) { if (visible || !enabled) revealed = true }
    // Visibility leaving the viewport must not cancel an animation half way through.
    LaunchedEffect(revealed, enabled, openingVisible) {
        // Prepare visible cards without drawing a second animation under the opening.
        // Off-screen cards still wait for their first actual viewport entry.
        if (!enabled || (revealed && openingVisible)) progress.snapTo(1f)
        else if (revealed) progress.animateTo(1f, tween(AirangMotion.RevealMillis, delayMillis, FastOutSlowInEasing))
    }
    Box(modifier.fillMaxWidth().onGloballyPositioned {
        if (!revealed) bounds = it.boundsInWindow(clipBounds = false)
    }) {
        Box(Modifier.fillMaxWidth().graphicsLayer {
            val value = if (enabled) progress.value else 1f
            alpha = value
            translationY = (1f - value) * 18.dp.toPx()
            scaleX = if (emphasize) .96f + value * .04f else 1f
            scaleY = scaleX
        }) {
            CompositionLocalProvider(LocalRevealHandled provides true, content = content)
        }
    }
}

/** Only the incoming page animates: outgoing buttons cannot overlap or accept another tap. */
@Composable fun Modifier.screenEntrance(screen: Any): Modifier {
    val enabled = LocalAirangMotionEnabled.current
    val openingVisible = LocalAirangOpeningVisible.current
    val progress = remember(screen) { Animatable(if (enabled) 0f else 1f) }
    LaunchedEffect(progress, enabled, openingVisible) {
        if (enabled && !openingVisible) progress.animateTo(1f, tween(AirangMotion.ScreenMillis, easing = FastOutSlowInEasing))
        else progress.snapTo(1f)
    }
    return graphicsLayer {
        val value = if (enabled) progress.value else 1f
        alpha = .75f + value * .25f
        translationY = (1f - value) * 8.dp.toPx()
    }
}

@Composable fun Modifier.pressFeedback(source: InteractionSource): Modifier {
    val enabled = LocalAirangMotionEnabled.current
    val pressed by source.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed && enabled) .975f else 1f,
        tween(AirangMotion.FeedbackMillis, easing = FastOutSlowInEasing), label = "press")
    return graphicsLayer { scaleX = if (enabled) scale else 1f; scaleY = scaleX }
}

val LocalAirangMotionEnabled = staticCompositionLocalOf { true }
// Only reveal/entrance readers need to update at hand-off, not the entire app tree.
internal val LocalAirangOpeningVisible = compositionLocalOf { false }

/** Observe Android's Remove animations setting and TalkBack while the app is open. */
@Composable fun ProvideAirangMotion(content: @Composable () -> Unit) {
    val context = LocalContext.current
    val accessibility = remember(context) { context.getSystemService(Context.ACCESSIBILITY_SERVICE) as AccessibilityManager }
    fun enabled() = Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0f &&
        !accessibility.isTouchExplorationEnabled
    var enabled by remember { mutableStateOf(enabled()) }
    DisposableEffect(context, accessibility) {
        val observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
            override fun onChange(selfChange: Boolean) { enabled = enabled() }
        }
        val listener = AccessibilityManager.TouchExplorationStateChangeListener { enabled = enabled() }
        context.contentResolver.registerContentObserver(Settings.Global.getUriFor(Settings.Global.ANIMATOR_DURATION_SCALE), false, observer)
        accessibility.addTouchExplorationStateChangeListener(listener)
        enabled = enabled()
        onDispose {
            context.contentResolver.unregisterContentObserver(observer)
            accessibility.removeTouchExplorationStateChangeListener(listener)
        }
    }
    CompositionLocalProvider(LocalAirangMotionEnabled provides enabled, content = content)
}
