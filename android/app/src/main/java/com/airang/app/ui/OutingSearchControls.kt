package com.airang.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.airang.app.domain.OutingScreen
import com.airang.app.domain.OutingOrigin
import com.airang.app.domain.OutingTravelMode
import com.airang.app.domain.travelLimitLabel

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

@Composable internal fun OriginAutocomplete(
    query: String,
    selected: OutingOrigin?,
    options: List<OutingOrigin>?,
    loading: Boolean,
    error: String?,
    enabled: Boolean,
    onQueryChange: (String) -> Unit,
    onSelect: (OutingOrigin) -> Unit,
    onRetry: (() -> Unit)? = null,
    onClear: () -> Unit = { onQueryChange("") },
) {
    val focus = LocalFocusManager.current
    val shape = RoundedCornerShape(14.dp)
    // The suggestions and the status line appear under the field, where the keyboard and the pinned footer can
    // cover them. While the field is in use they are scrolled into view together with it.
    val whole = remember { BringIntoViewRequester() }
    var typing by remember { mutableStateOf(false) }
    LaunchedEffect(typing, loading, error, options) {
        if (typing && selected == null && (loading || error != null || options != null)) {
            withFrameNanos { }
            whole.bringIntoView()
        }
    }
    Column(Modifier.bringIntoViewRequester(whole), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        AText("출발 위치", 15, true, modifier = Modifier.semantics { heading() })
        OutlinedTextField(
            value = selected?.name ?: query,
            onValueChange = onQueryChange,
            enabled = enabled,
            singleLine = true,
            modifier = Modifier.fillMaxWidth().testTag("outing_origin_input").onFocusChanged { typing = it.isFocused }
                .semantics { contentDescription = "출발 위치" },
            textStyle = fieldTextStyle(15, AirangColors.Ink),
            placeholder = { AText("장소명 또는 주소 검색", color = AirangColors.Muted) },
            trailingIcon = if (query.isNotEmpty() || selected != null) ({
                TextButton(onClick = onClear, enabled = enabled, modifier = Modifier.testTag("outing_origin_clear")) {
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
                .background(Color.White).testTag("outing_origin_options")) {
                items(options, key = { it.id }) { option ->
                    Column(Modifier.fillMaxWidth()
                        .clickable(enabled = enabled, role = Role.Button) {
                            onSelect(option)
                            focus.clearFocus()
                        }
                        .testTag("outing_origin_${option.id}")
                        .heightIn(min = 52.dp).padding(horizontal = 16.dp, vertical = 8.dp)) {
                        AText(option.name, 14, true)
                        if (option.address != option.name) AText(option.address, 12, color = AirangColors.Secondary)
                    }
                    HorizontalDivider(color = AirangColors.Line)
                }
            }
        } else {
            val status = when {
                error != null -> error
                loading -> "출발 위치를 찾고 있어요."
                selected != null -> if (selected.address == selected.name) "출발 위치로 선택했어요." else selected.address
                options?.isEmpty() == true && query.trim().length >= 2 ->
                    "검색 결과가 없어요. 장소명이나 주소를 확인해주세요."
                else -> "장소명이나 주소를 두 글자 이상 입력하고 목록에서 골라주세요."
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxWidth()) {
                if (loading) CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 2.dp)
                AText(status, 12, color = if (selected != null) AirangColors.Primary else AirangColors.Secondary,
                    modifier = Modifier.weight(1f)
                        .testTag(if (selected != null) "outing_origin_selected" else "outing_origin_status")
                        .semantics { liveRegion = LiveRegionMode.Polite })
                if (error != null && onRetry != null) LinkButton("다시 시도", onRetry, enabled = enabled)
            }
        }
    }
}

@Composable internal fun TravelModePicker(mode: OutingTravelMode, enabled: Boolean, select: (OutingTravelMode) -> Unit) {
    TravelOptions("이동수단", OutingTravelMode.entries, mode, enabled, label = { it.label },
        tag = { "outing_mode_${it.wire}" }, select = select)
}

@Composable internal fun TravelTimePicker(minutes: Int, enabled: Boolean, select: (Int) -> Unit) {
    TravelOptions("이동할 수 있는 시간", listOf(30, 60, 90), minutes, enabled,
        label = ::travelLimitLabel, tag = { "outing_travel_$it" }, select = select)
}

@Composable private fun <T> TravelOptions(title: String, options: List<T>, current: T, enabled: Boolean,
    label: (T) -> String, tag: (T) -> String, select: (T) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        AText(title, 15, true, modifier = Modifier.semantics { heading() })
        Row(Modifier.fillMaxWidth().selectableGroup(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            options.forEach { value ->
                val selected = value == current
                Box(Modifier.weight(1f).heightIn(min = 48.dp).clip(RoundedCornerShape(12.dp))
                    .background(if (!enabled) AirangColors.Line else if (selected) AirangColors.Soft else Color.White)
                    .selectable(selected = selected, enabled = enabled, role = Role.RadioButton) { select(value) }
                    .testTag(tag(value)).padding(vertical = 12.dp, horizontal = 4.dp),
                    contentAlignment = Alignment.Center) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (selected) AText("✓ ", 14, true, AirangColors.Primary, Modifier.clearAndSetSemantics {})
                        AText(label(value), 14, selected, if (selected) AirangColors.Primary else AirangColors.Secondary,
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
        TextButton(onClick = previous, enabled = enabled && page > 0) {
            AText("이전 페이지", color = if (enabled && page > 0) AirangColors.Primary else AirangColors.Muted)
        }
        AText("${page + 1}페이지", 14, true)
        TextButton(onClick = next, enabled = enabled && hasNext) {
            AText("다음 페이지", color = if (enabled && hasNext) AirangColors.Primary else AirangColors.Muted)
        }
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
