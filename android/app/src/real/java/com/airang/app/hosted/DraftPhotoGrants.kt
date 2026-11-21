package com.airang.app.hosted

import android.content.Context
import android.content.Intent
import android.net.Uri

internal object DraftPhotoGrants {
    // SAF grants belong to the whole app. Serialize changes across users, families and draft stores.
    @Synchronized
    fun update(context: Context, selected: Set<String> = emptySet(), write: () -> Unit) {
        val resolver = context.contentResolver
        val flag = Intent.FLAG_GRANT_READ_URI_PERMISSION
        val permissions = DraftPhotoPermissions(
            held = { resolver.persistedUriPermissions.filter { it.isReadPermission }.mapTo(mutableSetOf()) { it.uri.toString() } },
            take = { resolver.takePersistableUriPermission(Uri.parse(it), flag) },
            release = { resolver.releasePersistableUriPermission(Uri.parse(it), flag) },
        )
        permissions.update(selected, {
            HostedPlayDraftStore.referencedPhotos(context) + FamilyRecordDrafts.referencedPhotos(context)
        }, write)
    }

    // Recover from process death between the OS grant change and the preferences commit.
    fun reconcile(context: Context) = update(context) {}
}

internal class DraftPhotoPermissions(
    private val held: () -> Set<String>,
    private val take: (String) -> Unit,
    private val release: (String) -> Unit,
) {
    fun update(selected: Set<String>, referenced: () -> Set<String>, write: () -> Unit) {
        try {
            if (selected.isNotEmpty()) (selected - held()).forEach(take)
            write()
        } finally {
            val reads = held()
            if (reads.isNotEmpty()) {
                (reads - referenced()).forEach { uri ->
                    try { release(uri) } catch (_: SecurityException) { /* Provider already revoked it. */ }
                }
            }
        }
    }
}
