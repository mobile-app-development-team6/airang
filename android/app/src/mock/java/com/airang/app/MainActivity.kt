package com.airang.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import com.airang.app.data.*
import com.airang.app.ui.*

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Dark icons on the light theme, light icons on the dark one; the app paints the bars' background itself.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.auto(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.auto(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT),
        )
        val identity = ViewModelProvider(this, object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T {
                val legacy = getSharedPreferences("airang_records_v1", MODE_PRIVATE).contains("records") ||
                    getSharedPreferences("airang_session_v1", MODE_PRIVATE).contains("session")
                val repository = if (BuildConfig.MOCK_MODE) MockIdentityRepository(LocalIdentityStorage(application), legacyInstallation = legacy) else UnconfiguredIdentityRepository()
                return IdentityViewModel(repository, LocalIdentityDraftStorage(application)) as T
            }
        })[IdentityViewModel::class.java]
        setContent {
            AirangTheme {
                AirangLaunch {
                    AirangRoot(identity, createStoryModel = { family, play ->
                        val storage = LocalStoryStorage(application, "airang_stories_${family.familyId}", play.connection)
                        val repository = MockStoryRepository(storage, family.userId)
                        val files = StoryFiles(application, family.familyId)
                        StoryViewModel(repository, com.airang.app.domain.DemoStoryCatalog,
                            MockSentenceAudioProvider(application, files, repository), MockFamilyVoiceProvider(),
                            AndroidStoryAudio(application, files), files, play.repository, family, online = { play.connection?.state?.value?.offline != true }).also { model -> model.connectSettings(play.favorites) { play.preferences.getBoolean("allowAI", true) } }
                    }, createOutingModel = { family, play ->
                        OutingViewModel(MockOutingRepository(LocalOutingStorage(application, "airang_outings_${family.familyId}"), family.userId), play.repository, family).also { it.connectFavorites(play.favorites) }
                    }) { family ->
                        val connection = MockConnection(application, family.familyId, family.recordsName)
                        AirangViewModel(application, MockRepository(LocalRecordStorage(application, family.recordsName, connection), authorId = family.userId),
                            SessionStorage(application, family.sessionName), familyContext = family, connection = connection)
                    }
                }
            }
        }
    }
}
