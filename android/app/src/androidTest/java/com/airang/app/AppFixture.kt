package com.airang.app

import android.app.Application
import android.graphics.Bitmap
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.SoftwareKeyboardController
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.lifecycle.ViewModelStore
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.data.*
import com.airang.app.ui.*
import java.io.File
import java.util.UUID
import java.util.concurrent.FutureTask

internal fun <T> onMain(block: () -> T): T {
    val task = FutureTask(block)
    InstrumentationRegistry.getInstrumentation().runOnMainSync(task)
    return task.get()
}

internal class AppFixture(val compose: ComposeContentTestRule) {
    val application = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as Application
    private val prefix = "issue7_test_${UUID.randomUUID()}"
    val recordsName = "${prefix}_records"
    val sessionName = "${prefix}_session"
    val storage = LocalRecordStorage(application, recordsName)
    val session = SessionStorage(application, sessionName)
    val repository = MockRepository(storage, latencyMs = 30)
    var now = 1_000L
    private val stores = mutableListOf<ViewModelStore>()
    private val files = mutableListOf<File>()
    private lateinit var current: androidx.compose.runtime.MutableState<AirangViewModel>
    val model get() = current.value
    private var focus: FocusManager? = null
    private var keyboard: SoftwareKeyboardController? = null
    private fun newModel() = AirangViewModel(application, repository, SessionStorage(application, sessionName), { now }, 7)
        .also { model -> stores += ViewModelStore().also { it.put("test", model) } }
    fun mount(opening: Boolean = false) {
        onMain { current = mutableStateOf(newModel()) }
        compose.setContent {
            focus = LocalFocusManager.current
            keyboard = LocalSoftwareKeyboardController.current
            AirangTheme {
                if (opening) AirangLaunch { AirangApp(current.value) } else AirangApp(current.value)
            }
        }
    }
    fun recreate() = onMain {
        stores.forEach { it.clear() }
        current.value = newModel()
    }
    fun hideKeyboard() = compose.runOnIdle { focus?.clearFocus(); keyboard?.hide() }
    fun waitFor(predicate: () -> Boolean) = compose.waitUntil(10_000, predicate)
    fun screen(id: String) = waitFor { compose.onAllNodesWithTag("screen_$id").fetchSemanticsNodes().isNotEmpty() }
    fun text(text: String) = waitFor { compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty() }
    fun click(text: String) = compose.onNodeWithText(text).performScrollTo().performClick()
    fun primary() = compose.onNodeWithTag("primary_action").performClick()
    fun shot(name: String = model.state.value.screen.specId, top: Boolean = true) {
        hideKeyboard()
        if (top) compose.onAllNodes(hasScrollAction()).onFirst().performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, -10000f) }
        compose.mainClock.advanceTimeBy(500)
        compose.waitForIdle()
        val file = File(application.filesDir, "issue7-screenshots/$name.png")
        file.parentFile!!.mkdirs()
        file.outputStream().use {
            compose.onNodeWithTag("screen_${model.state.value.screen.specId}").captureToImage().asAndroidBitmap()
                .compress(Bitmap.CompressFormat.PNG, 100, it)
        }
    }
    fun testImage(): File = File(application.cacheDir, "$prefix.png").also { file ->
        files += file
        file.outputStream().use { Bitmap.createBitmap(8, 8, Bitmap.Config.ARGB_8888).apply { eraseColor(android.graphics.Color.MAGENTA) }
            .compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
    fun close() {
        onMain { stores.forEach { it.clear() } }
        application.deleteSharedPreferences(recordsName)
        application.deleteSharedPreferences(sessionName)
        files.forEach { it.delete() }
    }
}
