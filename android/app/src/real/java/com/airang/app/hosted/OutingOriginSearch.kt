package com.airang.app.hosted

import android.content.Context
import android.net.Uri
import androidx.compose.runtime.*
import androidx.core.content.edit
import com.airang.app.domain.OutingOrigin
import com.airang.app.domain.OutingTravelMode
import java.text.Normalizer
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject

private val stationId = Regex("krrail:[0-9a-f]{24}")
private val travelLimits = setOf(30, 60, 90)
private const val reselectMessage = "출발 위치를 다시 선택해주세요."

private data class LocatedOrigin(
    val display: OutingOrigin,
    val latitude: Double,
    val longitude: Double,
    val legacyStation: Boolean,
)

private fun JSONObject.toOrigin(legacyStation: Boolean): LocatedOrigin {
    val id = requireNotNull(textOrNull("id"))
    if (legacyStation) require(stationId.matches(id))
    val name = requireNotNull(textOrNull("name"))
    val address = requireNotNull(textOrNull(if (legacyStation) "line" else "address"))
    val latitude = (get("latitude") as Number).toDouble()
    val longitude = (get("longitude") as Number).toDouble()
    require(latitude in -90.0..90.0 && longitude in -180.0..180.0)
    return LocatedOrigin(OutingOrigin(id, name, address), latitude, longitude, legacyStation)
}

/** Address search results and origin coordinates live in the current family workspace only. */
internal class OutingOriginSearch(
    f: FamilyWorkspace,
    private val changed: () -> Unit,
) {
    private val get = f::get
    private val prefs = f.context.getSharedPreferences("hosted-account-ui", Context.MODE_PRIVATE)
    private val prefix = "${f.user}/${f.family.family.id}"
    private val idKey = "$prefix/transit-station-id"
    private val minutesKey = "$prefix/travel-minutes"
    private val modeKey = "$prefix/travel-mode"
    private val reselectKey = "$prefix/transit-reselect"
    private var restoreId = prefs.getString(idKey, null)

    var query by mutableStateOf("")
        private set
    private var confirmed by mutableStateOf<LocatedOrigin?>(null)
    private var matches by mutableStateOf<List<LocatedOrigin>?>(null)
    val selected get() = confirmed?.display
    val options get() = matches?.map { it.display }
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
    private var travelMode by mutableStateOf(
        OutingTravelMode.entries.firstOrNull { it.wire == prefs.getString(modeKey, null) } ?: OutingTravelMode.TRANSIT
    )
    val mode get() = travelMode
    private var stationOnly by mutableStateOf(false)
    val availabilityHint: String? get() = when {
        !stationOnly -> null
        mode == OutingTravelMode.TRANSIT -> "현재 서버에서는 지하철역을 출발 위치로 선택할 수 있어요."
        else -> "현재 서버에서는 역에서 출발하는 대중교통만 지원해요. 이동수단에서 대중교통을 선택해주세요."
    }
    val canSearch get() = confirmed?.let { !it.legacyStation || mode == OutingTravelMode.TRANSIT } == true

    init {
        val aliasesKey = "$prefix/outing-stations"
        val legacySelection = !prefs.getString("$aliasesKey/selected", null).isNullOrBlank()
        if ((restoreId != null && !stationId.matches(restoreId.orEmpty())) || (restoreId == null && legacySelection)) {
            restoreId = null
            prefs.edit { remove(idKey); putBoolean(reselectKey, true) }
        }
        if (prefs.contains(aliasesKey) || prefs.contains("$aliasesKey/selected")) prefs.edit {
            remove(aliasesKey)
            remove("$aliasesKey/selected")
        }
        if (prefs.getBoolean(reselectKey, false)) message = reselectMessage
    }

    fun edit(value: String) {
        if (query == value) return
        clear()
        query = value
    }

    fun clear() {
        revision++
        restoreId = null
        confirmed = null
        query = ""
        matches = null
        loading = false
        message = null
        canRetry = false
        if (prefs.contains(idKey) || prefs.contains(reselectKey)) prefs.edit { remove(idKey); remove(reselectKey) }
        changed()
    }

    fun choose(option: OutingOrigin) {
        val match = matches?.firstOrNull { it.display == option } ?: return
        revision++
        select(match)
        prefs.edit {
            if (match.legacyStation) putString(idKey, option.id) else remove(idKey)
            remove(reselectKey)
        }
        changed()
    }

    private fun select(option: LocatedOrigin) {
        confirmed = option
        query = option.display.name
        matches = null
        restoreId = null
        loading = false
        canRetry = false
        message = null
    }

    fun setMode(value: OutingTravelMode) {
        if (value == mode) return
        travelMode = value
        prefs.edit { putString(modeKey, value.wire) }
        // A restored station from an older install can be searched as an address on upgraded servers.
        if (confirmed?.legacyStation == true && value != OutingTravelMode.TRANSIT && !stationOnly) {
            val name = query
            clear()
            query = name
            return
        }
        revision++
        matches = null
        loading = false
        canRetry = false
        message = null
        changed()
    }

    fun setMinutes(value: Int) {
        if (value !in travelLimits || value == minutes) return
        travelMinutes = value
        prefs.edit { putInt(minutesKey, value) }
        changed()
    }

    fun routeQuery(): String? {
        val origin = confirmed ?: return null
        if (!canSearch) return null
        return if (origin.legacyStation) {
            "originStationId=${Uri.encode(origin.display.id)}&maxTravelMinutes=$minutes"
        } else {
            "originLatitude=${origin.latitude}&originLongitude=${origin.longitude}&travelMode=${mode.wire}&maxTravelMinutes=$minutes"
        }
    }

    fun invalidateSelection() {
        clear()
        message = reselectMessage
        prefs.edit { putBoolean(reselectKey, true) }
    }

    fun retry() {
        if (!canRetry) return
        message = null
        canRetry = false
        revision++
    }

    /** The legacy search is used only after the new endpoint explicitly reports it is missing. */
    private suspend fun search(text: String, version: Int) {
        val params = "?query=${Uri.encode(text)}&limit=20"
        val origins = try {
            get("transit/origins$params")
        } catch (e: ApiError) {
            if (e.status != 404 && e.status != 501) throw e
            if (revision != version) return
            stationOnly = true
            if (mode == OutingTravelMode.TRANSIT) {
                val stations = get("transit/stations$params")
                if (revision == version) matches = stations.getJSONArray("items").rows().map { it.toOrigin(true) }
            }
            return
        }
        if (revision == version) {
            stationOnly = false
            matches = origins.getJSONArray("items").rows().map { it.toOrigin(false) }
        }
    }

    /** Leaving conditions cancels the debounce and in-flight origin lookup. */
    suspend fun lookup() {
        if (selected != null) return
        val id = restoreId
        val text = Normalizer.normalize(query.trim(), Normalizer.Form.NFC)
        val length = text.codePointCount(0, text.length)
        if (id == null && length !in 2..80) {
            if (length > 80) message = "출발 위치를 80자 이내로 입력해주세요."
            return
        }
        val version = revision
        loading = true
        try {
            if (id == null) {
                delay(450L)
                if (version == revision) search(text, version)
            } else {
                val option = get("transit/stations/${Uri.encode(id)}").toOrigin(true)
                if (version == revision) {
                    check(option.display.id == id)
                    if (mode == OutingTravelMode.TRANSIT) select(option)
                    else {
                        clear()
                        query = option.display.name
                    }
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (revision != version) return
            if (id != null && e is ApiError && e.code in setOf("INVALID_STATION_ID", "STATION_NOT_FOUND")) {
                invalidateSelection()
            } else {
                canRetry = !(e is ApiError && e.code in setOf("TRANSIT_QUOTA_EXCEEDED", "TRANSIT_NOT_CONFIGURED"))
                message = when {
                    e is ApiError && e.code == "TRANSIT_QUOTA_EXCEEDED" -> "오늘의 출발 위치 조회 한도를 모두 사용했어요."
                    e is ApiError && e.code == "TRANSIT_NOT_CONFIGURED" -> "출발 위치 검색을 준비하고 있어요."
                    e is ApiError && e.status == 429 -> "검색 요청이 많아요. 잠시 후 다시 시도해주세요."
                    else -> "출발 위치를 불러오지 못했어요. 연결을 확인하고 다시 시도해주세요."
                }
            }
        } finally {
            if (version == revision) loading = false
        }
    }
}
