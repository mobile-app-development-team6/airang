package com.airang.app.data

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow

data class MockConnectionState(val offline: Boolean, val records: Set<String>, val recordings: Set<String>) {
    val count get() = records.size + recordings.size
}

/** Local-only ER-03 simulator. Each store commits the pending keys alongside its content. */
class MockConnection(context: Context, family: String, recordName: String) {
    private val settings = context.getSharedPreferences("airang_mock_connection_$family", Context.MODE_PRIVATE)
    private val records = context.getSharedPreferences(recordName, Context.MODE_PRIVATE)
    private val recordings = context.getSharedPreferences("airang_stories_$family", Context.MODE_PRIVATE)
    private val queue = "mock_pending_ids"
    private fun pending(store: SharedPreferences) = store.getStringSet(queue, emptySet()).orEmpty().toSet()
    private fun snapshot() = MockConnectionState(settings.getBoolean("offline", false), pending(records), pending(recordings))
    private val mutable = MutableStateFlow(snapshot())
    val state = mutable.asStateFlow()

    @Synchronized fun setOffline(offline: Boolean) {
        settings.edit().putBoolean("offline", offline).apply()
        mutable.value = snapshot()
    }

    @Synchronized internal fun commit(store: SharedPreferences, editor: SharedPreferences.Editor, changes: () -> Set<String>): Boolean {
        if (settings.getBoolean("offline", false)) {
            val ids = changes()
            if (ids.isNotEmpty()) editor.putStringSet(queue, pending(store) + ids)
        }
        return editor.commit().also { mutable.value = snapshot() }
    }

    @Synchronized fun retry(recording: Boolean, id: String): Boolean {
        if (settings.getBoolean("offline", false)) return false
        val store = if (recording) recordings else records
        store.edit().putStringSet(queue, pending(store) - id).apply()
        mutable.value = snapshot()
        return true
    }
}
