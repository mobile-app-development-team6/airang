package com.airang.app.ui

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.airang.app.*
import com.airang.app.domain.*
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

@Composable fun StoryHost(vm: StoryViewModel, navigateTab: (Screen) -> Unit, viewRecord: (String) -> Unit) {
    val s by vm.state.collectAsStateWithLifecycle()
    val screen = s.screen ?: return
    var denied by rememberSaveable(screen) { mutableStateOf(false) }
    val holder = rememberSaveableStateHolder()
    BackHandler { if (s.dialog != null) vm.dismiss() else vm.back() }
    Box(Modifier.fillMaxSize().background(Color.White).windowInsetsPadding(WindowInsets.safeDrawing).imePadding(), contentAlignment = Alignment.TopCenter) {
        if (denied) {
            MicrophoneRecovery(vm) { denied = false }
            return@Box
        }
        val reading = s.session
        if (screen == StoryScreen.PREPARE && reading != null && !reading.preparing && reading.prepared.values.any { it.error != null }) {
            FailedSentences(s, vm)
            return@Box
        }
        Column(Modifier.widthIn(max = 600.dp).fillMaxSize().background(AirangColors.Canvas).testTag("screen_${screen.specId}")) {
            Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(end = 20.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = vm::back, Modifier.testTag("story_back")) { SvgAsset("pl01_icon_back", 24.dp, description = "뒤로") }
                AText(screen.title, 18, true, modifier = Modifier.weight(1f)); AText("로컬", 10, color = AirangColors.Muted)
            }
            RevealViewport(Modifier.weight(1f).fillMaxWidth().background(AirangColors.Background)) {
                holder.SaveableStateProvider("${screen.name}_${if (screen == StoryScreen.SHELF) "" else s.reader.selectedBook}") {
                    Column(Modifier.fillMaxSize().screenEntrance(screen).verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).padding(top = 12.dp, bottom = 24.dp),
                        verticalArrangement = Arrangement.spacedBy(if (screen in listOf(StoryScreen.LINE_RECORD, StoryScreen.REVIEW)) 12.dp else 16.dp)) {
                        if (s.loading) SkeletonRows()
                        else {
                            if (s.error != null) ErrorNotice(s.error!!, vm::retry)
                            s.message?.let { AText(it, 12, color = AirangColors.Primary, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
                            StoryContent(s, vm) { denied = true }
                        }
                    }
                }
            }
            StoryAction(s, vm, viewRecord)
            if (screen == StoryScreen.SHELF) BottomTabs(Screen.TOGETHER) { vm.show(null); navigateTab(it) }
        }
    }
    s.dialog?.let { dialog ->
        AlertDialog(onDismissRequest = vm::dismiss, title = { AText(if (dialog == "caregiver") "보호자 읽기 설정" else "이 문장을 다시 저장할까요?", 18, true) },
            text = { AText(if (dialog == "caregiver") "보호자가 읽기 속도와 화면 이동 방식을 설정해주세요." else "이 문장의 기존 녹음을 새 녹음으로 바꿔요. 확인하기 전까지 기존 녹음은 유지돼요.") },
            confirmButton = { TextButton(onClick = if (dialog == "caregiver") vm::confirmSettings else vm::useRecording) { AText(if (dialog == "caregiver") "보호자예요" else "새 녹음 사용", bold = true) } },
            dismissButton = { TextButton(onClick = vm::dismiss) { AText("취소") } })
    }
}

@Composable private fun ColumnScope.StoryContent(s: StoryState, vm: StoryViewModel, onDenied: () -> Unit) {
    val b = s.book; val reading = s.session
    when (s.screen) {
        StoryScreen.SHELF -> {
            Intro("익숙한 목소리로\n포근한 이야기", "오늘 밤, 함께 이야기 속으로 떠나요.", "가족 목소리 동화")
            Choices(listOf("전체", "찜한 동화", "4–5세"), s.reader.filter, vm::filter)
            if (s.visibleBooks.isEmpty()) {
                Notice("아직 담아둔 동화가 없어요", "전체 책장에서 마음에 드는 동화를 찾아보세요.")
                PrimaryButton("전체 동화 보기", { vm.filter("전체") }, secondary = true)
            }
            s.visibleBooks.forEachIndexed { index, book ->
                if (index == 0) {
                    Feature(book.title, "데모 예문 · ${book.pages}쪽 · 역할 ${book.roles.size}개", "book", 80.dp, assetFile = "story_book_80")
                    PrimaryButton("가족 목소리로 읽어줘", { vm.openBook(book.id) })
                } else ContentRow(book.title, "${book.minAge}세부터 · 짧은 데모 동화", "함께 읽어보기", "book", { vm.openBook(book.id) }, "story_book_40")
            }
            Notice("인터넷 없이 읽는 데모 책장", "창작 예문 3편을 담았어요. 가족 배정 음성은 기본 데모 음성으로 들려드려요. 직접 녹음한 문장은 내 목소리로 재생돼요.")
        }
        StoryScreen.DETAIL -> if (b != null) {
            Feature(b.title, b.description, "book", 112.dp, assetFile = "story_book_112")
            Choices(listOf("${b.pages}쪽", "짧은 데모", "역할 ${b.roles.size}개"), null)
            Notice("누가 읽어주면 좋을까요?", b.roles.joinToString(" · ") { it.name })
            AText(b.source, 12, color = AirangColors.Secondary)
            PrimaryButton(if (b.id in s.favoriteIds) "찜 해제" else "동화 찜하기", vm::favorite, secondary = true, enabled = !s.busy)
            PrimaryButton("내 문장 직접 읽기", vm::openLines, secondary = true)
            if (reading?.prepared?.isNotEmpty() == true || reading?.complete == true) PrimaryButton("읽던 동화 이어보기", vm::resume, secondary = true)
            if (s.library.voices.values.none { it.selectable }) Notice("아직 등록된 가족 목소리가 없어요", "기본 데모 음성으로 듣거나, AI 없이 내 문장을 직접 읽을 수 있어요.")
        }
        StoryScreen.CAST -> if (b != null) {
            Intro("누가 읽어줄까요?", "한 사람이 여러 역할을 맡아도 괜찮아요.", b.title)
            b.roles.forEachIndexed { index, role -> ContentRow(role.name, vm.voiceLabel(reading?.casting?.get(role.id)), "목소리 고르기", "book",
                { vm.chooseRole(role.id) }, listOf("story_book_40", "story_user_40", "story_record_40")[index % 3]) }
            PrimaryButton("지난 배정 불러오기", vm::restoreCasting, secondary = true, enabled = !s.busy)
            PrimaryButton("모두 기본 음성으로 듣기", vm::useBasicForAll, secondary = true, enabled = !s.busy)
            Notice("역할마다 목소리를 골라주세요", "준비된 목소리와 직접 읽기를 선택할 수 있어요. Mock 가족 배정은 음성을 복제하지 않고 기본 데모 음성을 재생해요.")
        }
        StoryScreen.CHOICE -> {
            Intro("어떤 목소리로 읽을까요?", "미리듣기는 선택을 바꾸지 않아요.", b?.roles?.find { it.id == s.role }?.name)
            val choices = s.members.mapNotNull { member -> s.library.voices[member.userId]?.takeIf { it.selectable }?.let {
                VoiceChoice(VoiceKind.FAMILY, member.userId, it.version)
            } } + VoiceChoice() + VoiceChoice(VoiceKind.DIRECT, s.actor, "direct-v1")
            choices.forEach { choice ->
                val selected = choice == s.choice
                ContentRow((if (selected) "✓ " else "") + vm.voiceLabel(choice), when(choice.kind) {
                    VoiceKind.FAMILY -> "등록한 원본 녹음을 미리 들어요"; VoiceKind.BASIC -> "기기에 포함된 한국어 데모"; VoiceKind.DIRECT -> "AI 목소리 없이 내 문장을 녹음해요"
                }, if (selected) "선택됨" else "선택하기", "book", { vm.choose(choice) }, when(choice.kind) { VoiceKind.FAMILY -> "story_user_40"; VoiceKind.BASIC -> "story_sound_40"; VoiceKind.DIRECT -> "story_record_40" })
                if (choice.kind != VoiceKind.DIRECT) PrimaryButton("${vm.voiceLabel(choice)} 미리듣기", { vm.previewChoice(choice) }, secondary = true, enabled = !s.busy)
            }
            if (s.playing || s.playLoading) PrimaryButton("미리듣기 멈추기", vm::pause, secondary = true)
            PrimaryButton("내 목소리 등록·관리", vm::openVoice, secondary = true)
        }
        StoryScreen.PREPARE -> {
            Feature("우리 가족의 목소리를\n한 문장씩 담고 있어요", "${reading?.prepared?.values?.count { it.file.isNotBlank() } ?: 0} / ${b?.sentences?.size ?: 0}문장 준비됨", "book", 104.dp, assetFile = "story_book_104")
            LinearProgressIndicator(progress = { (reading?.prepared?.values?.count { it.file.isNotBlank() } ?: 0).toFloat() / (b?.sentences?.size ?: 1) }, modifier = Modifier.fillMaxWidth().height(8.dp), color = AirangColors.Primary)
            Notice("첫 페이지부터 들을 수 있어요", "다른 화면에 다녀와도 같은 작업을 이어가요. 준비되지 않은 문장은 자동으로 건너뛰지 않아요.")
            ContentRow("이번 동화의 가족 캐스팅", vm.castingText(), "기기에 저장되는 데모 음성", "record", illustrationFile = "story_record_40")
            PrimaryButton("책장으로 돌아가기", { vm.show(StoryScreen.SHELF) }, secondary = true)
        }
        StoryScreen.PLAYER -> if (b != null && reading != null) {
            val line = b.sentences[reading.position.coerceIn(b.sentences.indices)]
            val prepared = reading.prepared[line.id]
            AText("${line.page + 1} / ${b.pages}쪽 · ${if (prepared?.fallback == true) "기본 음성으로 대체" else vm.voiceLabel(reading.casting[line.role])}", 12, true, AirangColors.Primary)
            Feature(line.text, b.title, "book", 104.dp, assetFile = "story_book_104")
            Notice("${b.roles.find { it.id == line.role }?.name}의 이야기", if (reading.casting[line.role]?.kind == VoiceKind.DIRECT && prepared?.fallback != true) "가족이 직접 읽은 문장이에요." else "한국어 데모 음성이에요. 가족의 목소리를 복제하지 않았어요.")
            LinearProgressIndicator(progress = { reading.position.toFloat() / b.sentences.size }, modifier = Modifier.fillMaxWidth().height(8.dp), color = AirangColors.Primary)
            PrimaryButton(if (s.playing) "일시정지" else if (s.playLoading) "재생 준비 중" else "재생", vm::togglePlay, Modifier.heightIn(min = 64.dp), tag = "story_play")
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                PrimaryButton("이전 쪽", { vm.page(-1) }, Modifier.weight(1f).heightIn(min = 64.dp), enabled = line.page > 0 && !s.busy, secondary = true)
                PrimaryButton("다음 쪽", { vm.page(1) }, Modifier.weight(1f).heightIn(min = 64.dp), enabled = line.page < b.pages - 1 && !s.busy, secondary = true)
            }
            b.sentences.withIndex().filter { it.value.page == line.page }.forEach { (index, sentence) ->
                WhiteCard(onClick = { vm.selectLine(index) }) { AText((if (reading.highlight && index == reading.position) "▶ " else "") + sentence.text, color = if (reading.highlight && index == reading.position) AirangColors.Primary else AirangColors.Ink) }
            }
            PrimaryButton("보호자 읽기 설정", vm::requestSettings, secondary = true)
            PrimaryButton("음성 준비 상태 보기", { vm.show(StoryScreen.PREPARE) }, secondary = true)
        }
        StoryScreen.SETTINGS -> {
            Intro("우리에게 맞게 읽어요", "읽던 문장은 그대로 남아 있어요.")
            Choices(listOf("천천히", "보통", "조금 빠르게"), when(reading?.speed) { .8f -> "천천히"; 1.2f -> "조금 빠르게"; else -> "보통" },
                { vm.settings(speed = when(it) { "천천히" -> .8f; "조금 빠르게" -> 1.2f; else -> 1f }) }, "읽기 속도")
            WhiteCard {
                StoryToggle("페이지 자동 넘김", reading?.autoPage == true, !s.busy) { vm.settings(autoPage = it) }
                StoryToggle("읽는 문장 강조", reading?.highlight == true, !s.busy) { vm.settings(highlight = it) }
                AText("음성 종류 · 기본 데모 / 직접 읽기", 12, color = AirangColors.Secondary)
            }
            Notice("내 목소리 그대로 읽어줄게", "AI 목소리 없이도 내가 맡은 문장을 직접 녹음할 수 있어요.")
            PrimaryButton("내 문장 직접 읽기", vm::openLines, secondary = true)
        }
        StoryScreen.COMPLETE -> {
            Feature("이야기 한 편이\n우리의 추억이 됐어요", b?.title.orEmpty(), "record", 112.dp, celebrate = true, assetFile = "story_record_112")
            Notice("함께 읽은 가족", vm.castingText())
            PrimaryButton("다시 듣기", vm::replay, enabled = !s.busy, secondary = true)
            PrimaryButton("책장으로 돌아가기", { vm.show(StoryScreen.SHELF) }, secondary = true)
            AText(if (reading?.saved == true) "이 기기의 가족 기록에 저장했어요." else "마지막 문장까지 들은 이번 회차를 한 번만 저장해요.", 12, color = AirangColors.Secondary)
        }
        StoryScreen.LINES -> {
            Intro("내 목소리 그대로\n읽어줄게", "AI 목소리 없이 직접 읽을 수 있어요.", b?.title)
            val own = vm.ownLines()
            if (own.isEmpty()) {
                Notice("내가 읽을 역할을 먼저 골라주세요", "내 계정에 맡긴 역할의 문장만 녹음할 수 있어요.")
                b?.roles?.forEach { role -> PrimaryButton("${role.name} 역할 내가 읽기", { vm.assignMyRole(role.id) }, secondary = true, enabled = !s.busy) }
            }
            own.forEachIndexed { index, line ->
                val clip = s.library.recordings[StoryRules.directKey(s.actor, b!!.id, line.id)]
                ContentRow("${index + 1}. ${line.text}", if (clip != null) "녹음 완료 · 기기 저장" else "아직 녹음하지 않았어요", if (clip != null) "다시 녹음" else "문장 녹음하기", "book", { vm.openLine(line.id) }, "story_book_40")
                if (clip != null) PrimaryButton("${index + 1}번 문장 다시 듣기", { vm.previewLine(line) }, secondary = true)
            }
            Notice("내가 맡은 문장만 보여요", "다른 역할을 읽으려면 가족 캐스팅에서 역할을 바꿔주세요. 녹음하지 않은 문장은 기본 음성 사용을 직접 선택해야 해요.")
            PrimaryButton("가족 캐스팅으로", { vm.show(StoryScreen.CAST) }, secondary = true)
        }
        StoryScreen.LINE_RECORD -> {
            Intro("이 문장을 읽어주세요", "평소 아이에게 말하듯 다정하게.", b?.roles?.find { it.id == s.line?.role }?.name)
            Feature("“${s.line?.text.orEmpty()}”", b?.title.orEmpty(), "book", 64.dp, assetFile = "story_book_64")
            RecordingPanel(s)
            RecordButton(s, vm, onDenied)
            if (!s.recording && s.clip != null) {
                PrimaryButton("녹음 미리듣기", vm::previewDraft, secondary = true)
                s.clip?.issue(1_000)?.let { Notice("다시 읽어주세요", it) }
            }
            AText("이 녹음은 이 기기의 가족 동화에서 사용해요.", 12, color = AirangColors.Secondary)
        }
        StoryScreen.CONSENT -> {
            Feature("멀리 있어도,\n목소리는 가까이", "나의 목소리로 우리 가족의 동화를 읽어요.", "sound", 88.dp, assetFile = "story_sound_88")
            Notice("어디에 사용되나요?", "현재는 로컬 Mock 모드예요. 녹음은 이 기기에 저장되고 외부에 전송되지 않아요. AI 음성 복제 없이 기본 데모 음성을 사용해요. 내 목소리에서 샘플과 배정을 삭제할 수 있어요.")
            StoryConsent("직접 녹음한 본인의 목소리입니다.", s.consentSelf, vm::consentSelf)
            StoryConsent("목소리 준비 데모와 가족 내 사용에 동의합니다.", s.consentFamily, vm::consentFamily)
            PrimaryButton("AI 없이 직접 읽어주기", vm::openLines, secondary = true)
            AText("실제 AI 서비스 연결 시 처리 업체·보관 기간을 안내하고 다시 동의를 받아요.", 12, color = AirangColors.Secondary)
        }
        StoryScreen.VOICE_RECORD -> {
            Intro("평소처럼 읽어주세요", "로컬 데모는 5초 이상, 최대 1분까지 녹음해요.", "조용한 곳에서 자연스럽게")
            Notice("읽을 문장", "오늘도 함께해서 참 반가워.\n창문 밖에는 따뜻한 햇살이 비치고,\n우리의 작은 이야기가 시작돼.\n지금 이 순간을 오래 기억하고 싶어.")
            RecordingPanel(s); RecordButton(s, vm, onDenied)
            if (!s.recording && s.ownVoice.draft != null) PrimaryButton("이전 녹음 확인하기", { vm.show(StoryScreen.REVIEW) }, secondary = true)
            AText("잠시 멈춰야 한다면 녹음을 끝내고 확인해주세요.", 12, color = AirangColors.Secondary)
        }
        StoryScreen.REVIEW -> {
            Intro("목소리를 확인해보세요", "잘 들리는지 먼저 들어봐요.")
            RecordingPanel(s); PrimaryButton("내 목소리 미리듣기", vm::previewDraft, secondary = true, enabled = s.clip != null)
            WhiteCard {
                AText("녹음 길이 · ${if ((s.clip?.durationMs ?: 0) >= 5_000) "5초 이상 확인됨" else "5초 이상 필요"}")
                AText("소리 감지 · ${if ((s.clip?.peak ?: 0) >= 300) "확인됨" else "작거나 감지되지 않음"}")
                AText("주변 소음 · 정밀 검사 미지원", 12, color = AirangColors.Secondary)
            }
            s.clip?.issue(5_000)?.let { Notice("다시 녹음해주세요", it) }
            AText("기기 내 길이·소리 크기만 확인해요. AI 공급자의 품질 검사는 실제 연동 시 적용돼요.", 12, color = AirangColors.Secondary)
            PrimaryButton("다시 녹음하기", { vm.show(StoryScreen.VOICE_RECORD) }, secondary = true)
        }
        StoryScreen.VOICE_PREPARE -> {
            Feature("가족의 이야기에\n내 목소리를 담고 있어요", voiceStatus(s.ownVoice), "sound", 112.dp, assetFile = "story_sound_112")
            Notice("잠시 다른 화면을 봐도 괜찮아요", "준비가 끝나면 내 목소리에 표시돼요. 현재는 AI 생성 없이 로컬 데모 상태를 준비해요.")
            ContentRow("내 목소리", voiceStatus(s.ownVoice), "외부 전송 없음", "record", illustrationFile = "story_record_40")
            s.ownVoice.error?.let { Notice("녹음은 보관하고 있어요", it); PrimaryButton("같은 녹음으로 다시 요청", vm::requestVoice, secondary = true, enabled = !s.busy) }
            PrimaryButton("동화 책장 둘러보기", { vm.openShelf() }, secondary = true)
        }
        StoryScreen.VOICE -> {
            val p = s.ownVoice
            Feature("${s.members.find { it.userId == s.actor }?.name ?: "나"}의 목소리", voiceStatus(p), "user", 88.dp, assetFile = "story_user_88")
            if (p.current != null) {
                PrimaryButton("목소리 미리듣기", vm::previewOwn, secondary = true, enabled = p.status != VoiceJobState.DELETING)
                WhiteCard {
                    AText("사용 범위 · 이 기기의 가족 동화")
                    AText("등록일 · ${Instant.ofEpochMilli(p.registeredAt).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("yyyy.MM.dd"))}")
                    AText("Mock 프로필 · 미리듣기는 원본 녹음", 12, color = AirangColors.Secondary)
                }
            } else Notice("아직 등록한 목소리가 없어요", "내 목소리를 녹음하거나 AI 없이 직접 읽어주세요.")
            if (p.status in setOf(VoiceJobState.QUEUED, VoiceJobState.PROCESSING, VoiceJobState.FAILED)) PrimaryButton("목소리 준비 상태 보기", { vm.show(StoryScreen.VOICE_PREPARE) }, secondary = true)
            if (p.draft != null && p.status !in setOf(VoiceJobState.QUEUED, VoiceJobState.PROCESSING, VoiceJobState.DELETING)) PrimaryButton("저장된 녹음 이어서 확인", { vm.show(StoryScreen.REVIEW) }, secondary = true)
            PrimaryButton(if (p.current == null) "목소리 등록하기" else "다시 녹음하기", vm::consent, secondary = true, enabled = !s.busy && p.status !in setOf(VoiceJobState.QUEUED, VoiceJobState.PROCESSING, VoiceJobState.DELETING))
            if (p.current != null || p.draft != null || p.status == VoiceJobState.DELETING) PrimaryButton("목소리 삭제", { vm.show(StoryScreen.DELETE) }, secondary = true, enabled = !s.busy)
            PrimaryButton("내 문장 직접 읽기", vm::openLines, secondary = true)
            AText("내 목소리는 내가 직접 관리할 수 있어요.", 12, color = AirangColors.Secondary)
        }
        StoryScreen.DELETE -> {
            Intro("이 목소리를\n더 이상 사용하지 않을까요?", "내 목소리")
            Notice("삭제되는 내용", "이 기기의 목소리 샘플과 Mock 프로필, 관련 동화 음원을 삭제해요. 실제 AI 서비스에는 전송된 정보가 없어요.")
            Notice("이 목소리를 쓴 동화", "목소리를 다시 고르고 준비해야 해요. 직접 읽기 문장 녹음과 가족 활동 기록은 남아요.")
            PrimaryButton("계속 사용할게요", { vm.show(StoryScreen.VOICE) }, secondary = true, enabled = !s.busy)
            if (s.ownVoice.status == VoiceJobState.DELETING) AText("삭제 완료 전까지 새 동화에 사용할 수 없어요. 실패했다면 다시 요청해주세요.", 12)
        }
        null -> Unit
    }
}

@Composable private fun StoryAction(s: StoryState, vm: StoryViewModel, viewRecord: (String) -> Unit) {
    val action: Pair<String, () -> Unit>? = when(s.screen) {
        StoryScreen.DETAIL -> "가족 캐스팅 시작" to { vm.show(StoryScreen.CAST) }
        StoryScreen.CAST -> "이 목소리로 동화 준비" to vm::prepare
        StoryScreen.CHOICE -> "이 목소리 선택" to vm::confirmChoice
        StoryScreen.PREPARE -> "준비된 페이지부터 듣기" to { vm.show(StoryScreen.PLAYER) }
        StoryScreen.SETTINGS -> "동화로 돌아가기" to { vm.show(StoryScreen.PLAYER) }
        StoryScreen.COMPLETE -> if (s.session?.saved == true) "우리 가족 기록 보기" to { viewRecord(s.session!!.id) } else "우리 가족 기록에 저장" to vm::saveCompletion
        StoryScreen.LINES -> "다음 문장 녹음" to { vm.ownLines().firstOrNull { StoryRules.directKey(s.actor, s.reader.selectedBook, it.id) !in s.library.recordings }?.let { vm.openLine(it.id) } }
        StoryScreen.LINE_RECORD -> "이 녹음 사용하기" to vm::requestUseRecording
        StoryScreen.CONSENT -> "동의하고 녹음하기" to vm::acceptConsent
        StoryScreen.REVIEW -> "이 녹음으로 목소리 만들기" to vm::requestVoice
        StoryScreen.VOICE_PREPARE -> "내 목소리로 돌아가기" to { vm.show(StoryScreen.VOICE) }
        StoryScreen.DELETE -> "목소리 삭제 요청" to vm::deleteVoice
        else -> null
    }
    if (action != null) {
        val enabled = !s.loading && !s.busy && when(s.screen) {
            StoryScreen.CAST -> s.allCast
            StoryScreen.CHOICE -> s.choice != null
            StoryScreen.PREPARE -> vm.firstPageReady()
            StoryScreen.COMPLETE -> s.session?.complete == true
            StoryScreen.LINES -> vm.ownLines().any { StoryRules.directKey(s.actor, s.reader.selectedBook, it.id) !in s.library.recordings }
            StoryScreen.LINE_RECORD -> !s.recording && s.clip != null && s.clip?.issue(1_000) == null
            StoryScreen.CONSENT -> s.consentSelf && s.consentFamily
            StoryScreen.REVIEW -> s.clip != null && s.clip?.issue(5_000) == null
            else -> true
        }
        Box(Modifier.fillMaxWidth().background(Color.White).padding(horizontal = 24.dp, vertical = 16.dp)) {
            PrimaryButton(action.first, action.second, enabled = enabled, loading = s.busy, tag = "story_primary")
        }
    }
}
private fun voiceStatus(p: VoiceProfile) = when(p.status) {
    VoiceJobState.NONE -> "목소리 등록 전"; VoiceJobState.QUEUED -> "Mock 준비 대기"; VoiceJobState.PROCESSING -> "Mock 준비 중"
    VoiceJobState.READY -> "Mock 가족 음성 · 준비됨"; VoiceJobState.FAILED -> "목소리 준비 실패"; VoiceJobState.DELETING -> "기기에서 삭제 중"
}
@Composable private fun StoryConsent(label: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(role = Role.Checkbox) { onChange(!checked) }, verticalAlignment = Alignment.CenterVertically) {
        Checkbox(checked, onChange); AText(label, 12, modifier = Modifier.weight(1f), color = AirangColors.Secondary)
    }
}
@Composable private fun StoryToggle(label: String, checked: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) { AText(label, modifier = Modifier.weight(1f)); Switch(checked, onChange, enabled = enabled) }
}
@Composable private fun RecordingPanel(s: StoryState) {
    val values = if (s.recording) s.meter.waveform else s.clip?.waveform.orEmpty()
    val duration = if (s.recording) s.meter.durationMs else s.clip?.durationMs ?: 0
    Row(Modifier.fillMaxWidth().height(112.dp).clip(RoundedCornerShape(24.dp)).background(AirangColors.Soft),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally)) {
        repeat(12) { i -> Box(Modifier.width(6.dp).height((12 + ((values.getOrNull(i) ?: 0) / 32767f * 52).toInt()).dp).clip(RoundedCornerShape(3.dp)).background(AirangColors.Primary)) }
    }
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(AirangColors.Soft).padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        AText("%02d:%02d".format(duration / 60000, duration / 1000 % 60), if (s.screen == StoryScreen.LINE_RECORD) 36 else 48, true, AirangColors.Primary)
        AText(if (s.recording) "녹음 중" else if (s.clip != null) "녹음한 길이" else "녹음 준비", 12, color = AirangColors.Secondary)
    }
}
@Composable private fun RecordButton(s: StoryState, vm: StoryViewModel, onDenied: () -> Unit) {
    val context = LocalContext.current
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) vm.startRecording() else onDenied()
    }
    PrimaryButton(if (s.recording) "녹음 끝내기 · 확인" else if (s.clip != null) "처음부터 다시 녹음" else "녹음 시작", {
        if (s.recording) vm.stopRecording()
        else if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) vm.startRecording()
        else permission.launch(Manifest.permission.RECORD_AUDIO)
    }, secondary = true, enabled = !s.busy)
}

@Composable private fun MicrophoneRecovery(vm: StoryViewModel, resumeForm: () -> Unit) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val onGranted by rememberUpdatedState(resumeForm)
    DisposableEffect(lifecycle, context) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME && context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) onGranted()
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    var error by rememberSaveable { mutableStateOf(false) }
    ScreenFrame("ER-05", "마이크 권한 거부", resumeForm, {
        PrimaryButton("앱 권한 설정 열기", {
            error = runCatching { context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))) }.isFailure
        })
    }) {
        Feature("목소리를 담으려면\n마이크가 필요해요", "녹음할 때만 마이크를 사용해요.", "sound", 112.dp, assetFile = "story_sound_112")
        Notice("설정에서 허용해주세요", "마이크 권한을 켠 뒤 돌아오면 바로 녹음을 시작할 수 있어요.")
        PrimaryButton("지금은 나중에", { vm.openShelf() }, secondary = true)
        AText("녹음 없이도 기본 목소리로 동화를 들을 수 있어요.", 12)
        if (error) Notice("기기의 설정을 열어주세요", "설정 → 앱 → AIRANG → 권한에서 마이크를 허용할 수 있어요.")
    }
}

@Composable private fun FailedSentences(s: StoryState, vm: StoryViewModel) {
    val book = s.book ?: return
    val prepared = s.session?.prepared.orEmpty()
    val ready = prepared.values.count { it.file.isNotBlank() }
    ScreenFrame("ER-04", "동화 일부 생성 실패", vm::back, {
        PrimaryButton("기본 음성으로 계속 듣기", vm::fallbackAndListen, enabled = !s.busy)
    }) {
        Intro("일부 목소리를\n다시 준비해야 해요", if (ready > 0) "준비된 문장은 그대로 보관해요." else "다시 준비하거나 기본 음성으로 들을 수 있어요.")
        AText("$ready / ${book.sentences.size}문장 준비됨", 13, true, AirangColors.Primary)
        LinearProgressIndicator(progress = { ready.toFloat() / book.sentences.size }, modifier = Modifier.fillMaxWidth())
        book.sentences.filter { prepared[it.id]?.error != null }.forEach { line ->
            ContentRow("${line.page + 1}쪽 · ${book.roles.find { it.id == line.role }?.name.orEmpty()}", line.text,
                prepared[line.id]?.error.orEmpty(), "book", illustrationFile = "story_book_40")
        }
        PrimaryButton("실패한 문장 다시 시도", vm::retryFailedSentences, secondary = true, enabled = !s.busy)
        if (vm.firstPageReady()) PrimaryButton("준비된 페이지부터 듣기", { vm.show(StoryScreen.PLAYER) }, secondary = true, enabled = !s.busy)
        Notice("어떤 목소리인지 보여드려요", "기본 음성으로 바뀐 문장은 듣는 화면에서도 표시해요.")
        PrimaryButton("내 문장 녹음하러 가기", vm::openLines, secondary = true, enabled = !s.busy)
        s.error?.let { ErrorNotice(it, vm::retry) }
    }
}
