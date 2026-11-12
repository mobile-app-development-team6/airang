package com.airang.app

import android.app.Application
import android.provider.Settings
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.airang.app.data.*
import com.airang.app.domain.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

data class AppState(
    val screen: Screen = Screen.HOME,
    val draft: PlayDraft? = null,
    val records: List<ActivityRecord> = emptyList(),
    val recordsLoading: Boolean = false,
    val recordsError: String? = null,
    val message: String? = null,
)

val RootScreens = setOf(Screen.HOME, Screen.TOGETHER, Screen.RECORDS, Screen.MY)

class AirangViewModel @JvmOverloads constructor(
    application: Application,
    private val repository: AirangRepository = if (BuildConfig.MOCK_MODE) {
        MockRepository(LocalRecordStorage(application))
    } else {
        UnconfiguredRealRepository()
    },
    private val session: SessionStorage = SessionStorage(application),
) : AndroidViewModel(application) {
    private val restored = if (BuildConfig.MOCK_MODE) {
        session.load(Settings.Global.getInt(application.contentResolver, Settings.Global.BOOT_COUNT, 0))
    } else {
        RestoredSession()
    }
    private val _state = MutableStateFlow(AppState(
        screen = restored.screen.takeIf { it in RootScreens } ?: Screen.HOME,
        draft = restored.draft,
    ))
    val state = _state.asStateFlow()
    private var recordsJob: Job? = null

    init {
        if (BuildConfig.MOCK_MODE) loadRecords()
    }

    fun tab(screen: Screen) {
        if (!BuildConfig.MOCK_MODE) return
        if (screen !in RootScreens) {
            comingSoon(screen.title)
            return
        }
        _state.value = _state.value.copy(screen = screen, message = null)
        // Keep existing drafts/conditions intact while only migrating root screens.
        session.save(restored.copy(screen = screen))
        if (screen == Screen.HOME) loadRecords()
    }

    fun back() = tab(Screen.HOME)
    fun openConditions() = comingSoon("함께 놀이")
    fun resumeDraft() = comingSoon("놀이 이어 하기")
    fun comingSoon(feature: String) {
        _state.value = _state.value.copy(message = "$feature 기능을 준비하고 있어요.")
    }
    fun clearMessage(message: String) {
        if (_state.value.message == message) _state.value = _state.value.copy(message = null)
    }

    fun loadRecords() {
        if (!BuildConfig.MOCK_MODE) return
        recordsJob?.cancel()
        _state.value = _state.value.copy(recordsLoading = true, recordsError = null)
        recordsJob = viewModelScope.launch {
            try {
                val records = repository.records()
                _state.value = _state.value.copy(records = records, recordsLoading = false)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                _state.value = _state.value.copy(recordsLoading = false,
                    recordsError = error.message ?: "기록을 불러오지 못했어요.")
            }
        }
    }
}
