package com.airang.app.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.airang.app.domain.OutingScreen
import com.airang.app.domain.OutingConditions

@Composable internal fun StationPicker(stations: List<String>, selected: String, enabled: Boolean,
    addHint: String, select: (String) -> Unit, add: (String) -> Unit) {
    var menu by remember { mutableStateOf(false) }
    var adding by rememberSaveable { mutableStateOf(false) }
    var input by rememberSaveable { mutableStateOf("") }
    AText("출발 기준역", 14, true)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.weight(1f)) {
            Box(Modifier.fillMaxWidth().background(Color.White, RoundedCornerShape(12.dp))
                .clickable(enabled = enabled && stations.isNotEmpty(), role = Role.DropdownList) { menu = true }
                .heightIn(min = 52.dp).padding(14.dp)) {
                AText(selected.ifEmpty { "기준역 선택" })
            }
            DropdownMenu(menu, { menu = false }) {
                stations.forEach { station -> DropdownMenuItem(text = { AText(station) }, onClick = { menu = false; select(station) }) }
            }
        }
        FilledTonalButton(
            onClick = { input = ""; adding = true },
            enabled = enabled,
            modifier = Modifier.heightIn(min = 52.dp),
            shape = RoundedCornerShape(12.dp),
            colors = ButtonDefaults.filledTonalButtonColors(
                containerColor = lerp(AirangColors.Soft, AirangColors.Primary, 0.12f),
                contentColor = lerp(AirangColors.Primary, AirangColors.Ink, 0.35f)
            ),
            border = BorderStroke(1.dp, if (enabled) AirangColors.Primary.copy(alpha = 0.22f) else AirangColors.Line),
            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp)
        ) { AText("＋ 기준역 추가", 14, true, LocalContentColor.current) }
    }
    if (adding) {
        val name = OutingConditions.stationName(input)
        val duplicate = stations.any { it.equals(name, ignoreCase = true) }
        val hint = when {
            duplicate -> "이미 추가한 기준역이에요."
            input.isNotBlank() && name == null -> "역 이름을 30자 이내로 입력해주세요."
            else -> addHint
        }
        AlertDialog(onDismissRequest = { adding = false }, title = { AText("출발 기준역 추가", 18, true) },
            text = { AirangField("역 이름", input, { input = it }, hint, singleLine = true,
                error = duplicate || (input.isNotBlank() && name == null), placeholder = "예: 사당역") },
            confirmButton = { TextButton(enabled = enabled && name != null && !duplicate, onClick = {
                name?.let(add); adding = false
            }) { AText("추가") } }, dismissButton = { TextButton(onClick = { adding = false }) { AText("취소") } })
    }
}

@Composable internal fun PlacePager(page: Int, hasNext: Boolean, enabled: Boolean,
    previous: () -> Unit, next: () -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
        TextButton(onClick = previous, enabled = enabled && page > 0) { Text("이전 페이지") }
        AText("${page + 1}페이지", 14, true)
        TextButton(onClick = next, enabled = enabled && hasNext) { Text("다음 페이지") }
    }
}

@Composable internal fun OutingFrame(screen: OutingScreen, mode: String, enabled: Boolean, back: () -> Unit,
    footer: @Composable () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    Box(Modifier.fillMaxSize().background(Color.White).windowInsetsPadding(WindowInsets.safeDrawing).imePadding(),contentAlignment=Alignment.TopCenter) {
        Column(Modifier.widthIn(max=600.dp).fillMaxSize().background(AirangColors.Canvas).testTag("screen_${screen.specId}")) {
            Row(Modifier.fillMaxWidth().heightIn(min=56.dp).padding(end=16.dp),verticalAlignment=Alignment.CenterVertically) {
                IconButton(onClick=back,enabled=enabled,modifier=Modifier.testTag("outing_back")) { SvgAsset("pl01_icon_back",24.dp,description="뒤로") }
                AText(screen.title,18,true,modifier=Modifier.weight(1f));AText(mode,10,color=AirangColors.Muted)
            }
            content()
            footer()
        }
    }
}

@Composable internal fun OutingAreaPicker(label: String, values: List<String>, current: String, enabled: Boolean, select: (String) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    AText(label, 14, true)
    Box {
        OutlinedButton(onClick = { expanded = true }, enabled = enabled, modifier = Modifier.fillMaxWidth()) { Text(current) }
        DropdownMenu(expanded, { expanded = false }) {
            values.forEach { value -> DropdownMenuItem(text = { AText(value) }, onClick = { expanded = false; select(value) }) }
        }
    }
}
