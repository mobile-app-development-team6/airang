package com.airang.app.hosted

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LifecycleStartEffect
import com.airang.app.domain.PlayDraft
import com.airang.app.ui.*
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

@Composable internal fun HostedStoryScreens(f: HostedStoryFlow, busy: Boolean, my: MyServices) {
    val context = LocalContext.current
    val player = remember { StoryPlayer(context.applicationContext) }
    var playbackError by remember { mutableStateOf(false) }
    val failed = { playbackError = true }
    LifecycleStartEffect(f, f.page) {
        player.active = true
        f.foreground(true)
        onStopOrDispose { player.active = false; player.stop(); f.foreground(false) }
    }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(f, lifecycle, f.page, f.previousJob, f.needsStatus, busy) {
        if (!busy && f.needsStatus) lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { f.watchStatus() }
    }
    f.statusNotice?.let { Notice("음성 상태", it) }
    BackHandler { if (!busy) f.back() }
    if (player.playing) PrimaryButton("재생 멈추기", player::stop, secondary = true)
    if (playbackError) Notice("재생을 시작하지 못했어요", "기기 소리 설정을 확인하고 다시 시도해주세요.")
    when (f.page) {
        StoryPage.SHELF -> {
            StoryShelfIntro()
            if (f.books?.isEmpty() == true) Notice("아직 게시된 동화가 없어요", "새 동화가 올라오면 여기에 표시돼요.")
            f.books.orEmpty().forEachIndexed { index, b ->
                StoryShelfItem(b.title, b.description, index == 0, enabled = !busy) { f.open(b.id) }
            }
            if (f.next != null) PrimaryButton("다음 동화 보기", { f.shelf(true) }, enabled = !busy)
            PrimaryButton("책장 새로고침", { f.shelf() }, enabled = !busy, secondary = true)
        }
        StoryPage.BOOK -> BookSetup(f, busy, my)
        StoryPage.READING -> Reader(f, busy, player, failed)
        StoryPage.COMPLETE -> {
            StoryCompleteArt(f.book?.row?.title.orEmpty())
            AText("가족 활동 기록에 저장했어요.")
            PrimaryButton("가족 화면으로", f.close)
        }
        StoryPage.VOICES -> {
            VoiceIntroArt()
            f.voices?.let { voices ->
                if (voices.isEmpty()) AText("아직 등록된 목소리가 없어요.")
                voices.forEach { v ->
                    WhiteCard {
                        AText(f.family.members.find { it.id == v.owner }?.name ?: "가족", 16, true)
                        AText(stateText(v.state) + if (v.simulated) " · 서버 모의 처리" else "")
                        if (v.state == "failed") AText(when (v.errorCode) {
                            "SAMPLE_TOO_SHORT" -> "기존 등록을 삭제한 뒤 다시 녹음해 주세요. ${StoryWav.voiceLengthHint}"
                            "QUOTA_EXCEEDED" -> "지금은 목소리를 만들 수 없어요. AI 사용 한도를 확인해 주세요."
                            else -> "등록에 실패했어요. 상태를 확인하거나 다시 시도해 주세요."
                        }, 12)
                        PrimaryButton("상태 확인", { f.voiceAction(v, "status") }, secondary = true, enabled = !busy)
                        if (v.owner == f.user && v.state == "failed" && v.errorCode != "SAMPLE_TOO_SHORT") PrimaryButton("등록 재시도", { f.voiceAction(v, "retry") }, enabled = !busy)
                        if (v.owner == f.user || f.family.family.owner) ConfirmStory("목소리 등록 삭제", "이 목소리 등록을 철회할까요?", busy) { f.voiceAction(v, "delete") }
                    }
                }
                if (voices.none { it.owner == f.user } || f.target == "voice") CaptureForm(f, "voice", busy, player, failed)
            }
            PrimaryButton("목소리 목록 새로고침", f::refreshVoices, enabled = !busy, secondary = true)
        }
    }
    if (f.target != null) {
        if (f.knownUpload) ConfirmStory("전송 취소 및 원본 삭제", "서버에 업로드한 녹음 원본을 지울까요?", busy, f::cancelUpload)
        else ConfirmStory("기기 초안 삭제", "업로드 결과를 확인하지 못했어요. 이 기기의 녹음 초안을 지울까요?", busy, f::cancelUpload)
    }
    if (busy) SkeletonRows()
    PrimaryButton("돌아가기", f::back, enabled = !busy, secondary = true)
}

@Composable private fun BookSetup(f: HostedStoryFlow, busy: Boolean, my: MyServices) {
    val book = f.book ?: return
    StoryBookCover(book.row.title, book.row.description)
    FavoriteButton(my, book.row.id, "story", busy)
    if (book.lines.isEmpty()) Notice("등록된 문장이 없어요", "다른 동화를 선택해주세요.")
    if (f.family.children.isEmpty()) Notice("함께 읽을 아이를 등록해주세요", "가족 화면의 아이 프로필에서 등록할 수 있어요.")
    else {
        AText("함께 읽을 아이", 16, true)
        f.family.children.forEach { c ->
            PrimaryButton(c.name, { f.child = c.id }, secondary = f.child != c.id, enabled = !busy)
        }
        PrimaryButton("동화 읽기", f::start, enabled = !busy && book.lines.isNotEmpty() && f.child != null)
    }
    Intro("누가 읽어줄까요?", "한 사람이 여러 역할을 맡아도 괜찮아요.", book.row.title)
    WhiteCard {
        AText("가족 배역", 16, true)
        book.roles.forEach { role ->
            AText(role.name)
            f.family.members.forEach { member ->
                PrimaryButton(member.name, { f.choices = f.choices + (role.id to member.id) },
                    enabled = !busy, secondary = f.choices[role.id] != member.id)
            }
        }
        PrimaryButton("배역 저장", f::saveCast, enabled = !busy && book.roles.isNotEmpty() && book.roles.all { it.id in f.choices } && f.choices != f.casting.members)
        PrimaryButton("배역 다시 불러오기", f::reloadCast, secondary = true, enabled = !busy)
    }
    if (!f.voiceSetting.enabled) Notice("새 AI 음성 생성이 꺼져 있어요", "앱 설정에서 다시 켤 수 있어요. 기존 음성과 직접 녹음은 계속 사용할 수 있어요.")
    PrimaryButton("가족 목소리 동화 준비", { f.prepare() }, enabled = !busy && f.voiceSetting.enabled && book.roles.isNotEmpty() &&
        book.roles.all { it.id in f.casting.members } && f.choices == f.casting.members && !f.needsStatus)
    if (f.previousJob != null && f.sound == null) AText("이전 음성 작업을 확인하고 있어요.")
    f.sound?.let { job ->
        if (job.needsRefresh) StoryPreparationArt(job.readySentences, book.lines.size)
        AText("음성 작업 · " + stateText(job.state))
        if (job.simulated) Notice("서버 모의 처리", "음성 파일은 생성되지 않아요. 직접 읽기와 문장 녹음을 이용할 수 있어요.")
        PrimaryButton("생성 상태 확인", f::refreshJob, secondary = true, enabled = !busy)
        if (job.state in setOf("failed", "partial", "running", "queued"))
            PrimaryButton("생성 재시도", { f.prepare(true) }, enabled = !busy && f.voiceSetting.enabled, secondary = true)
    }
}

@Composable private fun Reader(f: HostedStoryFlow, busy: Boolean, player: StoryPlayer, failed: () -> Unit) {
    val book = f.book ?: return
    val r = f.reading ?: return
    val index = book.lines.indexOfFirst { it.position == r.position }
    val line = book.lines.getOrNull(index)
    if (line != null) key(line.id) {
        DisposableEffect(line.id) { onDispose { player.stop() } }
        Intro(book.row.title, "${index + 1} / ${book.lines.size} 문장")
        AText(book.roles.find { it.id == line.role }?.name.orEmpty(), 14, true)
        StoryPageArt(line.text, book.row.title)
        val job = f.sound
        if (job != null && line.id in job.links) PrimaryButton("가족 목소리 듣기", {
            val token = player.token()
            f.request {
                val fresh = f.server.status(job.id)
                f.sound = fresh
                fresh.links[line.id]?.let { player.play(it, token, failed) } ?: failed()
            }
        }, enabled = !busy)
        f.clips.filter { it.sentence == line.id }.forEach { clip ->
            val who = f.family.members.find { it.id == clip.owner }?.name ?: "가족"
            PrimaryButton("${who}의 낭독 듣기", {
                val token = player.token()
                f.request { player.play(f.server.audio(clip.media), token, failed) }
            }, secondary = true, enabled = !busy)
            if (clip.owner == f.user) ConfirmStory("낭독 삭제", "공유한 이 문장의 녹음을 지울까요?", busy) { f.removeClip(clip) }
        }
        CaptureForm(f, f.recordingTarget(line.id), busy, player, failed)
        if (index > 0) PrimaryButton("이전 문장", { f.position(book.lines[index - 1].position) }, secondary = true, enabled = !busy)
        if (index < book.lines.lastIndex) PrimaryButton("다음 문장", { f.position(book.lines[index + 1].position) }, enabled = !busy)
        else {
            Choices(PlayDraft.reactions, f.reaction, { if (!busy) f.reaction = it }, "아이의 반응")
            AirangField("완독 메모", f.memo, { f.memo = it.take(200) }, "${f.memo.length} / 200자", enabled = !busy)
            PrimaryButton("완독 기록 저장", f::complete, enabled = !busy && f.reaction in PlayDraft.reactions)
        }
    }
    ConfirmStory("처음부터 새로 읽기", "이번 진행을 닫고 첫 문장부터 시작할까요?", busy, f::restart)
}

@Composable private fun ConfirmStory(label: String, prompt: String, busy: Boolean, action: () -> Unit) {
    var opened by remember { mutableStateOf(false) }
    PrimaryButton(label, { opened = true }, secondary = true, enabled = !busy)
    if (opened) ConfirmDialog(prompt, "", label, { opened = false; action() }, { opened = false })
}

@Composable private fun CaptureForm(f: HostedStoryFlow, destination: String, busy: Boolean, player: StoryPlayer, failed: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val stopping = remember { AtomicBoolean(false) }
    var capture by remember { mutableStateOf<Job?>(null) }
    var wav by remember { mutableStateOf<ByteArray?>(null) }
    var fromFile by remember { mutableStateOf(false) }
    var loadingFile by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    var consent by remember { mutableStateOf(false) }
    var sharing by remember { mutableStateOf(false) }
    var visible by remember { mutableStateOf(false) }
    val isVoice = destination == "voice"
    val pending = f.target == destination
    fun startCapture() {
        if (!visible || busy || capture != null) return
        player.stop()
        stopping.set(false)
        error = ""
        fromFile = false
        capture = scope.launch {
            try { wav = StoryWav.capture(stopping::get) }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) {
                error = if (isVoice) "마이크를 확인해 주세요. ${StoryWav.voiceLengthHint}"
                    else "마이크를 확인하고 1초 이상 다시 녹음해주세요."
            }
            finally { capture = null }
        }
    }
    LifecycleStartEffect(destination) {
        visible = true
        onStopOrDispose { visible = false; capture?.cancel() }
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        if (it) startCapture() else error = "녹음하려면 설정에서 마이크 권한을 허용해주세요."
    }
    val voicePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) scope.launch {
            loadingFile = true
            error = ""
            wav = null
            fromFile = false
            try {
                wav = StoryWav.importVoice(context, uri)
                fromFile = true
                player.stop()
            } catch (e: CancellationException) { throw e }
            catch (e: StoryWav.InvalidVoiceFile) { error = e.message.orEmpty() }
            catch (_: Exception) { error = "선택한 파일을 읽지 못했어요. 다른 WAV 파일을 선택해주세요." }
            finally { loadingFile = false }
        }
    }
    WhiteCard {
        AText(if (isVoice) "내 목소리 등록" else "이 문장 직접 녹음", 16, true)
        if (!pending && f.target == null) {
            PrimaryButton(if (capture != null) "녹음 마치기" else "녹음 시작", {
                if (capture != null) stopping.set(true)
                else if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) startCapture()
                else permission.launch(Manifest.permission.RECORD_AUDIO)
            }, secondary = true, enabled = !busy && !loadingFile)
            if (isVoice) PrimaryButton("녹음 파일 업로드 (WAV)", {
                voicePicker.launch(arrayOf("audio/wav", "audio/x-wav", "audio/wave", "audio/*", "application/octet-stream"))
            }, secondary = true, enabled = !busy && capture == null && !loadingFile, loading = loadingFile)
            AText(if (isVoice) "목소리 등록은 ${StoryWav.minVoiceSeconds}초에서 2분까지 녹음해 주세요." else "1초에서 2분까지 녹음할 수 있어요.", 12)
            if (isVoice) AText("파일은 16비트 모노 PCM WAV, 60초~2분, 12MB 이하를 지원해요.", 12)
        }
        if (fromFile && wav != null && !pending) AText("선택한 WAV 파일을 등록할 수 있어요.", 12)
        if (wav != null && !pending && capture == null)
            PrimaryButton(if (fromFile) "선택한 파일 미리 듣기" else "내 녹음 미리 듣기",
                { player.play(wav!!, player.token(), failed) }, secondary = true, enabled = !busy)
        if (error.isNotEmpty()) AText(error)
        val savedVoiceLongEnough by produceState<Boolean?>(null, f, destination, pending) {
            value = if (isVoice && pending) f.pendingVoiceIsLongEnough() else null
        }
        val voiceLongEnough = when {
            !isVoice -> true
            pending -> savedVoiceLongEnough == true
            fromFile -> wav != null
            else -> StoryWav.isVoiceLongEnough(wav?.size?.toLong() ?: 0L)
        }
        if (pending && savedVoiceLongEnough == false) {
            AText("전송 대기 중인 녹음을 취소하고 다시 녹음해 주세요. ${StoryWav.voiceLengthHint}", 12)
        } else if (isVoice && wav != null && !voiceLongEnough) {
            AText(StoryWav.voiceLengthHint, 12)
        }
        if ((wav != null || pending) && capture == null && !loadingFile && (f.target == null || pending)) {
            if (isVoice) Consent("제 목소리 등록에 동의합니다.", consent, !busy, "voice_self", { consent = !consent })
            Consent(if (isVoice) "가족 동화에 제 목소리를 사용하는 데 동의합니다." else "이 녹음을 가족과 공유합니다.", sharing, !busy, "voice_family", { sharing = !sharing })
            PrimaryButton(if (isVoice) "목소리 등록" else "문장 녹음 공유", {
                f.publish(destination, wav) { wav = null; fromFile = false; consent = false; sharing = false }
            }, enabled = !busy && sharing && (!isVoice || consent) && voiceLongEnough)
        }
    }
}

private fun stateText(state: String) = when (state) {
    "registering", "queued", "pending" -> "대기 중"
    "running" -> "생성 중"
    "ready" -> "등록 완료"
    "completed" -> "처리 완료"
    "failed" -> "실패"
    "partial" -> "일부 문장 실패"
    "invalidated" -> "새로 생성 필요"
    "deletion_pending" -> "삭제 대기"
    "deletion_failed" -> "삭제 실패"
    else -> state
}
