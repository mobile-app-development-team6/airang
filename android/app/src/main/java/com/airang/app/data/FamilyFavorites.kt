package com.airang.app.data

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow

enum class ActivityType(val label: String) { PLAY("놀이"), STORY("동화"), OUTING("나들이") }
data class Favorite(val type: ActivityType, val id: String, val addedAt: Long)

class FamilyFavorites(context: Context, familyId: String) {
    private val prefs = context.getSharedPreferences("airang_favorites_$familyId", Context.MODE_PRIVATE)
    private fun read() = prefs.all.mapNotNull { (key, value) ->
        val type = ActivityType.entries.find { key.startsWith("${it.name}/") }
        if (type != null && value is Long) Favorite(type, key.substringAfter('/'), value) else null
    }.sortedWith(compareByDescending<Favorite> { it.addedAt }.thenBy { it.id })
    private val items = MutableStateFlow(read())
    val entries = items.asStateFlow()

    fun set(type: ActivityType, id: String, selected: Boolean, time: Long = System.currentTimeMillis()) {
        val key = "${type.name}/$id"
        val edit = prefs.edit()
        if (selected) edit.putLong(key, time) else edit.remove(key)
        edit.apply()
        items.value = read()
    }

    fun importLegacy(type: ActivityType, ids: Collection<String>) {
        val marker = "imported_${type.name}"
        if (prefs.getBoolean(marker, false)) return
        val edit = prefs.edit()
        ids.forEach { id -> edit.putLong("${type.name}/$id", 0) }
        edit.putBoolean(marker, true).apply()
        items.value = read()
    }
}
