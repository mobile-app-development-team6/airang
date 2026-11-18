package com.airang.app.ui

import android.app.DatePickerDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.airang.app.*
import com.airang.app.domain.*
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

@Composable fun OutingHost(vm:OutingViewModel, profile: LocalAccount? = null, navigateTab:(Screen)->Unit) {
    val s by vm.state.collectAsStateWithLifecycle()
    val screen=s.screen ?: return
    val holder=rememberSaveableStateHolder()
    val context=LocalContext.current
    val privatePhoto=rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if(uri!=null) runCatching {
            context.contentResolver.takePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION)
            vm.draft { it.copy(photoUri=uri.toString()) }
        }.onFailure { vm.message("사진을 가져오지 못했어요. 사진 없이도 저장할 수 있어요.") }
    }
    val publicPhoto=rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if(uri!=null) runCatching {
            context.contentResolver.takePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION)
            vm.preview { it.copy(photoUri=uri.toString(),photoConfirmed=false) }
        }.onFailure { vm.message("사진을 가져오지 못했어요. 미리보기 내용은 그대로예요.") }
    }
    val records = { vm.show(null);navigateTab(Screen.RECORDS) }
    val back = { if(!s.busy) { if(s.dialog!=null) vm.dismiss() else if(screen==OutingScreen.SAVED) records() else vm.back() } }
    BackHandler(onBack=back)
    Box(Modifier.fillMaxSize().background(Color.White).windowInsetsPadding(WindowInsets.safeDrawing).imePadding(),contentAlignment=Alignment.TopCenter) {
        Column(Modifier.widthIn(max=600.dp).fillMaxSize().background(AirangColors.Canvas).testTag("screen_${screen.specId}")) {
            Row(Modifier.fillMaxWidth().heightIn(min=56.dp).padding(end=16.dp),verticalAlignment=Alignment.CenterVertically) {
                IconButton(onClick=back,enabled=!s.busy,modifier=Modifier.testTag("outing_back")) { SvgAsset("pl01_icon_back",24.dp,description="뒤로") }
                AText(screen.title,18,true,modifier=Modifier.weight(1f));AText("예시 · 로컬",10,color=AirangColors.Muted)
            }
            RevealViewport(Modifier.weight(1f).fillMaxWidth().background(AirangColors.Background)) {
                holder.SaveableStateProvider("${screen.name}_${s.reader.selectedPlace}_${s.reader.selectedReview}") {
                    Column(Modifier.fillMaxSize().screenEntrance(screen).verticalScroll(rememberScrollState())
                        .padding(horizontal=24.dp).padding(top=12.dp,bottom=24.dp),verticalArrangement=Arrangement.spacedBy(16.dp)) {
                        s.error?.let { ErrorNotice(it,vm::retry) }
                        s.message?.let { AText(it,12,color=AirangColors.Primary,modifier=Modifier.semantics { liveRegion=LiveRegionMode.Polite }) }
                        if(s.loading) SkeletonRows()
                        else if(s.ready) OutingContent(s,vm,profile,records,
                            { runCatching { privatePhoto.launch(arrayOf("image/*")) }.onFailure { vm.message("사진 선택기를 열 수 없어요. 사진 없이 저장할 수 있어요.") } },
                            { runCatching { publicPhoto.launch(arrayOf("image/*")) }.onFailure { vm.message("사진 선택기를 열 수 없어요. 미리보기는 계속할 수 있어요.") } })
                    }
                }
            }
            OutingAction(s,vm,records)
            if(screen in listOf(OutingScreen.RESULTS,OutingScreen.FEED)) BottomTabs(Screen.TOGETHER) { vm.show(null);navigateTab(it) }
        }
    }
    if (s.dialog == "discardMemory") ConfirmDialog("작성 중인 기억을 나갈까요?", "나가면 입력한 방문 기억을 지워요.",
        "저장하지 않고 나가기", vm::discardMemory, vm::dismiss, "계속 작성하기")
    if(s.dialog=="report") AlertDialog(onDismissRequest=vm::dismiss,title={AText("신고 사유 선택 · 데모",18,true)},
        text={Column(Modifier.verticalScroll(rememberScrollState()),verticalArrangement=Arrangement.spacedBy(8.dp)) {
            AText("실제 신고는 전송되지 않아요. 선택한 사유는 이 기기에만 남아요.",12)
            OutingViewModel.reportReasons.forEach { reason -> Row(Modifier.fillMaxWidth().clickable(enabled=!s.busy,role=Role.RadioButton) { vm.reportReason(reason) }.padding(vertical=4.dp),verticalAlignment=Alignment.CenterVertically) {
                RadioButton(selected=s.reader.reportDrafts[s.reader.selectedReview]==reason,onClick=null);AText(reason,12,modifier=Modifier.weight(1f))
            } }
            s.error?.let { AText(it,12,color=MaterialTheme.colorScheme.error) }
        }},confirmButton={TextButton(onClick=vm::submitReport,enabled=!s.busy && s.reader.reportDrafts[s.reader.selectedReview] in OutingViewModel.reportReasons) { AText("기기에만 저장") }},
        dismissButton={TextButton(onClick=vm::dismiss,enabled=!s.busy) { AText("취소") }})
}

@Composable private fun ColumnScope.OutingContent(s:OutingState,vm:OutingViewModel,profile: LocalAccount?,records:()->Unit,privatePhoto:()->Unit,publicPhoto:()->Unit) {
    val r=s.reader;val p=s.place;val context=LocalContext.current
    when(s.screen) {
        OutingScreen.CONDITIONS -> {
            Intro("주말에는\n어디로 가볼까요?","우리 가족에게 맞는 곳을 찾아요.")
            Choices(OutingConditions.stations,r.conditions.station,{ station -> vm.conditions { it.copy(station=station) } },"출발 기준역")
            AText("현재 위치 대신 기준역을 골라요.",11,color=AirangColors.Muted)
            Choices(listOf("30분","1시간","90분"),if(r.conditions.minutes==60) "1시간" else "${r.conditions.minutes}분",{ value -> vm.conditions { it.copy(minutes=when(value) { "1시간"->60;"30분"->30;else->90 }) } },"이동할 수 있는 시간")
            Choices(listOf("실내","실외","무관"),r.conditions.space,{ value -> vm.conditions { it.copy(space=value) } },"어떤 공간이 좋나요?")
            Choices(listOf("가져가요","안 가져가요"),if(r.conditions.stroller) "가져가요" else "안 가져가요",{ value -> vm.conditions { it.copy(stroller=value=="가져가요") } },"유모차를 가져가나요?")
            PrimaryButton("다른 부모들의 나들이 보기",vm::openFeed,secondary=true)
            PrimaryButton("가족 찜 목록 · ${s.favorites.size}",{vm.search(true)},secondary=true)
            if(r.drafts.values.any { !it.saved }) Notice("작성 중인 기억이 있어요","해당 장소의 ‘기록 남기기’를 누르면 이어 쓸 수 있어요.")
            Notice("가상 장소로 둘러보는 데모","30곳의 창작 예시예요. 이동시간도 예시이며 실제 방문 정보가 아니에요. 위치 권한은 사용하지 않아요.")
        }
        OutingScreen.RESULTS -> {
            Intro(if(r.favoritesOnly) "가족이 담아둔 곳" else "같이 가면 더 좋은 곳","${s.childName}와 새로운 추억을 만들어봐요.",if(r.favoritesOnly) "가족 찜 · 로컬" else r.conditions.summary)
            if(s.places.isEmpty() && s.error==null) { Notice(if(r.favoritesOnly) "아직 찜한 장소가 없어요" else "조건에 맞는 장소가 없어요","이동시간이나 공간 조건을 바꿔보세요.");PrimaryButton("조건 바꾸기",{vm.show(OutingScreen.CONDITIONS)},secondary=true) }
            s.places.forEachIndexed { index,place ->
                if(index==0) {
                    PlaceFeature(place.title,"이동 약 ${place.travel[r.conditions.station]}분 · 만 ${place.minAge}–${place.maxAge}세\n${if(place.stroller==true) "유모차 이용 가능" else "유모차 정보 확인"} · 요금 확인 필요 · 예시",88)
                    PrimaryButton("이 장소 자세히 보기",{vm.openPlace(place.id)})
                } else ContentRow(place.title,"이동 약 ${place.travel[r.conditions.station]}분 · 약 ${place.stayMinutes}분 이용","가상 장소 · ${place.type}",place.icon,{vm.openPlace(place.id)},place.rowAsset)
            }
            if(s.places.isNotEmpty()) { PrimaryButton("조건 바꾸기",{vm.show(OutingScreen.CONDITIONS)},secondary=true);AText("최근 56일 방문과 반응을 반영했어요. 장소와 이동시간은 모두 예시예요.",12,color=AirangColors.Muted) }
        }
        OutingScreen.PLACE -> if(p!=null) {
            PlaceFeature(p.title,p.description,96)
            Choices(listOf("${p.minAge}–${p.maxAge}세",p.space,if(p.stroller==true) "유모차" else "유모차 확인"),null)
            WhiteCard {
                PlaceFact("기준역 이동",p.travel[r.conditions.station]?.let { "약 ${it}분 · 예시" } ?: "정보 없음")
                PlaceFact("예상 머무는 시간","${p.stayMinutes}분 · 예시")
                PlaceFact("요금",p.fee ?: "확인 필요");PlaceFact("운영시간",p.hours ?: "방문 전 확인")
            }
            Notice("가기 전에 확인해주세요","${p.source}\n정보 확인일 · ${p.checkedOn ?: "미확인"}")
            PrimaryButton(if(p.id in s.favorites) "가족 찜 해제" else "가족 찜 목록에 저장",vm::favorite,secondary=true,enabled=!s.busy)
            WhiteCard { PlaceFact("주소",p.address ?: "정보 없음");PlaceFact("출처",p.source)
                if(p.address!=null) PrimaryButton("주소 복사",{ (context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("장소 주소",p.address));vm.message("주소를 복사했어요.") },secondary=true)
                if(p.sourceUrl?.startsWith("https://")==true) PrimaryButton("출처에서 확인",{runCatching { context.startActivity(Intent(Intent.ACTION_VIEW,Uri.parse(p.sourceUrl))) }.onFailure { vm.message("출처 링크를 열 수 없어요.") }},secondary=true)
                else AText("확인된 출처 링크가 없어요.",11,color=AirangColors.Muted)
            }
        } else if(s.error==null) Notice("장소를 찾을 수 없어요","삭제되었거나 제공되지 않는 장소예요. 뒤로 돌아가 다른 장소를 골라주세요.")
        OutingScreen.MEMORY -> r.draft?.let { d ->
            Intro("다녀온 기억을 담아요",p?.title ?: "나들이 방문 기록")
            AText("다녀온 날",14,true)
            WhiteCard(modifier=Modifier.testTag("outing_date"),onClick={
                val date=runCatching { LocalDate.parse(d.visitedOn) }.getOrDefault(LocalDate.now())
                DatePickerDialog(context,{_,year,month,day -> vm.draft { it.copy(visitedOn=LocalDate.of(year,month+1,day).toString()) }},date.year,date.monthValue-1,date.dayOfMonth).apply {
                    datePicker.maxDate=LocalDate.now().atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli();show()
                }
            }) { AText(runCatching { LocalDate.parse(d.visitedOn).format(DateTimeFormatter.ofPattern("yyyy년 MM월 dd일")) }.getOrDefault(d.visitedOn),color=AirangColors.Secondary) }
            AText("실제로 방문한 날짜를 선택해주세요.",11,color=AirangColors.Muted)
            Choices(OutingDraft.reactions,d.reaction,{ value -> vm.draft { it.copy(reaction=value) } },"우리 가족에게 어땠나요?")
            AirangField("기억할 한 줄 · 선택",d.memo,{value -> vm.draft { it.copy(memo=value.take(200)) }},"${d.memo.length} / 200자",enabled=!s.busy,tag="outing_memo")
            Choices(OutingDraft.strollerExperiences,d.stroller,{value -> vm.draft { it.copy(stroller=value) }},"유모차 이용 경험")
            PrimaryButton("사진 추가 · 선택",privatePhoto,secondary=true,enabled=!s.busy)
            if(d.photoUri.isNotEmpty()) { LocalPhoto(d.photoUri);PrimaryButton("가족 사진 제거",{vm.draft { it.copy(photoUri="") }},secondary=true,enabled=!s.busy) }
            AText("먼저 우리 가족에게만 저장해요. 공개 후기는 별도로 선택해요.",12,color=AirangColors.Secondary)
        }
        OutingScreen.SAVED -> {
            Feature("우리 가족의 추억에\n잘 담았어요","${p?.title.orEmpty()} · 나들이 기록 저장 완료","record",88.dp,celebrate=true,assetFile="outing_record_88")
            Notice("다른 부모에게도 알려줄까요?","공유할 내용만 따로 골라보세요. 지금은 미리보기만 제공하며 실제 게시되지 않아요.")
            ContentRow("공유할 수 있는 내용","장소 · 연령대 · 방문 반응 · 짧은 후기","사진은 자동으로 첨부하지 않아요.","pin",illustrationFile="outing_pin_40")
            PrimaryButton("우리 가족만 간직할게요",records,secondary=true)
        }
        OutingScreen.PREVIEW -> r.preview?.let { preview ->
            Intro("이 내용만 공유해요","공유 화면 미리보기 · 실제로 게시되지 않아요.")
            ContentRow(p?.title.orEmpty(),"${preview.nickname} · ${preview.neighborhood} · ${preview.ageBand}","${preview.reaction} · 나들이","pin",illustrationFile="outing_pin_40")
            if (profile != null) PrimaryButton("내 프로필의 닉네임·동네 사용", {
                vm.preview { it.copy(nickname = profile.name, neighborhood = profile.district.ifBlank { it.neighborhood }) }
            }, secondary = true)
            AirangField("공개 닉네임",preview.nickname,{value -> vm.preview { it.copy(nickname=value.take(20)) }},"이번 후기에 표시할 이름을 확인해주세요.",tag="outing_nickname")
            Choices((listOf("동작구","마포구","강남구") + preview.neighborhood).distinct(),preview.neighborhood,{value -> vm.preview { it.copy(neighborhood=value) }},"공개할 동네")
            AirangField("공개할 한 줄 후기",preview.body,{value -> vm.preview { it.copy(body=value.take(200)) }},"가족 메모를 그대로 공개하지 않아요. ${preview.body.length} / 200자",tag="outing_public_body")
            PrimaryButton("공개할 사진 직접 고르기",publicPhoto,secondary=true)
            if(preview.photoUri.isNotBlank()) { LocalPhoto(preview.photoUri);PrimaryButton("미리보기 사진 제거",{vm.preview { it.copy(photoUri="",photoConfirmed=false) }},secondary=true) }
            Row(Modifier.fillMaxWidth().clickable(role=Role.Checkbox) { vm.preview { it.copy(photoConfirmed=!it.photoConfirmed) } }.semantics { stateDescription=if(preview.photoConfirmed) "확인함" else "확인 전" },verticalAlignment=Alignment.CenterVertically) {
                Checkbox(preview.photoConfirmed,null);AText("사진에 아이 얼굴과 개인정보가 없는지 확인했어요.",12,modifier=Modifier.weight(1f))
            }
            Notice("아이의 정보는 담지 않아요","이름·생년월·가족 관계·목소리는 자동으로 담지 않아요. 직접 쓴 글과 고른 사진도 확인해주세요. 얼굴 자동 검사는 하지 않아요.")
        }
        OutingScreen.FEED -> {
            Intro("다녀와서 좋았던 곳","다른 부모들의 작은 팁을 만나보세요.","부모 후기 · 예시 데이터")
            Choices(listOf("전체","동작구","마포구","강남구"),r.filter.neighborhood,{value -> vm.filter { it.copy(neighborhood=value) }},"동네 직접 선택")
            Choices(listOf("전체","2세","3–4세","5–6세"),r.filter.ageBand,{value -> vm.filter { it.copy(ageBand=value) }},"연령대")
            if(s.reviews.isEmpty() && s.error==null) { Notice("조건에 맞는 후기가 없어요","다른 연령이나 동네를 골라보세요.");PrimaryButton("전체 후기 보기",{vm.filter { ReviewFilter() }},secondary=true);PrimaryButton("내 나들이 기록 보기",records,secondary=true) }
            s.reviews.forEachIndexed { index,review ->
                val title=DemoOutingCatalog.all.find { it.id==review.placeId }?.title ?: "나들이 장소"
                if(index==0) { PlaceFeature(title,"“${review.body.lineSequence().first()}”\n${review.nickname} · ${review.age}세 · ${review.reaction}",72);PrimaryButton("나들이 후기 읽기",{vm.openReview(review.id)}) }
                else ContentRow(title,"“${review.body}”","${review.nickname} · ${review.age}세","book",{vm.openReview(review.id)},"story_book_40")
            }
            AText("실제 부모의 게시글이 아닌 창작 예시예요. 실제 공개 피드는 아직 연결되지 않았어요.",12,color=AirangColors.Muted)
        }
        OutingScreen.REVIEW -> s.review?.let { review ->
            AText("${review.nickname} · ${review.neighborhood} · ${review.age}세",12,true,AirangColors.Primary)
            PlaceFeature(DemoOutingCatalog.all.find { it.id==review.placeId }?.title ?: "나들이 장소","${review.reaction} · 예시 후기",88)
            Notice("다녀와 보니 좋았어요",review.body)
            PrimaryButton("${if(review.id in r.helpful) "✓ " else ""}도움 됐어요  ${review.helpful+if(review.id in r.helpful) 1 else 0}",vm::helpful,secondary=true,enabled=!s.busy,tag="outing_helpful")
            WhiteCard(onClick=vm::report) { AText(if(review.id in r.reports) "신고 예시 저장됨" else "후기 신고하기") }
            AText("예시 후기예요. 도움·신고는 이 기기에만 반영해요.",12,color=AirangColors.Muted)
        } ?: if(s.error==null) { Notice("이 후기를 볼 수 없어요","삭제되었거나 숨겨진 후기예요.");PrimaryButton("후기 목록으로",vm::openFeed,secondary=true) } else Unit
        null -> Unit
    }
}

@Composable private fun OutingAction(s:OutingState,vm:OutingViewModel,records:()->Unit) {
    val action:Pair<String,()->Unit>?=when(s.screen) {
        OutingScreen.CONDITIONS -> "우리 가족 장소 찾기" to { vm.search() }
        OutingScreen.PLACE -> if(s.place!=null) "다녀왔어요 · 기록 남기기" to vm::beginMemory else null
        OutingScreen.MEMORY -> "가족 기록에 저장" to vm::saveMemory
        OutingScreen.SAVED -> "공유할 내용 고르기" to vm::openPreview
        OutingScreen.PREVIEW -> "미리보기 닫기" to records
        OutingScreen.REVIEW -> s.review?.let { review -> "이 장소 살펴보기" to { vm.openPlace(review.placeId,OutingScreen.REVIEW) } }
        else -> null
    }
    if(action!=null) Column(Modifier.fillMaxWidth().background(Color.White).padding(horizontal=24.dp,vertical=16.dp)) {
        PrimaryButton(action.first,action.second,enabled=s.ready && !s.loading && !s.busy &&
            (s.screen!=OutingScreen.MEMORY || (s.reader.draft?.error()==null && s.reader.draft!=null && s.place!=null)),loading=s.busy,tag="outing_primary")
    }
}

private val OutingGradient=Brush.linearGradient(listOf(Color(0xFFE7F5EF),Color(0xFFF3F8EF)))
@Composable private fun PlaceFeature(title:String,body:String,size:Int) = Feature(title,body,"pin",size.dp,assetFile="outing_pin_$size",background=OutingGradient)
@Composable private fun PlaceFact(label:String,value:String) {
    Row(Modifier.fillMaxWidth().padding(vertical=8.dp),horizontalArrangement=Arrangement.spacedBy(12.dp)) {
        AText(label,14,modifier=Modifier.weight(1f));AText(value,12,color=AirangColors.Muted,modifier=Modifier.weight(1f))
    }
}
