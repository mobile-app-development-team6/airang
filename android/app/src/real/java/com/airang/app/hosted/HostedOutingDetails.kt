package com.airang.app.hosted

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.compose.ui.unit.dp
import com.airang.app.domain.OutingScreen
import com.airang.app.domain.PlayDraft
import com.airang.app.ui.*
import org.json.JSONObject
import java.time.LocalDate

internal val outingDetailRoutes = mapOf("place" to OutingScreen.PLACE, "visit" to OutingScreen.MEMORY,
    "outingSaved" to OutingScreen.SAVED, "draft" to OutingScreen.PREVIEW, "reviewEdit" to OutingScreen.PREVIEW, "preview" to OutingScreen.PREVIEW,
    "community" to OutingScreen.FEED, "public" to OutingScreen.REVIEW)

@Composable internal fun HostedOutingDetails(f: FamilyWorkspace, busy: Boolean, error: String?,
    openRecords: (String?) -> Unit, tabs: @Composable () -> Unit) {
    val route = f.screen
    val o = f.outings
    val screen = outingDetailRoutes.getValue(route)
    key(f, route, o.previewId.takeIf { route == "preview" }) {
        when (route) {
            "visit" -> HostedVisit(f, busy, error)
            "draft", "reviewEdit" -> HostedShareDraft(f, busy, error)
            else -> HostedOutingPage(f, screen, busy, error, openRecords, tabs)
        }
    }
}

@Composable private fun HostedOutingPage(f: FamilyWorkspace, screen: OutingScreen, busy: Boolean, error: String?,
    openRecords: (String?) -> Unit, tabs: @Composable () -> Unit) {
    val o = f.outings
    val route = f.screen
    val records = { openRecords(null) }
    val back = if (screen == OutingScreen.SAVED) records else f::back
    var message by remember { mutableStateOf("") }
    val preview = o.preview
    val canPublish = route == "preview" && preview?.optString("state") == "draft" && preview.optBoolean("enabled")
    var consent by rememberSaveable(preview?.optString("id"), preview?.optInt("version")) { mutableStateOf(false) }
    var imageConsent by rememberSaveable(preview?.optString("id"), preview?.optInt("version")) { mutableStateOf(false) }
    val closePreview = if (o.previewOrigin == "outingSaved") records else back
    val sharingOff = o.policy == false
    // Sharing is switched off on the server: nothing is left to choose here, so the visit goes on to the family records.
    if (route == "outingSaved" && sharingOff) LaunchedEffect(busy) { if (!busy) records() }
    val footer = when (route) {
        "place" -> "다녀왔어요 · 기록 남기기" to { o.visit(true) }
        // Keeping the visit in the family is the main choice. Publishing about a child is never the default.
        "outingSaved" -> (if (sharingOff) "우리 가족 기록 보기" else "우리 가족만 간직할게요") to records
        "preview" -> if (canPublish) "후기 공개 게시" to { o.publish(consent, imageConsent) } else "미리보기 닫기" to closePreview
        "public" -> if (o.publicReview != null) "이 동네 장소 보기" to o::reviewAreaPlaces else null
        else -> null
    }
    OutingDetailFrame(screen, busy, error, back, footer = {
        footer?.let { (label, action) ->
            val confirmed = !canPublish || (consent && (preview?.optInt("selectedImageCount") == 0 || imageConsent))
            OutingFooter(label, !busy && confirmed && (route != "place" || o.child.isNotBlank()), action = action)
        }
        if (route == "community") tabs()
    }) {
        if (message.isNotBlank()) AText(message, 12)
        when (route) {
            "place" -> o.place?.let { p -> HostedPlace(p, f, busy) { message = it } }
            "outingSaved" -> SavedVisitContent(f.record?.getString("title").orEmpty(),
                "가족 기록을 저장했어요. 공유할 문장과 사진을 따로 고를 수 있어요.", !busy, if (sharingOff) null else o::draft)
            "preview" -> HostedReviewPreview(f, busy, canPublish, consent, { consent = it }, imageConsent, { imageConsent = it }, closePreview)
            "community" -> HostedFeed(f, busy) { openRecords("outing") }
            "public" -> HostedPublicReview(f, busy)
        }
    }
}

@Composable private fun HostedPublicReview(f: FamilyWorkspace, busy: Boolean) {
    val o = f.outings
    val id = o.reviewId ?: return
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var attempt by remember(f, id) { mutableIntStateOf(0) }
    var loading by remember(f, id) { mutableStateOf(true) }
    LaunchedEffect(f, id, attempt, lifecycle) {
        var retryReaction = attempt > 0 && o.publicReview != null
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            loading = true
            try {
                o.refreshPublicReview(id, reactionOnly = retryReaction)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (_: Exception) {
                // A failed read keeps the reaction unknown until the user retries.
            } finally {
                retryReaction = false
                loading = false
            }
        }
    }

    val review = o.publicReview
    if (o.policy == false) {
        PausedReviewsCard("후기 목록으로", !busy, o::community)
        return
    }
    if (o.reviewUnavailable) {
        ReviewStatusCard("이 후기를 볼 수 없어요", "공개 중인 후기만 볼 수 있어요. 목록에서 다른 후기를 살펴보세요.",
            "후기 목록으로", !busy, o::community)
        return
    }
    when {
        review != null -> ReviewDetailContent(reviewAuthor(review), review.getString("title"), "부모 후기", review.getString("body")) {
            review.optJSONArray("images")?.rows().orEmpty().forEach { ServerPhoto(it.getString("id"), f, public = true) }
            val reaction = o.reaction
            when {
                o.ownReview -> AText("내가 쓴 후기에는 도움 반응을 남길 수 없어요.", 14)
                reaction != null -> PrimaryButton(
                    if (reaction.selected) "✓ 도움 됐어요  ${reaction.count}" else "도움 됐어요  ${reaction.count}",
                    { o.helpful(!reaction.selected) }, enabled = !busy && !loading, secondary = true, tag = "outing_helpful")
                loading || busy -> AText("내 도움 반응을 확인하고 있어요.", 14)
                else -> {
                    AText("서버에 저장된 내 반응을 확인할 수 없어요.", 14)
                    PrimaryButton("내 도움 반응 다시 확인", { attempt++ }, secondary = true)
                }
            }
            WhiteCard(onClick = if (busy) null else ({ f.screen = "reportReview" })) { AText("후기 신고하기") }
        }
        loading -> SkeletonRows()
        else -> {
            Notice("후기를 불러오지 못했어요", "연결을 확인하고 다시 조회해 주세요.")
            PrimaryButton("다시 조회", { attempt++ }, secondary = true)
        }
    }
    if (review == null && !loading) PrimaryButton("후기 목록으로", o::community, secondary = true)
}

@Composable private fun OutingDetailFrame(screen: OutingScreen, busy: Boolean, error: String?,
    back: () -> Unit, footer: @Composable () -> Unit, content: @Composable () -> Unit) {
    val leave = leaveAction(busy, back)
    BackHandler(onBack = leave)
    OutingFrame(screen, "", canLeave(busy), leave, footer) {
        RevealViewport(Modifier.weight(1f).fillMaxWidth().background(AirangColors.Background)) {
            Column(Modifier.fillMaxSize().screenEntrance(screen).verticalScroll(rememberScrollState())
                .padding(horizontal = 24.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                error?.let { Notice("확인해주세요", it) }
                content()
                if (busy) SkeletonRows()
            }
        }
    }
}

@Composable private fun OutingFooter(label: String, enabled: Boolean, hint: String? = null, action: () -> Unit) {
    Column(Modifier.fillMaxWidth().background(AirangColors.Surface).padding(horizontal = 24.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)) {
        MissingHint(hint)
        PrimaryButton(label, action, enabled = enabled, tag = "outing_primary")
    }
}

private val researchNote = Regex("^AIRANG .*research (\\d{4}-\\d{2}-\\d{2})$")

/** The catalogue marks its own survey with an internal note. Show it as words a parent can read. */
internal fun placeSourceLabel(source: String?, today: LocalDate = LocalDate.now(korea)) = source?.let { text ->
    researchNote.find(text.trim())?.let { "AIRANG 자체 조사 · ${dayLabel(it.groupValues[1], today)}" } ?: text
}

@Composable private fun HostedPlace(p: JSONObject, f: FamilyWorkspace, busy: Boolean, message: (String) -> Unit) {
    val d = p.getJSONObject("details")
    // A row or chip appears only when the place has that information. "정보 없음" on every place told nobody anything.
    val facts = buildList {
        p.textOrNull("durationMinutes")?.let { add("예상 머무는 시간" to "${it}분") }
        add("요금" to (d.optJSONObject("fees")?.textOrNull("description") ?: "확인 필요"))
        add("운영시간" to (d.textOrNull("openingHours") ?: "방문 전 확인"))
        d.textOrNull("closedDays")?.let { add("휴관일" to it) }
        d.optJSONObject("eligibility")?.textOrNull("admissionRule")?.let { add("입장 조건" to it) }
        d.textOrNull("familyVisitInfo")?.let { add("가족 방문 정보" to it) }
    }
    val labels = listOfNotNull(
        if (!p.isNull("minAgeMonths") && !p.isNull("maxAgeMonths")) "${p.getInt("minAgeMonths")}–${p.getInt("maxAgeMonths")}개월" else null,
        d.textOrNull("indoorOutdoor"))
    PlaceDetailContent(p.getString("title"), p.optString("description"), labels, facts, d.textOrNull("address"),
        placeSourceLabel(p.textOrNull("source")), d.textOrNull("checkedOn"), d.textOrNull("officialUrl"), message) {
        val placeId = p.getString("id")
        FavoriteButton(f.sharedPlaces, placeId, busy)
    }
}

@Composable private fun HostedVisit(f: FamilyWorkspace, busy: Boolean, error: String?) {
    val o = f.outings
    val draft = f.entry ?: return
    val fields = draft.fields
    val editable = !busy && draft.pendingCreate == null
    val today = LocalDate.now(korea)
    val photo = fields.files.firstOrNull().orEmpty()
    var photoError by rememberSaveable(draft.key) { mutableStateOf(false) }
    var discard by rememberSaveable(draft.key) { mutableStateOf(false) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (editable && uri != null) {
            try {
                f.changeEntry(setOf(uri.toString())) { it.copy(files = listOf(uri.toString())) }
                photoError = false
            } catch (_: SecurityException) { photoError = true }
        }
    }
    val back = { if (draft.dirty) discard = true else f.back() }
    OutingDetailFrame(OutingScreen.MEMORY, busy, error, back, footer = {
        val valid = !busy && (draft.pendingCreate != null || (f.family.children.any { it.id == fields.child } && fields.title.isNotBlank() && LocalDate.parse(fields.day) <= today &&
            ((listOf(fields.child) + fields.additionalChildren).mapNotNull { birthOf(f.family, it) }.maxOrNull()?.let { LocalDate.parse(fields.day) >= it } ?: true) &&
            fields.minutes.toIntOrNull() in 1..1440 && fields.reaction in PlayDraft.reactions))
        // The button stays grey until the visit can be saved; this line names what it is waiting for.
        val missing = if (busy || draft.pendingCreate != null) emptyList() else buildList {
            if (o.place == null && fields.title.isBlank()) add("방문 장소")
            if (f.family.children.none { it.id == fields.child }) add("함께 간 아이")
            if (fields.reaction !in PlayDraft.reactions) add("가족의 반응")
            if (fields.minutes.toIntOrNull() !in 1..1440) add("방문 시간")
        }
        OutingFooter("가족 기록에 저장", valid, missingHint(missing)) {
            o.saveVisit(fields.title.trim(), fields.minutes.toInt() * 60, fields.reaction, fields.memo, fields.area.trim(),
                LocalDate.parse(fields.day), photo, draft.key)
        }
    }) {
        if (!busy && draft.pendingCreate != null) Notice("저장 결과를 확인할 수 없어요", "가족 기록에 저장을 다시 눌러 결과를 확인해 주세요.")
        VisitContent(draft.initial.title.ifBlank { "나들이 방문 기록" }, fields.day,
            { date -> f.changeEntry { it.copy(day = date) } }, PlayDraft.reactions, fields.reaction,
            { reaction -> f.changeEntry { it.copy(reaction = reaction) } }, fields.memo,
            { text -> f.changeEntry { it.copy(memo = text) } }, editable, latestDate = today,
            earliestDate = (listOf(fields.child) + fields.additionalChildren).mapNotNull { birthOf(f.family, it) }.maxOrNull(), fields = {
                if (o.place == null) AirangField("방문 장소", fields.title, { text -> f.changeEntry { it.copy(title = text.take(120)) } }, "", enabled = editable)
                AirangField("방문 동네", fields.area, { text -> f.changeEntry { it.copy(area = text.take(80)) } }, "선택", enabled = editable)
                if (f.family.children.size > 1 || f.family.children.none { it.id == fields.child })
                    ParticipantPicker(f.family.children, fields.child, fields.additionalChildren, editable) { first, others ->
                        f.changeEntry { it.copy(child = first, additionalChildren = others) }
                    }
                AirangField("방문 시간(분) · 필수", fields.minutes, { text -> f.changeEntry { it.copy(minutes = text.filter(Char::isDigit).take(4)) } },
                    "머문 시간을 1~1440분 사이로 적어주세요.", numeric = true, enabled = editable,
                    error = fields.minutes.isNotEmpty() && fields.minutes.toIntOrNull() !in 1..1440, tag = "방문 시간(분)")
            }, photo = {
                PrimaryButton("사진 추가 · 선택", {
                    try { picker.launch(arrayOf("image/jpeg", "image/png", "image/webp")) }
                    catch (_: android.content.ActivityNotFoundException) { photoError = true }
                }, enabled = editable, secondary = true)
                if (photo.isNotEmpty()) { LocalPhoto(photo); PrimaryButton("가족 사진 제거", { f.changeEntry { it.copy(files = emptyList()) } }, enabled = editable, secondary = true) }
                if (photoError) AText("사진을 열 수 없어요. 다른 사진을 고르거나 사진 없이 저장할 수 있어요.")
            })
    }
    if (discard) ConfirmDialog("작성 중인 기억을 나갈까요?", "나가면 입력한 방문 기억을 지워요.", "저장하지 않고 나가기",
        { discard = false; f.back() }, { discard = false }, "계속 작성하기")
}

private fun reviewAuthor(r: JSONObject) = listOfNotNull(r.textOrNull("authorAlias"), r.textOrNull("neighborhood"),
    r.textOrNull("ageBand")?.let { if (it == "9+") "9세 이상" else "${it}세" }).joinToString(" · ")

@Composable internal fun ReviewFields(title: String, changeTitle: (String) -> Unit, body: String, changeBody: (String) -> Unit,
    area: String, changeArea: (String) -> Unit, enabled: Boolean) {
    AirangField("후기 제목", title, { changeTitle(it.take(120)) }, "", enabled = enabled)
    AirangField("공개할 한 줄 후기", body, { changeBody(it.take(1000)) }, "${body.length} / 1000자", enabled = enabled, tag = "outing_public_body")
    AirangField("공개할 동네", area, { changeArea(it.take(80)) }, "예: 상도동", enabled = enabled)
}

@Composable private fun HostedShareDraft(f: FamilyWorkspace, busy: Boolean, error: String?) {
    val o = f.outings
    val review = o.editorReview
    // A new review starts with the neighbourhood already saved on the visit, so it is not typed twice.
    val initial = remember { review?.text ?: o.pendingReviewInput?.let { ReviewText.read(it) }
        ?: ReviewText("", "", f.record?.textOrNull("neighborhood").orEmpty()) }
    val initialPhotos = remember { review?.photos ?: o.pendingReviewInput?.ids("photoMediaIds").orEmpty() }
    var title by rememberSaveable { mutableStateOf(initial.title) }
    var body by rememberSaveable { mutableStateOf(initial.body) }
    var area by rememberSaveable { mutableStateOf(initial.area) }
    var photos by rememberSaveable { mutableStateOf(initialPhotos) }
    var consent by rememberSaveable(review?.id, review?.version, o.reviewSync) { mutableStateOf(false) }
    var discard by rememberSaveable { mutableStateOf(false) }
    val back = {
        if (ReviewText(title, body, area) != (review?.text ?: initial) || (review == null && photos != initialPhotos)) discard = true
        else f.back()
    }
    val current = o.reviewSync == ReviewSync.CURRENT
    val editable = !busy && current && (review == null || review.state == "draft" ||
        (review.state == "published" && o.policy == true && f.screen == "reviewEdit"))
    val valid = title.isNotBlank() && body.isNotBlank() && area.isNotBlank()
    OutingDetailFrame(OutingScreen.PREVIEW, busy, error, back, footer = {
        val label = when (review?.state) { null -> "공개 미리보기"; "draft" -> "초안 문안 저장"; else -> "공개 문안 저장" }
        OutingFooter(label, editable && valid && (review == null || consent)) {
            if (review == null) o.previewDraft(title, body, area, photos)
            else o.change(title, body, area, consent)
        }
    }) {
        when (o.reviewSync) {
            ReviewSync.NEEDS_LOOKUP -> {
                Notice("저장 결과를 확인하지 못했어요", "연결 후 저장된 후기를 확인하면 작성 중인 문안으로 계속할 수 있어요.")
                PrimaryButton("저장된 후기 다시 확인", o::refreshEditor, enabled = !busy, arrow = false)
            }
            ReviewSync.CHANGED -> {
                Notice("서버의 최신 후기", review?.let {
                    "${reviewState(it.state)} · ${it.text.title} · ${it.text.area} · ${it.text.body}"
                } ?: "이 활동에 저장된 후기가 없어요.")
                if (review == null || review.state == "draft" || (review.state == "published" && o.policy == true && f.screen == "reviewEdit")) {
                    PrimaryButton("작성 중인 문안으로 계속", o::confirmLatestReview, enabled = !busy, arrow = false)
                    if (review != null) PrimaryButton("서버 문안으로 바꾸기", {
                        title = review.text.title; body = review.text.body; area = review.text.area
                        o.confirmLatestReview()
                    }, enabled = !busy, secondary = true, arrow = false)
                } else PrimaryButton("기존 후기 보기", o::viewExistingReview, enabled = !busy)
            }
            ReviewSync.CURRENT -> Unit
        }
        ShareContent("가족 기록과 별도로 공유할 내용만 작성해주세요.", title.ifBlank { "나들이 후기" },
            listOf("나들이 이웃", area).filter(String::isNotBlank).joinToString(" · "), "선택한 사진 ${review?.imageCount ?: photos.size}장") {
            ReviewFields(title, { title = it }, body, { body = it }, area, { area = it }, editable)
            if (review == null) {
                f.record?.ids("photoMediaIds").orEmpty().forEachIndexed { index, id ->
                    ServerPhoto(id, f)
                    ConsentRow("사진 ${index + 1} 선택", id in photos, editable) { checked ->
                        photos = if (checked) photos + id else photos - id
                    }
                }
            } else {
                if (review.imageCount > 0) AText("기존 후기는 문안만 수정할 수 있어요. 선택한 사진은 그대로 유지돼요.", 12)
                review.photos.forEach { ServerPhoto(it, f) }
                val consentLabel = if (review.state == "published") "수정한 문안 공개에 동의합니다." else "이 문안을 후기 초안으로 저장하는 데 동의합니다."
                ConsentRow(consentLabel, consent, editable) { consent = it }
            }
            if (o.policy == false) AText("공개 게시가 꺼져 있어요. 비공개 초안은 저장할 수 있어요.", 12)
        }
    }
    if (discard) ConfirmDialog("작성 중인 공개 후기를 나갈까요?", "입력한 문안과 사진 선택을 지워요.", "저장하지 않고 나가기",
        { discard = false; f.back() }, { discard = false }, "계속 작성하기")
}

@Composable private fun HostedReviewPreview(f: FamilyWorkspace, busy: Boolean, canPublish: Boolean, consent: Boolean,
    onConsent: (Boolean) -> Unit, images: Boolean, onImages: (Boolean) -> Unit, close: () -> Unit) {
    val o = f.outings
    val r = o.preview
    ScreenRefresh(busy, onRefresh = o::refreshPreview)
    if (r == null) {
        if (!busy) PrimaryButton("미리보기 다시 조회", o::refreshPreview, arrow = false)
        return
    }
    val p = r.getJSONObject("publicPreview")
    val state = r.getString("state")
    val count = r.getInt("selectedImageCount")
    ShareContent(reviewState(state), p.optString("title"), reviewAuthor(p), "공개 사진 ${count}장") {
        Notice("공개할 한 줄 후기", p.optString("body"))
        if (state == "draft" && canPublish) {
            ConsentRow("이 문안을 공개하는 데 동의합니다.", consent, !busy, onConsent)
            if (count > 0) ConsentRow("선택한 사진 속 모든 인물의 공개 동의를 확인했습니다.", images, !busy, onImages)
            PrimaryButton("미리보기 닫기", close, enabled = !busy, secondary = true)
        } else if (state == "draft") AText("지금은 미리보기까지 이용할 수 있어요. 이 초안은 공개되지 않았어요.")
        if (state == "draft") PrimaryButton("초안 이어쓰기", o::editPreview, enabled = !busy, secondary = true)
        if (state == "published" && r.optBoolean("enabled")) PrimaryButton("게시 문안 수정", o::editPreview, enabled = !busy)
        if (state == "hidden") AText("숨김 처리된 후기의 문안은 수정할 수 없어요.", 12)
        if (state in setOf("draft", "published", "hidden"))
            ConfirmWrite("후기 삭제", "이 후기를 삭제할까요? 가족 기록은 보관돼요.", busy, o::delete)
    }
}

@Composable private fun HostedFeed(f: FamilyWorkspace, busy: Boolean, outingRecords: () -> Unit) {
    val o = f.outings
    ScreenRefresh(busy, onRefresh = o::community)
    val active = o.policy == true
    val rows = if (active) o.feed.items.orEmpty() else emptyList()
    if (o.policy == false) {
        PausedReviewsCard("우리 가족 나들이 기록 보기", !busy, outingRecords)
    } else ReviewFeedContent("부모 후기", rows.map { ReviewCard(it.getString("id"), it.getString("title"), it.optString("body"), reviewAuthor(it)) },
        !busy, o::openReview, filters = {
            if (active) {
                var editingArea by rememberSaveable { mutableStateOf(false) }
                TextButton(onClick = { editingArea = true }, enabled = !busy) {
                    AText("동네 선택 · ${o.feedArea.ifEmpty { "전체" }}", 13, true, color = AirangColors.Primary)
                }
                if (editingArea) {
                    var area by rememberSaveable { mutableStateOf(o.feedArea) }
                    AirangDialog("동네 선택", { editingArea = false }, titleSize = 18,
                        text = { AirangField("동네 직접 선택", area, { area = it.take(80) }, "비우면 모든 동네를 조회해요.", placeholder = "예: 상도동") },
                        confirm = { DialogButton("동네 적용", { editingArea = false; o.filterFeed(area, o.feedAge) }, primary = true) },
                        dismiss = { DialogButton("취소", { editingArea = false }) })
                }
                val codes = listOf("", "0-2", "3-5", "6-8", "9+")
                val labels = listOf("전체", "0–2세", "3–5세", "6–8세", "9세 이상")
                Choices(labels, labels[codes.indexOf(o.feedAge)], if (busy) null else ({ o.filterFeed(o.feedArea, codes[labels.indexOf(it)]) }), "연령대")
            }
        }, empty = {
            if (active && o.feed.items != null) {
                EmptyReviewFeed(o.feedAge.isNotEmpty() || o.feedArea.isNotEmpty(), !busy, { o.filterFeed("", "") }, outingRecords)
            } else if (!busy) {
                LinkButton("우리 가족 나들이 기록 보기", outingRecords, Modifier.fillMaxWidth())
            }
        })
    if (active && o.feed.cursor != null) PrimaryButton("후기 더 보기", o::moreFeed, enabled = !busy, arrow = false)
    // Not loaded, switched off or empty: reading it again is one visible tap, not only a pull.
    if (!busy && (!active || o.feed.items.isNullOrEmpty()))
        PrimaryButton(if (o.policy == null) "다시 시도" else "후기 다시 확인", o::community, secondary = true, arrow = false)
    WhiteCard(onClick = if (busy) null else ({ o.mine() })) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            SvgAsset("outing_record_88", 48.dp)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                AText("내 후기 관리", 16, true)
                AText("저장한 초안과 게시한 후기를 확인해요.", 12, color = AirangColors.Secondary)
            }
            if (!busy) SvgAsset("hm01_icon_chevron", 16.dp)
        }
    }
}
