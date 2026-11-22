package com.airang.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.airang.app.domain.OutingScreen
import com.airang.app.domain.OutingStation

@Composable internal fun OutingSearchIntro() {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            AText("주말에는\n어디로 가볼까요?", 26, true, modifier = Modifier.semantics { heading() })
            AText("우리 가족에게 맞는 곳을 찾아요.", 14, color = AirangColors.Secondary)
        }
        SvgAsset("outing_pin_96", 72.dp)
    }
}

@Composable internal fun StationAutocomplete(
    query: String,
    selected: OutingStation?,
    options: List<OutingStation>?,
    loading: Boolean,
    error: String?,
    enabled: Boolean,
    onQueryChange: (String) -> Unit,
    onSelect: (OutingStation) -> Unit,
    onRetry: (() -> Unit)? = null,
    onClear: () -> Unit = { onQueryChange("") },
) {
    val focus = LocalFocusManager.current
    val shape = RoundedCornerShape(14.dp)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        AText("출발 기준역", 15, true, modifier = Modifier.semantics { heading() })
        OutlinedTextField(
            value = selected?.name ?: query,
            onValueChange = onQueryChange,
            enabled = enabled,
            singleLine = true,
            modifier = Modifier.fillMaxWidth().testTag("outing_station_input")
                .semantics { contentDescription = "출발 기준역" },
            textStyle = MaterialTheme.typography.bodyLarge.copy(fontSize = 15.sp, color = AirangColors.Ink),
            placeholder = { AText("역 이름 검색", color = AirangColors.Muted) },
            trailingIcon = if (query.isNotEmpty() || selected != null) ({
                TextButton(onClick = onClear, enabled = enabled, modifier = Modifier.testTag("outing_station_clear")) {
                    AText("지우기", 12, color = AirangColors.Primary)
                }
            }) else null,
            shape = shape,
            colors = OutlinedTextFieldDefaults.colors(
                focusedContainerColor = Color.White, unfocusedContainerColor = Color.White,
                focusedBorderColor = AirangColors.Primary, unfocusedBorderColor = AirangColors.Line,
            ),
        )
        if (selected == null && !loading && error == null && !options.isNullOrEmpty()) {
            // A bounded list stays anchored below the editable field while the keyboard is open.
            LazyColumn(Modifier.fillMaxWidth().heightIn(max = 204.dp).clip(shape)
                .background(Color.White).testTag("outing_station_options")) {
                items(options, key = { it.id }) { option ->
                    Column(Modifier.fillMaxWidth()
                        .clickable(enabled = enabled, role = Role.Button) {
                            onSelect(option)
                            focus.clearFocus()
                        }
                        .testTag("outing_station_${option.id}")
                        .heightIn(min = 52.dp).padding(horizontal = 16.dp, vertical = 8.dp)) {
                        AText(option.name, 14, true)
                        AText(option.line, 12, color = AirangColors.Secondary)
                    }
                    HorizontalDivider(color = AirangColors.Line)
                }
            }
        } else {
            val status = when {
                error != null -> error
                loading -> "역 정보를 확인하고 있어요."
                selected != null -> selected.line
                options?.isEmpty() == true && query.trim().length >= 2 ->
                    "검색 결과가 없어요. 역 이름을 확인해주세요."
                else -> "역 이름을 두 글자 이상 입력하고 노선을 골라주세요."
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxWidth()) {
                if (loading) CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 2.dp)
                AText(status, 12, color = if (selected != null) AirangColors.Primary else AirangColors.Secondary,
                    modifier = Modifier.weight(1f)
                        .testTag(if (selected != null) "outing_station_selected" else "outing_station_status")
                        .semantics { liveRegion = LiveRegionMode.Polite })
                if (error != null && onRetry != null) LinkButton("다시 시도", onRetry, enabled = enabled)
            }
        }
    }
}

@Composable internal fun TravelTimePicker(minutes: Int, enabled: Boolean, select: (Int) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        AText("이동할 수 있는 시간", 15, true, modifier = Modifier.semantics { heading() })
        Row(Modifier.fillMaxWidth().selectableGroup(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(30, 60, 90).forEach { value ->
                val active = enabled && value == minutes
                val label = if (value == 60) "1시간" else "${value}분"
                Box(Modifier.weight(1f).heightIn(min = 48.dp).clip(RoundedCornerShape(12.dp))
                    .background(if (!enabled) AirangColors.Line else if (active) AirangColors.Soft else Color.White)
                    .selectable(selected = active, enabled = enabled, role = Role.RadioButton) { select(value) }
                    .testTag("outing_travel_$value").padding(vertical = 12.dp, horizontal = 4.dp),
                    contentAlignment = Alignment.Center) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (active) AText("✓ ", 14, true, AirangColors.Primary, Modifier.clearAndSetSemantics {})
                        AText(label, 14, active, if (active) AirangColors.Primary else AirangColors.Secondary,
                            align = TextAlign.Center)
                    }
                }
            }
        }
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
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        AText(label, 14, true)
        Box {
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Color.White)
                .clickable(enabled = enabled, role = Role.DropdownList) { expanded = true }
                .heightIn(min = 48.dp).padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically) {
                AText(current, modifier = Modifier.weight(1f))
                AText("▾", color = AirangColors.Primary, modifier = Modifier.clearAndSetSemantics {})
            }
            DropdownMenu(expanded, { expanded = false }) {
                values.forEach { value ->
                    DropdownMenuItem(text = { AText(value) }, onClick = { expanded = false; select(value) })
                }
            }
        }
    }
}
