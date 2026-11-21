package com.airang.app.hosted

import android.content.Context
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Test

class DraftPhotoGrantsTest {
    @Test fun replacementAndRemovalReleaseOnlyTheLastDraftReference() {
        val held = mutableSetOf("original")
        val taken = mutableListOf<String>()
        val released = mutableListOf<String>()
        val permissions = DraftPhotoPermissions(held::toSet, { taken += it; held += it }, { released += it; held -= it })
        val memory = mutableSetOf("original")
        val visit = mutableSetOf<String>()
        val play = mutableSetOf("original")
        val refs = { memory + visit + play }

        permissions.update(setOf("original"), refs) { visit += "original" }
        permissions.update(setOf("replacement"), refs) {
            assertTrue("The new grant must exist before the durable write", "replacement" in held)
            memory.clear()
            memory += "replacement"
        }
        permissions.update(emptySet(), refs) { visit.clear() }
        assertTrue(released.isEmpty())
        permissions.update(emptySet(), refs) { play.clear() }
        assertEquals(listOf("original"), released)
        permissions.update(emptySet(), refs) { memory.clear() }
        assertEquals(listOf("original", "replacement"), released)
        assertEquals(listOf("replacement"), taken)
    }

    @Test fun failedWriteOrPickerGrantKeepsTheOldReferenceAndReleasesUnusedReads() {
        val held = mutableSetOf("previous", "orphan")
        val permissions = DraftPhotoPermissions(held::toSet, {
            if (it == "denied") throw SecurityException()
            held += it
        }, { held -= it })
        val refs = { setOf("previous") }

        assertThrows(IllegalStateException::class.java) {
            permissions.update(setOf("fresh"), refs) { error("Failed to write draft") }
        }
        assertEquals(setOf("previous"), held)
        assertThrows(SecurityException::class.java) {
            permissions.update(setOf("denied"), refs) { fail("Selection was not granted") }
        }
        assertEquals(setOf("previous"), held)
    }

    @Test fun oldPlayDraftsAcrossAccountsAndFamiliesProtectOnlyPhotosStillNeededLocally() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val prefs = context.getSharedPreferences("hosted-play-drafts", Context.MODE_PRIVATE)
        val firstUser = requestKey()
        val secondUser = requestKey()
        val original = "content://qa/${requestKey()}"
        val resolved = "content://qa/${requestKey()}"
        val a = "$firstUser/a"
        val b = "$firstUser/b"
        val c = "$secondUser/b"
        val submitted = "$firstUser/c"
        val rows = listOf(a, b, c, submitted)
        val familyDrafts = FamilyRecordDrafts(context, secondUser, "c")
        val fields = FamilyEntryFields(child = "child", day = "2026-11-21")
        val memory = FamilyEntryDraft("memory", fields, fields.copy(title = "기억", files = listOf(original)))
        try {
            val editor = prefs.edit()
            listOf(a, b, c).forEach { key ->
                editor.putString(key, json("photoUri" to original).toString())
            }
            editor.putString(submitted, json("photoUri" to resolved, "photoMediaId" to "uploaded").toString())
            assertTrue(editor.commit())
            val held = mutableSetOf(original, resolved)
            val permissions = DraftPhotoPermissions(held::toSet, { fail("No new selection") }, { held -= it })
            familyDrafts.write(memory)
            val refs = {
                HostedPlayDraftStore.referencedPhotos(context) + FamilyRecordDrafts.referencedPhotos(context)
            }
            permissions.update(emptySet(), refs) {}
            assertEquals(setOf(original), held)
            permissions.update(emptySet(), refs) { assertTrue(prefs.edit().remove(a).remove(b).commit()) }
            assertEquals(setOf(original), held)
            permissions.update(emptySet(), refs) { assertTrue(prefs.edit().remove(c).commit()) }
            assertEquals(setOf(original), held)
            permissions.update(emptySet(), refs) { familyDrafts.clear(memory.slot, memory.key) }
            assertTrue(held.isEmpty())
        } finally {
            familyDrafts.clear(memory.slot, memory.key)
            val cleanup = prefs.edit()
            rows.forEach(cleanup::remove)
            assertTrue(cleanup.commit())
        }
    }
}
