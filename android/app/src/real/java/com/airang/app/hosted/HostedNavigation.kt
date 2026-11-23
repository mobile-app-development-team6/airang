package com.airang.app.hosted

import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.staticCompositionLocalOf

/** Set at the app root. Drops the running action when it has only read so far; see [HostedAccountModel.interruptRead]. */
internal val LocalInterruptRead = staticCompositionLocalOf<() -> Boolean> { { false } }

/** True while the running action has only read and may still be dropped. */
internal val LocalReadOnlyAction = compositionLocalOf { false }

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
