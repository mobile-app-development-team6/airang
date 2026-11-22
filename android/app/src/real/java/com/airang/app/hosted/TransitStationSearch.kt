package com.airang.app.hosted

import android.content.Context
import android.net.Uri
import androidx.compose.runtime.*
import androidx.core.content.edit
import com.airang.app.domain.OutingStation
import java.text.Normalizer
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject

private val stationId = Regex("krrail:[0-9a-f]{24}")
private val travelLimits = setOf(30, 60, 90)
private const val reselectMessage = "저장한 기준역을 다시 선택해주세요."

private fun JSONObject.toStation(): OutingStation {
    val id = getString("id")
    val name = getString("name")
    val line = getString("line")
    require(stationId.matches(id) && name.isNotBlank() && line.isNotBlank())
    return OutingStation(id, name, line)
}

/** The official station ID is the only station information retained between visits. */
internal class TransitStationSearch(
    f: FamilyWorkspace,
    private val changed: () -> Unit,
) {
    private val get = f::get
    private val prefs = f.context.getSharedPreferences("hosted-account-ui", Context.MODE_PRIVATE)
    private val prefix = "${f.user}/${f.family.family.id}"
    private val idKey = "$prefix/transit-station-id"
    private val minutesKey = "$prefix/travel-minutes"
    private val reselectKey = "$prefix/transit-reselect"
    private var restoreId = prefs.getString(idKey, null)

    var query by mutableStateOf("")
        private set
    var selected by mutableStateOf<OutingStation?>(null)
        private set
    var options by mutableStateOf<List<OutingStation>?>(null)
        private set
    var loading by mutableStateOf(false)
        private set
    var message by mutableStateOf<String?>(null)
        private set
    var canRetry by mutableStateOf(false)
        private set
    var revision by mutableIntStateOf(0)
        private set
    private var travelMinutes by mutableIntStateOf(prefs.getInt(minutesKey, 60).takeIf { it in travelLimits } ?: 60)
    val minutes get() = travelMinutes
    var requiresSelection by mutableStateOf(prefs.getBoolean(reselectKey, false))
        private set

    // Prevent an unconfirmed name or failed restoration from silently becoming an unfiltered search.
    val canSearch get() = selected != null || (query.isBlank() && restoreId == null && !requiresSelection)

    init {
        val aliasesKey = "$prefix/outing-stations"
        val legacySelection = !prefs.getString("$aliasesKey/selected", null).isNullOrBlank()
        if ((restoreId != null && !stationId.matches(restoreId.orEmpty())) || (restoreId == null && legacySelection)) {
            requiresSelection = true
            restoreId = null
            prefs.edit { remove(idKey); putBoolean(reselectKey, true) }
        }
        if (prefs.contains(aliasesKey) || prefs.contains("$aliasesKey/selected")) prefs.edit {
            remove(aliasesKey)
            remove("$aliasesKey/selected")
        }
        if (requiresSelection) message = reselectMessage
    }

    fun edit(value: String) {
        if (query == value) return
        clear()
        query = value
    }

    fun clear() {
        revision++
        restoreId = null
        requiresSelection = false
        selected = null
        query = ""
        options = null
        loading = false
        message = null
        canRetry = false
        if (prefs.contains(idKey) || prefs.contains(reselectKey)) prefs.edit { remove(idKey); remove(reselectKey) }
        changed()
    }

    fun choose(option: OutingStation) {
        if (option !in options.orEmpty()) return
        revision++
        select(option)
        prefs.edit { putString(idKey, option.id); remove(reselectKey) }
        changed()
    }

    private fun select(option: OutingStation) {
        selected = option
        query = option.name
        options = null
        restoreId = null
        loading = false
        requiresSelection = false
        canRetry = false
        message = null
    }

    fun setMinutes(value: Int) {
        if (value !in travelLimits || value == minutes) return
        travelMinutes = value
        prefs.edit { putInt(minutesKey, value) }
        changed()
    }

    fun invalidateSelection() {
        clear()
        requiresSelection = true
        message = reselectMessage
        prefs.edit { putBoolean(reselectKey, true) }
    }

    fun retry() {
        if (!canRetry) return
        message = null
        canRetry = false
        revision++
    }

    /** Called from the conditions screen so leaving it cancels its debounce and network read. */
    suspend fun lookup() {
        if (selected != null) return
        val id = restoreId
        val text = Normalizer.normalize(query.trim(), Normalizer.Form.NFC)
        val length = text.codePointCount(0, text.length)
        if (id == null && length !in 2..80) {
            if (length > 80) message = "역 이름을 80자 이내로 입력해주세요."
            return
        }
        val version = revision
        loading = true
        try {
            if (id == null) {
                delay(450L)
                if (version != revision) return
                val result = get("transit/stations?query=${Uri.encode(text)}&limit=20")
                if (version == revision) options = result.getJSONArray("items").rows().map { it.toStation() }
            } else {
                val option = get("transit/stations/${Uri.encode(id)}").toStation()
                if (version == revision) {
                    check(option.id == id)
                    select(option)
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (revision != version) return
            if (id != null && e is ApiError && e.code in setOf("INVALID_STATION_ID", "STATION_NOT_FOUND")) {
                invalidateSelection()
            } else {
                canRetry = true
                message = if (e is ApiError && e.status == 429) "역 조회 요청이 많아요. 잠시 후 다시 시도해주세요."
                    else "역 정보를 불러오지 못했어요. 연결을 확인하고 다시 시도해주세요."
            }
        } finally {
            if (version == revision) loading = false
        }
    }
}
