package com.airang.app.hosted

import androidx.compose.material3.Checkbox
import androidx.activity.compose.BackHandler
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
import com.airang.app.domain.PlayDraft
import com.airang.app.ui.*
import org.json.JSONObject

@Composable internal fun HostedOutingSearch(desk: FamilyWorkspace, busy: Boolean, error: String?, tabs: @Composable () -> Unit) {
    val conditions = desk.screen == "outingConditions"
    val screen = if (conditions) OutingScreen.CONDITIONS else OutingScreen.RESULTS
    BackHandler { if (!busy) desk.back() }
    OutingFrame(screen, "실제 서버", !busy, desk::back, footer = {
        if (conditions) Box(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 12.dp)) {
            PrimaryButton("우리 가족 장소 찾기", { desk.outings.search(false) }, enabled = !busy)
        } else tabs()
    }) {
        key(screen, desk.outings.places.index) {
            Column(Modifier.weight(1f).fillMaxWidth().background(AirangColors.Background)
                .verticalScroll(rememberScrollState()).padding(horizontal = 24.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp)) {
                error?.let { Notice("확인해주세요", it) }
                OutingScreens(desk, busy)
                if (busy) SkeletonRows()
            }
        }
    }
}

@Composable internal fun OutingScreens(f: FamilyWorkspace, busy: Boolean) {
    val o = f.outings
    val region = listOf(o.district, o.neighborhood).filter(String::isNotBlank).joinToString(" ").ifBlank { "전체 지역" }
    when (f.screen) {
        "outingConditions" -> {
            Intro("주말에는\n어디로 가볼까요?", "우리 가족에게 맞는 곳을 찾아요.")
            StationPicker(o.stations, o.station, !busy, "현재 검색 지역($region)을 이 역과 함께 기기에 저장해요.",
                o::selectStation, o::addStation)
            AText("검색할 지역을 고른 뒤 기준역을 추가하면 다음에도 같은 지역을 볼 수 있어요.", 12)
            o.areas?.let { areas ->
                OutingAreaPicker("지역 선택", listOf("전체 지역") + areas.map { it.getString("district") }, o.district.ifBlank { "전체 지역" }, !busy) { o.area(if (it == "전체 지역") "" else it) }
                areas.find{it.getString("district")==o.district}?.let { area ->
                    val names=area.getJSONArray("neighborhoods").rows().map{it.getString("name")}
                    OutingAreaPicker("동네 선택", listOf("전체 동네") + names, o.neighborhood.ifBlank { "전체 동네" }, !busy) { o.neighborhood(if (it == "전체 동네") "" else it) }
                    if(area.getInt("unassignedNeighborhoodCount")>0) AText("동 이름이 미확인인 ${area.getInt("unassignedNeighborhoodCount")}곳은 지역 전체 조회에 포함돼요.",12)
                }
            }
            if (o.areas == null && !busy) PrimaryButton("지역 다시 불러오기", o::conditions, secondary = true)
            if (o.child.isNotBlank()) PrimaryButton("우리 가족 장소 추천", { o.search(true) }, enabled = !busy, secondary = true)
            if(o.district.isNotBlank() || o.neighborhood.isNotBlank()) PrimaryButton("동네 선택 초기화",o::resetArea,enabled=!busy,secondary=true)
            PrimaryButton("가족이 찜한 장소", { f.sharedPlaces.list(); f.screen = "familyFavorites" }, enabled = !busy, secondary = true)
            Notice("동네를 기준으로 찾아봐요", "아이 연령·입장 조건은 장소 상세에서 확인해주세요. 이동시간과 유모차 이용 조건은 아직 제공하지 않아요.")
            PrimaryButton("직접 방문 기록", { o.visit(false) }, enabled = !busy && o.child.isNotBlank(), secondary = true)
            PrimaryButton("부모들의 후기", o::community, enabled = !busy, secondary = true)
        }
        "places" -> {
            if (o.places.items?.isEmpty() == true) Notice("표시할 장소가 없어요", when (o.places.emptyReason) {
                "PLACE_RECOMMENDATION_REVIEW_REQUIRED" -> "장소별 연령·이용 조건을 검토 중이에요. 장소 목록에서 직접 확인해주세요."
                "PLACE_DATA_NOT_CONFIGURED" -> "서버에 게시된 장소가 없어요. 방문한 곳을 직접 기록할 수 있어요."
                else -> "지역이나 조건을 변경해주세요."
            })
            o.places.items?.takeIf { it.isNotEmpty() }?.let { places ->
                Intro("같이 가면 더 좋은 곳", if (o.recommended) "아이 연령에 맞는 장소예요." else "장소를 선택해 방문 정보를 확인해요.", region)
                places.forEachIndexed { index, place ->
                    val title = place.getString("title")
                    val subtitle = place.textOrNull("neighborhood") ?: place.optString("description")
                    val open = { if (!busy) o.detail(place.getString("id")) }
                    if (index == 0) {
                        Box(Modifier.clickable(enabled = !busy, onClick = open)) { PlaceFeature(title, subtitle, 88) }
                        PrimaryButton("이 장소 자세히 보기", open, enabled = !busy)
                    } else ContentRow(title, subtitle, "장소 상세", "pin", open, "outing_pin_40")
                }
            }
            if (o.places.index > 0 || o.places.hasNext)
                PlacePager(o.places.index, o.places.hasNext, !busy, o.places::previous, o::nextPage)
            PrimaryButton("조건 바꾸기", o::conditions, enabled = !busy, secondary = true)
        }
        "place" -> o.place?.let { p ->
            val d = p.getJSONObject("details")
            Intro(p.getString("title"), p.getString("description"))
            AText("찜은 이 가족의 구성원과 공유돼요.",12)
            FavoriteButton(f.sharedPlaces, p.getString("id"), "place", busy)
            listOf("주소" to "address", "운영 시간" to "openingHours", "휴관일" to "closedDays", "가족 방문 정보" to "familyVisitInfo").forEach { (label, key) ->
                d.textOrNull(key)?.let { AText("$label · $it") }
            }
            d.optJSONObject("eligibility")?.textOrNull("admissionRule")?.let { AText("입장 조건 · $it") }
            d.optJSONObject("fees")?.textOrNull("description")?.let { AText("이용료 · $it") }
            AText(listOfNotNull(p.textOrNull("source"), d.textOrNull("checkedOn")).joinToString(" · "), 12)
            PrimaryButton("이 장소 방문 기록", { o.visit(true) }, enabled = !busy && o.child.isNotBlank())
        }
        "familyFavorites" -> Favorites(f.sharedPlaces,busy)
        "visit" -> {
            var title by rememberSaveable { mutableStateOf(o.place?.getString("title").orEmpty()) }
            var area by rememberSaveable { mutableStateOf(o.place?.textOrNull("neighborhood").orEmpty()) }
            var minutes by rememberSaveable { mutableStateOf("30") }
            var reaction by rememberSaveable { mutableStateOf("") }
            var memo by rememberSaveable { mutableStateOf("") }
            Intro("나들이 방문 기록", "가족만 볼 수 있는 기록이에요.")
            AirangField("방문 장소", title, { title = it.take(120) }, "", enabled = !busy && o.place == null)
            AirangField("방문 동네", area, { area = it.take(80) }, "선택", enabled = !busy)
            f.family.children.forEach { c -> PrimaryButton(c.name, { o.child = c.id }, enabled = !busy, secondary = c.id != o.child) }
            AirangField("방문 시간(분)", minutes, { minutes = it.filter(Char::isDigit).take(4) }, "1~1440분", enabled = !busy)
            Choices(PlayDraft.reactions, reaction, { if (!busy) reaction = it }, "아이 반응")
            AirangField("방문 메모", memo, { memo = it.take(200) }, "선택", enabled = !busy)
            PrimaryButton("방문 기록 저장", { o.saveVisit(title, minutes.toInt() * 60, reaction, memo, area) },
                enabled = !busy && title.isNotBlank() && minutes.toIntOrNull() in 1..1440 && reaction in PlayDraft.reactions)
        }
        "community" -> {
            Intro("부모들의 후기", f.family.family.name)
            if (o.policy == false) Notice("공개 후기를 준비 중이에요", "가족 방문 기록은 계속 이용할 수 있어요.")
            if (o.policy == true) {
                PrimaryButton("내 후기 관리", { o.mine() }, enabled = !busy, secondary = true)
                if (o.feed.items?.isEmpty() == true) AText("아직 공개된 후기가 없어요.")
                o.feed.items.orEmpty().forEach { r -> MyRow(r.getString("title"), r.getString("neighborhood")) { if (!busy) o.openReview(r.getString("id")) } }
                if (o.feed.cursor != null) PrimaryButton("후기 더 보기", o::moreFeed, enabled = !busy)
            }
            PrimaryButton("후기 새로고침", o::community, enabled = !busy, secondary = true)
        }
        "draft", "reviewEdit" -> ReviewEditor(f, busy)
        "mine" -> {
            Intro("내 후기", "저장한 초안과 게시한 후기를 확인해요.")
            if (o.mine.items?.isEmpty() == true) AText("작성한 후기가 없어요.")
            o.mine.items.orEmpty().forEach { r -> MyRow(r.textOrNull("title") ?: "철회된 후기", reviewState(r.getString("state"))) { if (!busy) o.own(r.getString("id")) } }
            if (o.mine.cursor != null) PrimaryButton("더 보기", { o.mine(true) }, enabled = !busy)
        }
        "preview" -> o.preview?.let { r ->
            val p = r.getJSONObject("publicPreview")
            Intro("공개 후기 미리보기", reviewState(r.getString("state")))
            ReviewText(p)
            val count = r.getInt("selectedImageCount")
            AText("공개 사진 ${count}장")
            if (r.getString("state") == "draft") {
                var consent by rememberSaveable(r.getString("id")) { mutableStateOf(false) }
                var images by rememberSaveable(r.getString("id")) { mutableStateOf(false) }
                ConsentRow("이 문안을 공개하는 데 동의합니다.", consent, !busy) { consent = it }
                if (count > 0) ConsentRow("선택한 사진 속 모든 인물의 공개 동의를 확인했습니다.", images, !busy) { images = it }
                PrimaryButton("후기 공개 게시", { o.publish(consent, images) }, enabled = !busy && consent && (count == 0 || images))
            }
            if (r.getString("state") == "published") PrimaryButton("게시 문안 수정", { f.screen = "reviewEdit" }, enabled = !busy)
            if (r.getString("state") in setOf("draft", "published", "hidden")) ConfirmWrite("후기 삭제", "이 후기를 삭제할까요? 가족 기록은 보관돼요.", busy, o::delete)
            PrimaryButton("최신 후기 다시 조회", { o.own(r.getString("id")) }, enabled = !busy, secondary = true)
        }
        "public" -> o.publicReview?.let { r ->
            Intro(r.getString("title"), r.getString("authorAlias"))
            ReviewText(r, false)
            r.getJSONArray("images").rows().forEach { ServerPhoto(it.getString("id"), f, public = true) }
            AText("도움이 됐어요 ${r.getInt("helpfulCount")}명")
            PrimaryButton("도움이 됐어요", { o.helpful(true) }, enabled = !busy)
            PrimaryButton("내 반응 취소", { o.helpful(false) }, enabled = !busy, secondary = true)
            PrimaryButton("후기 신고", { f.screen = "reportReview" }, enabled = !busy, secondary = true)
        }
        "reportReview" -> {
            val reasons = mapOf("스팸" to "spam", "개인정보" to "privacy", "모욕" to "abuse", "안전" to "unsafe", "기타" to "other")
            var reason by rememberSaveable { mutableStateOf("") }
            var note by rememberSaveable { mutableStateOf("") }
            Intro("후기 신고", "신고 사유를 선택해주세요.")
            reasons.keys.forEach { PrimaryButton(it, { reason = it }, enabled = !busy, secondary = it != reason) }
            AirangField("신고 내용", note, { note = it.take(500) }, "선택", enabled = !busy)
            PrimaryButton("신고 접수", { o.report(reasons.getValue(reason), note) }, enabled = !busy && reason in reasons)
        }
        "reported" -> Notice("신고를 접수했어요", "운영자가 내용을 확인합니다.")
    }
}

@Composable internal fun ConsentRow(label: String, checked: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) { Checkbox(checked, onChange, enabled = enabled); AText(label) }
}

@Composable private fun ReviewText(p: JSONObject, title: Boolean = true) {
    if (title) AText(p.optString("title"), 17, true)
    AText(p.optString("body"))
    AText("${p.optString("neighborhood")} · ${p.optString("ageBand")}세", 12)
}
private fun reviewState(s: String) = when (s) { "draft" -> "초안"; "published" -> "게시됨"; "hidden" -> "숨김"; else -> "철회·삭제됨" }

@Composable private fun ReviewEditor(f: FamilyWorkspace, busy: Boolean) {
    val editing = f.screen == "reviewEdit"
    val source = if (editing) f.outings.preview?.getJSONObject("publicPreview") else null
    var title by rememberSaveable { mutableStateOf(source?.optString("title").orEmpty()) }
    var body by rememberSaveable { mutableStateOf(source?.optString("body").orEmpty()) }
    var area by rememberSaveable { mutableStateOf(source?.optString("neighborhood").orEmpty()) }
    var photos by rememberSaveable { mutableStateOf(arrayListOf<String>()) }
    var consent by rememberSaveable { mutableStateOf(false) }
    Intro(if (editing) "게시 문안 수정" else "공개 후기 작성", "가족 기록과 별도로 공개할 내용만 작성해주세요.")
    AirangField("후기 제목", title, { title = it.take(120) }, "", enabled = !busy)
    AirangField("공개 문안", body, { body = it.take(1000) }, "", enabled = !busy)
    AirangField("공개할 동네", area, { area = it.take(80) }, "예: 상도동", enabled = !busy)
    if (!editing) f.record?.ids("photoMediaIds").orEmpty().forEachIndexed { i, id ->
        ServerPhoto(id, f)
        ConsentRow("사진 ${i + 1} 선택", id in photos, !busy) { photos = ArrayList(if (it) photos + id else photos - id) }
    }
    if (editing) ConsentRow("수정한 문안 공개에 동의합니다.", consent, !busy) { consent = it }
    PrimaryButton(if (editing) "공개 문안 저장" else "공개 미리보기", {
        if (editing) f.outings.change(title, body, area, consent) else f.outings.previewDraft(title, body, area, photos)
    }, enabled = !busy && title.isNotBlank() && body.isNotBlank() && area.isNotBlank() && (!editing || consent))
}
