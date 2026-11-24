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
import com.airang.app.domain.travelLimitLabel
import com.airang.app.domain.travelTimeLabel
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import com.airang.app.ui.*

@Composable internal fun HostedOutingSearch(desk: FamilyWorkspace, busy: Boolean, error: String?,
    outingRecords: (() -> Unit)? = null, tabs: @Composable () -> Unit) {
    val conditions = desk.screen == "outingConditions"
    val screen = if (conditions) OutingScreen.CONDITIONS else OutingScreen.RESULTS
    val leave = leaveAction(busy, desk::back)
    BackHandler(onBack = leave)
    OutingFrame(screen, "", canLeave(busy), leave, footer = {
        if (conditions) Box(Modifier.fillMaxWidth().background(AirangColors.Surface).padding(horizontal = 24.dp, vertical = 12.dp)) {
            val transit = desk.outings.transit
            PrimaryButton("우리 가족 장소 찾기",
                { desk.outings.search(false) }, enabled = !busy && transit.canSearch)
        } else tabs()
    }) {
        key(screen, desk.outings.places.index) {
            RevealViewport(Modifier.weight(1f).fillMaxWidth().background(AirangColors.Background)) {
                Column(Modifier.fillMaxSize().screenEntrance(screen).verticalScroll(rememberScrollState())
                    .padding(horizontal = 24.dp).padding(top = 12.dp, bottom = 24.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    error?.let { Notice("확인해주세요", it) }
                    OutingScreens(desk, busy, outingRecords)
                    if (busy) SkeletonRows()
                }
            }
        }
    }
}

@Composable internal fun OutingScreens(f: FamilyWorkspace, busy: Boolean, outingRecords: (() -> Unit)? = null) {
    val o = f.outings
    when (f.screen) {
        "outingConditions" -> {
            val transit = o.transit
            LaunchedEffect(transit, transit.revision) { transit.lookup() }
            LaunchedEffect(o) { o.lookupPolicy() }
            LaunchedEffect(o, o.child, o.additionalChildren) { o.lookupRecommendations() }
            OutingSearchIntro()
            if (f.family.children.size > 1) ParticipantPicker(f.family.children, o.child, o.additionalChildren, !busy) { first, others ->
                o.child = first
                o.additionalChildren = others
            }
            TravelModePicker(transit.mode, enabled = !busy, select = transit::setMode)
            TravelTimePicker(transit.minutes, enabled = !busy, select = transit::setMinutes)
            OriginAutocomplete(query = transit.query, selected = transit.selected, options = transit.options,
                loading = transit.loading, error = transit.message, enabled = !busy,
                onQueryChange = transit::edit, onSelect = transit::choose,
                onRetry = if (transit.canRetry) transit::retry else null, onClear = transit::clear)
            transit.availabilityHint?.let { AText(it, 12, color = AirangColors.Secondary) }
            // Shown only once the server says it has a place to recommend for this child.
            if (o.child.isNotBlank() && o.canRecommend == true) {
                PrimaryButton("우리 가족 장소 추천", { o.search(true) }, enabled = !busy && transit.canSearch,
                    secondary = true, arrow = true)
            }
            // With public sharing switched off on the server, reviews are not offered as something to open.
            // The card then leads to what the family can use: its own outing records.
            val reviewsOff = o.policy == false
            if (reviewsOff && outingRecords == null) AText("부모들의 후기는 준비 중이에요.", 12, color = AirangColors.Secondary)
            else WhiteCard(onClick = if (busy) null else if (reviewsOff) outingRecords else o::community) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    SvgAsset("story_record_40", 40.dp)
                    Column(Modifier.weight(1f)) {
                        AText(if (reviewsOff) "우리 가족 나들이 기록" else "부모들의 후기", 14, true)
                        AText(if (reviewsOff) "다녀온 곳을 다시 볼 수 있어요. 부모들의 후기는 준비 중이에요."
                            else "다른 가족이 다녀온 곳을 둘러봐요.", 12, color = AirangColors.Secondary)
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
            LinkButton(allPlacesLabel, o::browseAll, Modifier.fillMaxWidth(), enabled = !busy)
        }
        "places" -> {
            val transit = o.transit
            val origin = transit.selected?.takeUnless { o.browsingReviewArea || o.allPlaces }
            val summary = when {
                o.browsingReviewArea -> o.publicReview?.textOrNull("neighborhood").orEmpty()
                o.allPlaces -> "전체 장소"
                else -> listOfNotNull(origin?.name, transit.mode.label, "${travelLimitLabel(transit.minutes)} 이내").joinToString(" · ")
            }
            Intro("같이 가면 더 좋은 곳", when {
                o.browsingReviewArea -> "후기에 공개된 동네의 장소예요."
                o.allPlaces -> "이동시간과 상관없이 등록된 장소를 모두 보여드려요."
                o.recommended -> "아이 연령과 이동 조건에 맞는 장소예요."
                else -> "선택한 출발지에서 갈 수 있는 곳이에요."
            }, summary)
            o.placeError?.let { message ->
                Notice("장소 조회 안내", message, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                if (o.canRetryPlaces) PrimaryButton("장소 다시 조회", o::retryPlaces, enabled = !busy, secondary = true)
            }
            if (!busy && o.placeError == null && o.places.items?.isEmpty() == true) {
                Notice("조건에 맞는 장소가 없어요", when (o.places.emptyReason) {
                    "PLACE_RECOMMENDATION_REVIEW_REQUIRED" -> "장소별 연령·이용 조건을 검토 중이에요. 전체 장소에서 찾아보세요."
                    "PLACE_DATA_NOT_CONFIGURED" -> "아직 등록된 장소가 없어요. 방문한 곳을 직접 기록할 수 있어요."
                    else -> when {
                        origin != null -> "등록된 나들이 장소 중 이 시간 안에 갈 수 있는 곳이 없어요. 이동시간이나 출발지를 바꿔보세요."
                        o.allPlaces -> "아직 등록된 장소가 없어요. 방문한 곳을 직접 기록할 수 있어요."
                        else -> "이 동네에 등록된 장소가 없어요."
                    }
                })
            }
            o.places.items.orEmpty().forEachIndexed { index, place ->
                val title = place.getString("title")
                val area = place.textOrNull("neighborhood") ?: place.optString("description")
                val minutes = (place.opt("estimatedTravelMinutes") as? Number)?.toInt()
                val travel = minutes?.takeIf { origin != null }?.let { travelTimeLabel(transit.mode.label, it) }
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
            // A place whose travel time cannot be worked out never appears in a travel-time list.
            // Where that list ends, is empty or cannot be read, the whole catalogue is one tap away.
            if (!busy && !o.browsingReviewArea && !o.allPlaces &&
                (o.placeError != null || (o.places.items != null && !o.places.hasNext))) {
                AText("이동시간을 알 수 없는 장소는 이 목록에 나오지 않아요.", 12, color = AirangColors.Secondary)
                PrimaryButton(allPlacesLabel, o::browseAll, secondary = true, arrow = true)
            }
            PrimaryButton("조건 바꾸기", o::conditions, enabled = !busy, secondary = true)
        }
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

@Composable internal fun ConsentRow(label: String, checked: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(checked, enabled, Role.Checkbox, onValueChange = onChange),
        verticalAlignment = Alignment.CenterVertically) { Checkbox(checked, null, enabled = enabled); AText(label) }
}

internal const val allPlacesLabel = "이동시간 없이 전체 장소 보기"

internal fun reviewState(s: String) = when (s) { "draft" -> "초안"; "published" -> "게시됨"; "hidden" -> "숨김"; else -> "철회·삭제됨" }
