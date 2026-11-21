package com.airang.app.hosted

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import kotlinx.coroutines.delay

/** Set at the app root. Drops the running action when it has only read so far; see [HostedAccountModel.interruptRead]. */
internal val LocalInterruptRead = staticCompositionLocalOf<() -> Boolean> { { false } }

/** True while the running action has only read and may still be dropped. */
internal val LocalReadOnlyAction = compositionLocalOf { false }

/**
 * A footer button keeps its place while its meaning changes from one screen to the next.
 * Returns a check that is false for a moment after [screen] appears, so a second tap meant for the
 * previous screen does not act on this one. Used only where that second tap would do something
 * the person did not ask for (end a play, start voice generation).
 */
@Composable internal fun rememberSettled(screen: Any?, enabled: Boolean = true, afterMillis: Long = 450): () -> Boolean {
    var settled by remember(screen) { mutableStateOf(false) }
    LaunchedEffect(screen) {
        delay(afterMillis)
        settled = true
    }
    return { !enabled || settled }
}

/** Back stays available while idle and while a slow load can still be dropped. A change being saved keeps it closed. */
@Composable internal fun canLeave(busy: Boolean) = !busy || LocalReadOnlyAction.current

/**
 * What back does on a hosted screen: go back when idle; during a slow load, stop that load and stay,
 * so the person is never held on a spinner until a timeout.
 */
@Composable internal fun leaveAction(busy: Boolean, back: () -> Unit): () -> Unit {
    val interrupt = LocalInterruptRead.current
    return { if (busy) interrupt() else back() }
}
