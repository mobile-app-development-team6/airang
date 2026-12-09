package com.airang.app.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.material3.pulltorefresh.PullToRefreshDefaults
import androidx.compose.material3.pulltorefresh.pullToRefresh
import androidx.compose.material3.pulltorefresh.rememberPullToRefreshState
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics

private class RefreshAction(val loading: State<Boolean>, val enabled: State<Boolean>, val run: State<() -> Unit>)

private val LocalRefreshAction = staticCompositionLocalOf<MutableState<RefreshAction?>?> { null }

/** Register the current screen's read operation with the viewport outside its scrolling content. */
@Composable internal fun ScreenRefresh(loading: Boolean, enabled: Boolean = true, onRefresh: () -> Unit) {
    val host = LocalRefreshAction.current ?: return
    val isLoading = rememberUpdatedState(loading)
    val isEnabled = rememberUpdatedState(enabled)
    val callback = rememberUpdatedState(onRefresh)
    DisposableEffect(host) {
        val action = RefreshAction(isLoading, isEnabled, callback)
        host.value = action
        onDispose { if (host.value === action) host.value = null }
    }
}

@Composable internal fun RefreshViewport(modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) {
    val host = remember { mutableStateOf<RefreshAction?>(null) }
    val action = host.value
    val state = key(action) { rememberPullToRefreshState() }
    var requested by remember(action) { mutableStateOf(false) }
    val loading = action?.loading?.value == true
    val available = action != null && action.enabled.value && !loading
    val refresh = {
        if (action != null && action.enabled.value && !action.loading.value && !requested) {
            requested = true
            action.run.value()
            true
        } else false
    }
    LaunchedEffect(requested, loading) {
        if (requested && !loading) {
            // A local read can finish without displaying a loading frame.
            withFrameNanos { }
            if (action?.loading?.value != true) requested = false
        }
    }
    val refreshing = requested && loading
    val gesture = if (action == null) Modifier else Modifier
        .testTag("pull_to_refresh")
        .semantics {
            if (available) customActions = listOf(CustomAccessibilityAction("새로고침", refresh))
        }
        .pullToRefresh(isRefreshing = refreshing, state = state, enabled = available, onRefresh = { refresh() })
    Box(modifier.then(gesture)) {
        CompositionLocalProvider(LocalRefreshAction provides host) { content() }
        if (action != null) PullToRefreshDefaults.Indicator(
            state, refreshing, Modifier.align(Alignment.TopCenter), color = AirangColors.Primary)
    }
}
