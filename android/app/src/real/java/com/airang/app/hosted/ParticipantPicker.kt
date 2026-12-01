package com.airang.app.hosted

import androidx.compose.runtime.Composable
import com.airang.app.ui.*

@Composable internal fun ParticipantPicker(children: List<Child>, first: String, others: List<String>,
    enabled: Boolean, change: (String, List<String>) -> Unit) {
    AText(if (children.size > 1) "함께한 아이 · 한 명 이상 선택" else "함께한 아이", 14, true)
    val available = children.map { it.id }.toSet()
    val selected = (listOf(first) + others).distinct().filter { it in available }
    children.forEach { child ->
        val checked = child.id in selected
        Toggle(child.name, checked, enabled, requiredSelection = checked && selected.size == 1) {
            val ids = if (checked) selected - child.id else selected + child.id
            change(ids.first(), ids.drop(1))
        }
    }
}
