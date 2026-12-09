package com.airang.app

import android.app.Application
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.lifecycle.ViewModelStore
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.data.*
import com.airang.app.domain.*
import com.airang.app.ui.*
import kotlinx.coroutines.runBlocking
import org.junit.*
import org.junit.Assert.*
import java.util.UUID

class ConnectionRecoveryTest {
    @get:Rule val compose = createComposeRule()
    private val app = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as Application
    private val family = UUID.randomUUID().toString()
    private val recordsName = "test_records_$family"
    private val storyName = "airang_stories_$family"
    private val sessionName = "test_session_$family"
    private val store = ViewModelStore()

    @After fun close() {
        onMain { store.clear() }
        listOf(recordsName, storyName, sessionName, "airang_mock_connection_$family").forEach(app::deleteSharedPreferences)
    }

    @Test fun offlineWritesSurviveRestartAndEachRetryConsumesOnlyItsOwnId() {
        val connection = MockConnection(app, family, recordsName)
        connection.setOffline(true)
        val records = LocalRecordStorage(app, recordsName, connection)
        val story = LocalStoryStorage(app, storyName, connection)
        val record = ActivityRecord("visit", "", "가족 산책", 100, 0, "", "", kind = "기억")
        val clip = RecordedClip("voice", 5000, 1000)
        runBlocking {
            records.write(listOf(record))
            records.write(listOf(record.copy(memo = "수정")))
            story.write(StoryLibrary(recordings = mapOf("me/moon/moon-2" to clip)))
        }
        val restored = MockConnection(app, family, recordsName)
        assertEquals(2, restored.state.value.count)
        assertFalse(restored.retry(false, record.id))
        val vm = onMain {
            AirangViewModel(app, MockRepository(records, 0), SessionStorage(app, sessionName), connection = restored)
                .also { store.put("recovery", it); it.openExtra(Screen.CONNECTION) }
        }
        compose.setContent { AirangTheme { AirangApp(vm) } }
        compose.onNodeWithTag("screen_ER-03").assertExists()
        compose.onAllNodesWithText("다시 시도")[0].assertIsNotEnabled()
        compose.onNodeWithText("다시 연결 확인").performClick()
        compose.onAllNodesWithText("다시 시도")[0].performScrollTo().performClick()
        compose.waitUntil { restored.state.value.count == 1 }
        compose.onNodeWithText("다시 시도").performScrollTo().performClick()
        compose.waitUntil { restored.state.value.count == 0 }
        assertEquals(0, MockConnection(app, family, recordsName).state.value.count)
        runBlocking {
            assertEquals("수정", records.read().single().memo)
            assertEquals(clip, story.read().recordings["me/moon/moon-2"])
        }
    }
}
