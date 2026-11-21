package com.airang.app.hosted

import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import androidx.test.platform.app.InstrumentationRegistry
import java.io.IOException
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class HostedMemoryPhotoTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val photos = mutableListOf<Uri>()
    private val writes = mutableListOf<JSONObject>()
    private var loseResponse = false
    private val uploadAttempts = mutableListOf<String>()
    private var failUploadAt = 0

    private val transport = object : Transport, MediaTransport {
        override fun upload(path: String, key: String, purpose: String, wav: ByteArray, bearer: String): String {
            uploadAttempts += key
            if (uploadAttempts.size == failUploadAt) throw IOException("Upload interrupted")
            return json("id" to key).toString() // Replaying an upload key returns the same media ID.
        }

        override fun audio(id: String, bearer: String): ByteArray = error("Unexpected audio request")

        override fun send(method: String, path: String, body: JSONObject?, bearer: String?): String {
            check((method == "POST" && path == "families/f/activities") ||
                (method == "PATCH" && path == "families/f/activities/activity"))
            writes += checkNotNull(body)
            if (loseResponse) {
                loseResponse = false
                throw IOException("Activity response lost")
            }
            return json("id" to "activity", "version" to 1).toString()
        }
    }
    private val api = HostedApi(transport, MemorySessions().apply { save(Tokens("a", "r", Long.MAX_VALUE)) })
    private val run: (suspend () -> Unit) -> Unit = { action -> runBlocking { action() } }
    private val family = FamilyDetails(Family("f", "테스트 가족", true), emptyList(), emptyList(), emptyList(), null)
    private val workspace = FamilyWorkspace(context, family, requestKey(), api, MyServices(api, run), run) {}

    private fun selectOriginalAndCopy(): List<String> {
        repeat(2) { photos += createQaPhoto(context) }
        assertNotEquals(photos[0], photos[1])
        return photos.map(Uri::toString)
    }

    private fun selectPhoto(color: Int): Uri = createQaPhoto(context).also { uri ->
        photos += uri
        writePhoto(uri, color)
    }

    private fun writePhoto(uri: Uri, color: Int) {
        checkNotNull(context.contentResolver.openOutputStream(uri, "wt")).use { stream ->
            val image = Bitmap.createBitmap(16, 16, Bitmap.Config.ARGB_8888)
            image.eraseColor(color)
            check(image.compress(Bitmap.CompressFormat.PNG, 100, stream))
        }
    }

    @After fun removePhotos() {
        photos.forEach { context.contentResolver.delete(it, null, null) }
    }

    @Test fun creatingWithPhotoCopiesKeepsOneAttachmentOnRetry() {
        val files = selectOriginalAndCopy()
        val fields = json("title" to "산책", "memo" to "아이와 함께 걸었어요")
        val draft = requestKey()
        workspace.editor(false)
        loseResponse = true
        assertThrows(IOException::class.java) { workspace.save(fields, emptyList(), files, draft) }
        assertEquals("editor", workspace.screen)
        val attemptsBeforeRetry = uploadAttempts.size
        workspace.save(fields, emptyList(), files, draft)
        assertEquals(attemptsBeforeRetry, uploadAttempts.size)

        val first = writes.first()
        val retry = writes.last()
        assertEquals(2, writes.size)
        assertEquals(1, first.ids("photoMediaIds").size)
        assertEquals(first.ids("photoMediaIds"), retry.ids("photoMediaIds"))
        assertEquals(first.getString("idempotencyKey"), retry.getString("idempotencyKey"))
        assertEquals(fields.getString("memo"), retry.getString("memo"))
        assertEquals("detail", workspace.screen)
    }

    @Test fun editingKeepsRetainedPhotosInOrderAndAppendsOneCopy() {
        workspace.record = json("id" to "activity", "version" to 3)
        workspace.editor(true)
        val retained = listOf("existing-b", "existing-a")
        workspace.save(json("memo" to "수정한 메모"), retained, selectOriginalAndCopy(), requestKey())

        val patch = writes.single()
        val ids = patch.ids("photoMediaIds")
        assertEquals(3, ids.size)
        assertEquals(retained, ids.take(2))
        assertEquals(3, ids.distinct().size)
        assertEquals(3, patch.getInt("version"))
    }

    @Test fun replacingFailedFifthPhotoReusesTheFirstFourUploads() {
        val files = listOf(Color.RED, Color.GREEN, Color.BLUE, Color.YELLOW, Color.BLACK)
            .map { selectPhoto(it).toString() }
        val draft = requestKey()
        val fields = json("memo" to "작성 중인 메모")
        workspace.editor(false)
        failUploadAt = 5
        val error = assertThrows(PhotoAttachmentError::class.java) {
            workspace.save(fields, emptyList(), files, draft)
        }
        assertTrue(error.feedback.contains("5번"))
        assertTrue(writes.isEmpty())
        assertEquals("editor", workspace.screen)

        val replacement = selectPhoto(Color.CYAN).toString()
        val retained = uploadAttempts.take(4)
        workspace.save(fields, emptyList(), files.take(4) + replacement, draft)
        assertEquals(6, uploadAttempts.size)
        assertNotEquals(uploadAttempts[4], uploadAttempts[5])
        assertEquals(retained + uploadAttempts[5], writes.single().ids("photoMediaIds"))
        assertEquals("작성 중인 메모", writes.single().getString("memo"))
    }

    @Test fun invalidFileCanBeRemovedAndReselectedUriIsReadAgain() {
        val first = selectPhoto(Color.RED)
        val invalid = selectPhoto(Color.BLUE)
        checkNotNull(context.contentResolver.openOutputStream(invalid, "wt")).use { it.write(0) }
        val draft = requestKey()
        workspace.editor(false)
        val error = assertThrows(PhotoAttachmentError::class.java) {
            workspace.save(json("memo" to "메모"), emptyList(), listOf(first.toString(), invalid.toString()), draft)
        }
        assertTrue(error.feedback.contains("2번"))
        assertTrue(error.feedback.contains("JPG"))
        assertEquals(1, uploadAttempts.size)

        workspace.forgetUploadedPhoto(first.toString())
        writePhoto(first, Color.GREEN)
        workspace.save(json("memo" to "메모"), emptyList(), listOf(first.toString()), draft)
        assertEquals(2, uploadAttempts.size)
        assertNotEquals(uploadAttempts.first(), uploadAttempts.last())
        assertEquals(listOf(uploadAttempts.last()), writes.single().ids("photoMediaIds"))
    }

    @Test fun oversizedFileShowsSizeLimitBeforeUploading() {
        val oversized = selectPhoto(Color.BLACK)
        checkNotNull(context.contentResolver.openOutputStream(oversized, "wt")).use { stream ->
            val block = ByteArray(1024 * 1024)
            repeat(10) { stream.write(block) }
            stream.write(0)
        }
        workspace.editor(false)
        val error = assertThrows(PhotoAttachmentError::class.java) {
            workspace.save(json("memo" to "메모"), emptyList(), listOf(oversized.toString()), requestKey())
        }
        assertTrue(error.feedback.contains("1번"))
        assertTrue(error.feedback.contains("10MB"))
        assertTrue(uploadAttempts.isEmpty())
        assertEquals("editor", workspace.screen)
    }

    private fun jpeg(width: Int, height: Int, orientation: Int? = null): ByteArray {
        val file = java.io.File.createTempFile("qa-photo", ".jpg", context.cacheDir)
        try {
            val image = Bitmap.createBitmap(width, height, Bitmap.Config.RGB_565)
            image.eraseColor(Color.rgb(90, 140, 200))
            file.outputStream().use { check(image.compress(Bitmap.CompressFormat.JPEG, 92, it)) }
            image.recycle()
            if (orientation != null) android.media.ExifInterface(file.path).apply {
                setAttribute(android.media.ExifInterface.TAG_ORIENTATION, orientation.toString())
                saveAttributes()
            }
            return file.readBytes()
        } finally { file.delete() }
    }

    private fun size(bytes: ByteArray): Pair<Int, Int> {
        val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
        android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        return bounds.outWidth to bounds.outHeight
    }

    @Test fun cameraSizedPhotoIsReducedToTheSizeTheServerKeepsBeforeUpload() {
        val original = jpeg(4000, 3000)
        val prepared = preparePhoto(original)
        assertEquals(maxPhotoEdge to 1536, size(prepared))
        assertEquals("image/jpeg", photoType(prepared))
        assertTrue("The reduced photo must be smaller to send", prepared.size < original.size)
        // The same photo always yields the same bytes, so a repeated upload keeps its key.
        assertArrayEquals(prepared, preparePhoto(original))
    }

    @Test fun photoWithinTheLimitIsSentUntouched() {
        val small = jpeg(1600, 1200)
        assertSame(small, preparePhoto(small))
    }

    @Test fun reducedPhotoIsTurnedUprightBecauseReencodingDropsTheOrientationMark() {
        val sideways = jpeg(4000, 3000, android.media.ExifInterface.ORIENTATION_ROTATE_90)
        assertEquals(1536 to maxPhotoEdge, size(preparePhoto(sideways)))
    }

    @Test fun photoWithMoreThanTwentyMegapixelsIsReducedInsteadOfRefused() {
        // 24 megapixels: the server refuses the original as unreadable; reduced on the phone it is accepted.
        val large = jpeg(6000, 4000)
        assertEquals(maxPhotoEdge to 1365, size(preparePhoto(large)))
    }
}
