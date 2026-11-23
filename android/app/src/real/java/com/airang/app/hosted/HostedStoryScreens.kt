package com.airang.app.hosted

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.LocalActivity
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LifecycleStartEffect
import com.airang.app.ui.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

internal const val devicePlaybackHint = "기기 소리 설정을 확인하고 다시 시도해 주세요."

@Composable internal fun rememberStoryPlayer(): StoryPlayer {
    val context = LocalContext.current
    return remember { StoryPlayer(context.applicationContext) }
}

@Composable internal fun HostedStoryFrame(f: HostedStoryFlow, busy: Boolean, my: MyServices,
    error: String?, message: String?, openRecord: ((String) -> Unit)? = null, shelfTabs: @Composable () -> Unit) {
    val player = rememberStoryPlayer()
    val leave = leaveAction(busy, f::back)
    // The reading page keeps its listen and page-turn controls in the footer, outside the scrolling sentence.
    val reader = if (f.page == StoryPage.READING) rememberReader(f, busy, player) else null
    StoryFrame(f.page.screen, "", canLeave(busy), leave, footer = {
        if (reader != null) ReaderBar(reader, busy, player) else HostedStoryAction(f, busy)
        if (f.page == StoryPage.SHELF) shelfTabs()
    }) {
        RevealViewport(Modifier.weight(1f).fillMaxWidth().background(AirangColors.Background)) {
            key(f, f.page) {
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp)
                    .padding(top = 12.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    error?.let { Notice("확인해주세요", it) }
                    message?.let { Notice("안내", it) }
                    HostedStoryScreens(f, busy, my, openRecord, player, reader)
                }
            }
        }
    }
}

@Composable internal fun HostedStoryScreens(f: HostedStoryFlow, busy: Boolean, my: MyServices, openRecord: ((String) -> Unit)? = null,
    player: StoryPlayer = rememberStoryPlayer(), reader: ReaderUi? = null) {
    var playbackError by remember { mutableStateOf(false) }
    val failed = { playbackError = true }
    LaunchedEffect(player.playing) { if (player.playing) playbackError = false }
    LifecycleStartEffect(f, f.page) {
        player.active = true
        f.foreground(true)
        onStopOrDispose { player.active = false; player.stop(); f.foreground(false) }
    }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(f, lifecycle, f.page, f.previousJob, f.needsStatus, busy) {
        if (!busy && f.needsStatus) lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { f.watchStatus() }
    }
    // A 60-second voice sample or a story played sentence after sentence outlasts the screen timeout.
    // The short tail covers the gap while the next sentence is fetched.
    KeepScreenOn(f.recorder.destination != null || player.playing, lingerMillis = 8_000)
    LockOrientation(f.recorder.destination != null)
    f.statusNotice?.let { Notice("음성 상태", it) }
    BackHandler(onBack = leaveAction(busy, f::back))
    // The reading page has its own stop button in the fixed controls.
    if (player.playing && f.page != StoryPage.READING) PrimaryButton("재생 멈추기", player::stop, secondary = true, arrow = false)
    if (playbackError) Notice("재생을 시작하지 못했어요", devicePlaybackHint)
    when (f.page) {
        StoryPage.SHELF -> {
            StoryShelfIntro()
            if (f.books?.isEmpty() == true) Notice("아직 게시된 동화가 없어요", "새 동화가 올라오면 여기에 표시돼요.")
            f.books.orEmpty().forEachIndexed { index, b ->
                StoryShelfItem(b.title, b.description, index == 0, enabled = !busy) { f.open(b.id) }
            }
            if (f.next != null) PrimaryButton("다음 동화 보기", { f.shelf(true) }, enabled = !busy, arrow = false)
            // A shelf that failed to load or came back empty must not be a dead end: pulling down is not visible.
            if (!busy && f.books.isNullOrEmpty())
                PrimaryButton(if (f.books == null) "다시 시도" else "책장 다시 확인", { f.shelf() }, secondary = true, arrow = false)
            ScreenRefresh(busy) { f.shelf() }
        }
        StoryPage.BOOK -> BookSetup(f, busy, my)
        StoryPage.CAST -> HostedCasting(f, busy)
        StoryPage.CHOICE -> HostedVoiceChoice(f, busy, player, failed)
        StoryPage.PREPARE -> HostedPreparation(f, busy)
        StoryPage.SETTINGS -> StoryReadingSettings(f.speed, f.autoPage, f.highlight, !busy,
            "가족 음성 / 직접 녹음 / 기기 기본 음성", { f.setReadingOptions(rate = it) },
            { f.setReadingOptions(auto = it) }, { f.setReadingOptions(emphasis = it) }, { f.page = StoryPage.RECORD })
        StoryPage.RECORD -> {
            val line = f.book?.lines?.find { it.position == f.reading?.position }
            if (line != null) {
                StoryPageArt(line.text, f.book!!.row.title)
                CaptureForm(f, f.recordingTarget(line.id), busy, player, failed)
            }
        }
        StoryPage.READING -> {
            val ui = reader ?: rememberReader(f, busy, player)
            if (ui != null) {
                ReaderPage(ui, busy, player, failed)
                // Shown inline only when this page is drawn without the story frame and its footer.
                if (reader == null) ReaderBar(ui, busy, player)
            }
        }
        StoryPage.COMPLETE -> {
            StoryCompleteArt(f.book?.row?.title.orEmpty())
            AText("가족 활동 기록에 저장했어요.")
            val activityId = f.reading?.activityId
            if (activityId != null && openRecord != null)
                PrimaryButton("완독 기록 보기", { openRecord(activityId) }, enabled = !busy)
            PrimaryButton("가족 화면으로", f.close, secondary = true, enabled = !busy)
        }
        StoryPage.VOICES -> {
            VoiceIntroArt()
            f.voices?.let { voices ->
                if (voices.isEmpty()) AText("아직 등록된 목소리가 없어요.")
                voices.forEach { v ->
                    WhiteCard {
                        AText(f.family.members.find { it.id == v.owner }?.name ?: "가족", 16, true)
                        AText(stateText(v.state) + if (v.simulated) " · 서버 모의 처리" else "")
                        if (v.state == "failed") AText(StoryWav.voiceFailureHint(v.errorCode), 12)
                        // A recording that is too short or has no speech fails again, so no retry is offered for it.
                        if (v.owner == f.user && v.state == "failed" && !StoryWav.needsNewSample(v.errorCode))
                            PrimaryButton("등록 재시도", { f.voiceAction(v, "retry") }, enabled = !busy, arrow = false)
                        if (v.owner == f.user || f.family.family.owner) ConfirmStory("목소리 등록 삭제", "이 목소리 등록을 철회할까요?", busy) { f.voiceAction(v, "delete") }
                    }
                }
                if (voices.none { it.owner == f.user } || f.target == "voice") CaptureForm(f, "voice", busy, player, failed)
            }
            if (!busy && f.voices == null) PrimaryButton("다시 시도", f::refreshVoices, secondary = true, arrow = false)
            ScreenRefresh(busy, enabled = f.recorder.destination == null, onRefresh = f::refreshVoices)
        }
    }
    if (f.target != null) {
        if (f.knownUpload) ConfirmStory("전송 취소 및 원본 삭제", "서버에 업로드한 녹음 원본을 지울까요?", busy, f::cancelUpload)
        else ConfirmStory("기기 초안 삭제", "업로드 결과를 확인하지 못했어요. 이 기기의 녹음 초안을 지울까요?", busy, f::cancelUpload)
    }
    if (busy) SkeletonRows()
    if (f.page == StoryPage.VOICES || f.page == StoryPage.SHELF)
        PrimaryButton("돌아가기", f::back, enabled = !busy, secondary = true)
}

@Composable private fun BookSetup(f: HostedStoryFlow, busy: Boolean, my: MyServices) {
    val book = f.book ?: return
    StoryBookCover(book.row.title, book.row.description)
    FavoriteButton(my, book.row.id, busy)
    if (book.lines.isEmpty()) Notice("등록된 문장이 없어요", "다른 동화를 선택해주세요.")
    if (f.family.children.isEmpty()) Notice("함께 읽을 아이를 등록해주세요", "가족 화면의 아이 프로필에서 등록할 수 있어요.")
    else {
        AText("함께 읽을 아이", 16, true)
        f.family.children.forEach { c ->
            PrimaryButton(c.name, { f.child = c.id }, secondary = f.child != c.id, enabled = !busy, arrow = false)
        }
        PrimaryButton("동화 읽기", f::start, enabled = !busy && book.lines.isNotEmpty() && f.child != null)
    }
    if (book.roles.isNotEmpty()) Notice("누가 읽어주면 좋을까요?", book.roles.joinToString(" · ") { it.name })
    if (f.previousJob != null)
        PrimaryButton("음성 준비 상태 보기", { f.page = StoryPage.PREPARE }, secondary = true, enabled = !busy)
}

@Composable internal fun ConfirmStory(label: String, prompt: String, busy: Boolean, action: () -> Unit) {
    var opened by remember { mutableStateOf(false) }
    PrimaryButton(label, { opened = true }, secondary = true, enabled = !busy)
    if (opened) ConfirmDialog(prompt, "", label, { opened = false; action() }, { opened = false })
}

@Composable internal fun CaptureForm(f: HostedStoryFlow, destination: String, busy: Boolean, player: StoryPlayer, failed: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val activity = LocalActivity.current
    var showMicSettings by rememberSaveable { mutableStateOf(false) }
    val recorder = f.recorder
    val recording = recorder.destination == destination
    val pending = f.target == destination
    var saved by remember(f, destination, pending, recorder.revision) { mutableStateOf<StoryCapture?>(null) }
    var loadingFile by remember(f, destination, pending, recorder.revision) { mutableStateOf(true) }
    var error by remember(f, destination) { mutableStateOf("") }
    var visible by remember { mutableStateOf(false) }
    val isVoice = destination == "voice"
    // What became of a take (its length, or why it was not kept) is drawn below the buttons, off the screen on
    // most phones. It is brought into view when the take ends, so the screen does not look as if nothing happened.
    val outcome = remember { BringIntoViewRequester() }
    var takeEnded by remember(f, destination) { mutableStateOf(false) }
    LaunchedEffect(f, destination, pending, recorder.revision) {
        try {
            if (!pending) saved = f.captures.read(destination)
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { error = "이 기기에 저장한 녹음을 열지 못했어요. 다시 녹음해 주세요." }
        finally { loadingFile = false }
    }
    fun startCapture() {
        if (!visible || busy) return
        player.stop()
        error = ""
        recorder.start(destination)
    }
    LifecycleStartEffect(destination) {
        visible = true
        if (showMicSettings && ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            showMicSettings = false
            error = ""
        }
        // A rotation or any other configuration change rebuilds this form while the take goes on in the recorder.
        onStopOrDispose { visible = false; if (activity?.isChangingConfigurations != true) recorder.leave(destination) }
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        if (it) {
            showMicSettings = false
            startCapture()
        } else {
            showMicSettings = activity?.shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO) == false
            error = "녹음하려면 마이크 권한이 필요해요."
        }
    }
    val voicePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) scope.launch {
            loadingFile = true
            error = ""
            recorder.clearError()
            try {
                saved = f.captures.save(destination, StoryWav.importVoice(context, uri), fromFile = true)
                player.stop()
            } catch (e: CancellationException) { throw e }
            catch (e: StoryWav.InvalidVoiceFile) { error = e.message.orEmpty() }
            catch (_: Exception) { error = "선택한 파일을 읽지 못했어요. 다른 WAV 파일을 선택해주세요." }
            finally { loadingFile = false }
        }
    }
    WhiteCard {
        LaunchedEffect(recording) { if (recording) takeEnded = true }
        LaunchedEffect(takeEnded, recording, loadingFile) {
            if (takeEnded && !recording && !loadingFile) {
                withFrameNanos { }
                outcome.bringIntoView()
                takeEnded = false
            }
        }
        AText(if (isVoice) "내 목소리 등록" else "이 문장 직접 녹음", 16, true)
        // Shown before recording, not only next to the checkboxes: the parent decides with this in view.
        if (isVoice) VoiceDataNotice()
        if (!pending && f.target == null) {
            val requestStart = {
                if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) startCapture()
                else permission.launch(Manifest.permission.RECORD_AUDIO)
            }
            val canStart = !busy && !loadingFile && recorder.destination == null
            if (isVoice) {
                VoiceSampleReader(recording, StoryWav.captureProgress(recorder.seconds, true),
                    "목소리 등록에는 ${StoryWav.minVoiceSeconds}초 이상이 필요해요. 2분이 되면 자동으로 멈춰요.", canStart,
                    "녹음 시작", "녹음 마치기", requestStart, recorder::stop)
            } else {
                PrimaryButton(if (recording) "녹음 마치기" else "녹음 시작", if (recording) recorder::stop else requestStart,
                    secondary = true, enabled = !busy && !loadingFile && (recording || recorder.destination == null))
                if (recording) AText(StoryWav.captureProgress(recorder.seconds, false))
            }
            if (showMicSettings) PrimaryButton("앱 권한 설정 열기", {
                try {
                    context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)))
                } catch (_: ActivityNotFoundException) {
                    error = "기기 설정 → 앱 → AIRANG → 권한에서 마이크를 허용해 주세요."
                }
            }, enabled = !busy, secondary = true)
            if (isVoice) PrimaryButton("녹음 파일 업로드 (WAV)", {
                voicePicker.launch(arrayOf("audio/wav", "audio/x-wav", "audio/wave", "audio/*", "application/octet-stream"))
            }, secondary = true, enabled = !busy && recorder.destination == null && !loadingFile, loading = loadingFile)
            if (isVoice) AText("파일은 16비트 모노 PCM WAV, 60초~2분, 12MB 이하를 지원해요.", 12)
            else AText("1초에서 2분까지 녹음할 수 있어요.", 12)
        }
        val audio = saved
        val recordingError = recorder.errorFor(destination)
        val savedVoiceLongEnough by produceState<Boolean?>(null, f, destination, pending) {
            value = if (isVoice && pending) f.pendingVoiceIsLongEnough() else null
        }
        val voiceLongEnough = when {
            !isVoice -> true
            pending -> savedVoiceLongEnough == true
            else -> StoryWav.isVoiceLongEnough(audio?.bytes?.size?.toLong() ?: 0L)
        }
        val current = audio.takeIf { !pending && !recording }
        val pendingTooShort = pending && savedVoiceLongEnough == false
        if (current != null || recordingError != null || error.isNotEmpty() || pendingTooShort) {
            Column(Modifier.fillMaxWidth().bringIntoViewRequester(outcome), verticalArrangement = Arrangement.spacedBy(AirangSpacing.Sm)) {
                if (current != null) {
                    val source = if (current.fromFile) "선택한 WAV 파일" else "마이크로 녹음한 음성"
                    AText("현재 선택 · $source · ${StoryWav.durationSeconds(current.bytes)}초", 12)
                    if (error.isNotEmpty() || recordingError != null) AText("이전에 선택한 음성이 유지됐어요.", 12)
                    PrimaryButton(if (current.fromFile) "선택한 파일 미리 듣기" else "내 녹음 미리 듣기",
                        { player.play(current.bytes, player.token(), failed) }, secondary = true, enabled = !busy && !loadingFile)
                    ConfirmStory("기기에 저장한 녹음 삭제", "등록 전 녹음 초안을 지울까요?", busy || loadingFile) {
                        player.stop()
                        f.captures.discard(destination)
                        saved = null
                    }
                }
                recordingError?.let { AText(it) }
                if (error.isNotEmpty()) AText(error)
                if (pendingTooShort) AText("전송 대기 중인 녹음을 취소하고 다시 녹음해 주세요. ${StoryWav.voiceLengthHint}", 12)
                else if (isVoice && audio != null && !voiceLongEnough) AText(StoryWav.voiceLengthHint, 12)
            }
        }
        if ((audio != null || pending) && !recording && !loadingFile && (f.target == null || pending)) {
            key(f.user, f.family.family.id, destination, if (pending) "pending" else audio?.id) {
                var consent by rememberSaveable { mutableStateOf(false) }
                var sharing by rememberSaveable { mutableStateOf(false) }
                if (isVoice) Consent("제 목소리 등록에 동의합니다.", consent, !busy, "voice_self", { consent = !consent })
                Consent(if (isVoice) "가족 동화에 제 목소리를 사용하는 데 동의합니다." else "이 녹음을 가족과 공유합니다.",
                    sharing, !busy, "voice_family", { sharing = !sharing })
                PrimaryButton(if (isVoice) "목소리 등록" else "문장 녹음 공유", {
                    f.publish(destination, audio?.bytes) { saved = null }
                }, enabled = !busy && sharing && (!isVoice || consent) && voiceLongEnough, arrow = false)
            }
        }
    }
}

/** Where a registered voice goes and how long it stays. Keep in step with ai/docs and the backend privacy page. */
internal val voiceDataLines = listOf(
    "녹음은 AIRANG 서버에 보관되고, 목소리를 만들기 위해 음성 합성 서비스 ElevenLabs(미국)로 보내져요.",
    "만들어진 목소리는 등록을 삭제하거나 탈퇴할 때까지 ElevenLabs에 남아 있어요.",
    "가족 목소리로 동화를 만들 때는 동화 문장의 글도 같은 곳으로 보내요.",
    "‘목소리 등록 삭제’를 누르면 만들어진 목소리와 녹음 원본을 함께 지워요.",
)

@Composable private fun VoiceDataNotice() {
    Notice("내 목소리는 이렇게 쓰여요", voiceDataLines.joinToString("\n") { "· $it" })
}

internal fun stateText(state: String) = when (state) {
    "registering", "queued", "pending" -> "대기 중"
    "running" -> "생성 중"
    "ready" -> "등록 완료"
    "completed" -> "처리 완료"
    "failed" -> "실패"
    "partial" -> "일부 문장 실패"
    "invalidated" -> "새로 생성 필요"
    // Both mean the same to the reader: the voice can no longer be used and the
    // provider-side removal is still to finish. "삭제 실패" next to the notice
    // "삭제를 요청했어요. 정리가 끝나면 목록에서 사라져요" read as a contradiction.
    "deletion_pending", "deletion_failed" -> "삭제 정리 중"
    else -> state
}
