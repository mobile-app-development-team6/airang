package com.airang.app.hosted

import androidx.compose.material3.Checkbox
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.clickable
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.airang.app.domain.OutingScreen
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import com.airang.app.ui.*

@Composable internal fun HostedOutingSearch(desk: FamilyWorkspace, busy: Boolean, error: String?, tabs: @Composable () -> Unit) {
    val conditions = desk.screen == "outingConditions"
    val screen = if (conditions) OutingScreen.CONDITIONS else OutingScreen.RESULTS
    val leave = leaveAction(busy, desk::back)
    BackHandler(onBack = leave)
    OutingFrame(screen, "", canLeave(busy), leave, footer = {
        if (conditions) Box(Modifier.fillMaxWidth().background(Color.White).padding(horizontal = 24.dp, vertical = 12.dp)) {
            val transit = desk.outings.transit
            val areaOnly = transit.selected == null && transit.canSearch
            PrimaryButton(if (areaOnly) "지역으로 장소 찾기" else "우리 가족 장소 찾기",
                { desk.outings.search(false) }, enabled = !busy && transit.canSearch)
        } else tabs()
    }) {
        key(screen, desk.outings.places.index) {
            RevealViewport(Modifier.weight(1f).fillMaxWidth().background(AirangColors.Background)) {
                Column(Modifier.fillMaxSize().screenEntrance(screen).verticalScroll(rememberScrollState())
                    .padding(horizontal = 24.dp).padding(top = 12.dp, bottom = 24.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    error?.let { Notice("확인해주세요", it) }
                    OutingScreens(desk, busy)
                    if (busy) SkeletonRows()
                }
            }
        }
    }
}

@Composable internal fun OutingScreens(f: FamilyWorkspace, busy: Boolean) {
    val o = f.outings
    val region = listOf(o.district, o.neighborhood).filter(String::isNotBlank).joinToString(" ").ifBlank { "전체 지역" }
    when (f.screen) {
        "outingConditions" -> {
            val transit = o.transit
            LaunchedEffect(transit, transit.revision) { transit.lookup() }
            OutingSearchIntro()
            StationAutocomplete(query = transit.query, selected = transit.selected, options = transit.options,
                loading = transit.loading, error = transit.message, enabled = !busy || o.areas == null,
                onQueryChange = transit::edit, onSelect = transit::choose,
                onRetry = if (transit.canRetry) transit::retry else null, onClear = transit::clear)
            if (!transit.canSearch && transit.message != null && transit.selected == null && transit.query.isBlank()) {
                LinkButton("기준역 없이 지역으로 찾기", { transit.clear(); o.search(false) }, enabled = !busy)
            }
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                TravelTimePicker(transit.minutes, enabled = !busy && transit.selected != null, select = transit::setMinutes)
                AText(if (transit.selected == null) "출발역을 고르면 이동시간을 선택할 수 있어요."
                    else "역에서 장소까지 걷는 시간을 포함해요.", 12, color = AirangColors.Secondary)
            }
            OutingRegionFilters(o, region, busy)
            if (o.child.isNotBlank()) {
                PrimaryButton("우리 가족 장소 추천", { o.search(true) }, enabled = !busy && transit.canSearch,
                    secondary = true, arrow = true)
            }
            WhiteCard(onClick = if (busy) null else o::community) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    SvgAsset("story_record_40", 40.dp)
                    Column(Modifier.weight(1f)) {
                        AText("부모들의 후기", 14, true)
                        AText("다른 가족이 다녀온 곳을 둘러봐요.", 12, color = AirangColors.Secondary)
                    }
                    SvgAsset("hm01_icon_chevron", 14.dp)
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                LinkButton("가족이 찜한 장소", { f.sharedPlaces.openList(); f.screen = "familyFavorites" },
                    modifier = Modifier.weight(1f), enabled = !busy)
                LinkButton("직접 방문 기록", { o.visit(false) }, modifier = Modifier.weight(1f),
                    enabled = !busy && o.child.isNotBlank())
            }
        }
        "places" -> {
            val transit = o.transit
            val fromStation = transit.selected?.takeUnless { o.browsingReviewArea }
            val summary = when {
                o.browsingReviewArea -> o.publicReview?.textOrNull("neighborhood").orEmpty()
                fromStation != null -> "${fromStation.name} · ${fromStation.line} · ${transit.minutes}분 이내"
                else -> region
            }
            Intro("같이 가면 더 좋은 곳", when {
                o.browsingReviewArea -> "후기에 공개된 동네의 장소예요."
                o.recommended -> "아이 연령에 맞는 장소예요."
                fromStation != null -> "선택한 역에서 대중교통으로 갈 수 있는 곳이에요."
                else -> "장소를 선택해 방문 정보를 확인해요."
            }, summary)
            o.placeError?.let { message ->
                Notice("장소 조회 안내", message, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                if (o.canRetryPlaces) PrimaryButton("장소 다시 조회", o::retryPlaces, enabled = !busy, secondary = true)
            }
            if (!busy && o.placeError == null && o.places.items?.isEmpty() == true) {
                Notice("조건에 맞는 장소가 없어요", when (o.places.emptyReason) {
                    "PLACE_RECOMMENDATION_REVIEW_REQUIRED" -> "장소별 연령·이용 조건을 검토 중이에요. 지역 장소 목록을 확인해주세요."
                    "PLACE_DATA_NOT_CONFIGURED" -> "서버에 게시된 장소가 없어요. 방문한 곳을 직접 기록할 수 있어요."
                    else -> if (fromStation != null) "이동시간을 늘리거나 다른 출발역을 골라보세요." else "다른 지역을 선택해보세요."
                })
            }
            o.places.items.orEmpty().forEachIndexed { index, place ->
                val title = place.getString("title")
                val area = place.textOrNull("neighborhood") ?: place.optString("description")
                val minutes = (place.opt("estimatedTravelMinutes") as? Number)?.toInt()
                val travel = minutes?.let { "대중교통 약 ${it}분" }
                val open = { if (!busy) o.detail(place.getString("id")) }
                if (index == 0) {
                    val subtitle = listOfNotNull(travel, area.takeIf { it.isNotBlank() }).joinToString(" · ")
                    Box(Modifier.clip(RoundedCornerShape(24.dp)).clickable(enabled = !busy, role = Role.Button, onClick = open)) {
                        PlaceFeature(title, subtitle, 88)
                    }
                    PrimaryButton("이 장소 자세히 보기", open, enabled = !busy)
                } else {
                    ContentRow(title, area, travel ?: "장소 상세", "pin",
                        if (busy) null else open, "outing_pin_40", chevron = true)
                }
            }
            if (o.places.index > 0 || o.places.hasNext)
                PlacePager(o.places.index, o.places.hasNext && (o.placeError == null || o.canRetryPlaces),
                    !busy, o::previousPage, o::nextPage)
            PrimaryButton("조건 바꾸기", o::conditions, enabled = !busy, secondary = true)
        }
        "familyFavorites" -> Favorites(f.sharedPlaces,busy)
        "mine" -> {
            Intro("내 후기", "저장한 초안과 게시한 후기를 확인해요.")
            if (o.mine.items?.isEmpty() == true) AText("작성한 후기가 없어요.")
            o.mine.items.orEmpty().forEach { r -> MyRow(r.textOrNull("title") ?: "철회된 후기", reviewState(r.getString("state"))) { if (!busy) o.own(r.getString("id")) } }
            if (o.mine.cursor != null) PrimaryButton("더 보기", { o.mine(true) }, enabled = !busy, arrow = false)
        }
        "reportReview" -> {
            val reasons = mapOf("스팸" to "spam", "개인정보" to "privacy", "모욕" to "abuse", "안전" to "unsafe", "기타" to "other")
            var reason by rememberSaveable { mutableStateOf("") }
            var note by rememberSaveable { mutableStateOf("") }
            Intro("후기 신고", "신고 사유를 선택해주세요.")
            reasons.keys.forEach { PrimaryButton(it, { reason = it }, enabled = !busy, secondary = it != reason, arrow = false) }
            AirangField("신고 내용", note, { note = it.take(500) }, "선택", enabled = !busy)
            PrimaryButton("신고 접수", { o.report(reasons.getValue(reason), note) }, enabled = !busy && reason in reasons, arrow = false)
        }
        "reported" -> Notice("신고를 접수했어요", "운영자가 내용을 확인합니다.")
    }
}

@Composable private fun OutingRegionFilters(o: OutingWorkspace, region: String, busy: Boolean) {
    var expanded by rememberSaveable { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        AText("검색 지역", 15, true)
        OutingRegionToggle(region, expanded) { expanded = !expanded }
        if (expanded) {
            val areas = o.areas
            if (areas == null) {
                if (!busy) PrimaryButton("지역 다시 불러오기", o::conditions, secondary = true)
            } else {
                OutingAreaPicker("지역 선택", listOf("전체 지역") + areas.map { it.getString("district") },
                    o.district.ifBlank { "전체 지역" }, !busy) { o.area(if (it == "전체 지역") "" else it) }
                areas.firstOrNull { it.getString("district") == o.district }?.let { area ->
                    val names = area.getJSONArray("neighborhoods").rows().map { it.getString("name") }
                    OutingAreaPicker("동네 선택", listOf("전체 동네") + names, o.neighborhood.ifBlank { "전체 동네" },
                        !busy) { o.neighborhood(if (it == "전체 동네") "" else it) }
                    if (area.getInt("unassignedNeighborhoodCount") > 0)
                        AText("동네 정보가 없는 장소는 지역 전체 조회에 포함돼요.", 12, color = AirangColors.Secondary)
                }
                if (o.district.isNotBlank() || o.neighborhood.isNotBlank())
                    LinkButton("동네 선택 초기화", o::resetArea, enabled = !busy)
            }
        }
    }
}

@Composable private fun OutingRegionToggle(region: String, expanded: Boolean, toggle: () -> Unit) {
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Color.White)
        .clickable(role = Role.Button, onClick = toggle).heightIn(min = 48.dp).padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically) {
        AText(region, modifier = Modifier.weight(1f))
        AText(if (expanded) "접기" else "변경", 12, true, AirangColors.Primary)
    }
}

@Composable internal fun ConsentRow(label: String, checked: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(checked, enabled, Role.Checkbox, onValueChange = onChange),
        verticalAlignment = Alignment.CenterVertically) { Checkbox(checked, null, enabled = enabled); AText(label) }
}

internal fun reviewState(s: String) = when (s) { "draft" -> "초안"; "published" -> "게시됨"; "hidden" -> "숨김"; else -> "철회·삭제됨" }
