package com.airang.app.hosted

import androidx.compose.runtime.Composable
import com.airang.app.ui.*

@Composable internal fun ParticipantPicker(children: List<Child>, first: String, others: List<String>,
    enabled: Boolean, change: (String, List<String>) -> Unit) {
    AText(if (children.size > 1) "함께한 아이 · 여러 명 선택 가능" else "함께한 아이", 14, true)
    val selected = children.map { it.id }.filter { it == first || it in others }
    children.forEach { child ->
        val checked = child.id in selected
        Toggle(child.name, checked, enabled && (!checked || selected.size > 1)) {
            val ids = children.map { it.id }.filter { if (it == child.id) !checked else it in selected }
            change(ids.first(), ids.drop(1))
        }
    }
}
