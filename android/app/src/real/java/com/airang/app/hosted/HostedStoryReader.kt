package com.airang.app.hosted

import androidx.compose.runtime.*
import androidx.lifecycle.compose.LifecycleStartEffect
import com.airang.app.domain.PlayDraft
import com.airang.app.ui.*
import java.io.IOException
import kotlinx.coroutines.delay

private sealed interface Narration {
    data object Family : Narration
    data object Device : Narration
    data class Recording(val owner: String) : Narration
}

@Composable internal fun Reader(f: HostedStoryFlow, busy: Boolean, player: StoryPlayer, failed: () -> Unit) {
    val book = f.book ?: return
    val reading = f.reading ?: return
    val index = book.lines.indexOfFirst { it.position == reading.position }
    val line = book.lines.getOrNull(index) ?: return
    val job = f.sound
    val atDeadline by produceState(false, job?.id, job?.expiresAtMillis) {
        value = false
        val expires = job?.expiresAtMillis ?: return@produceState
        delay((expires - System.currentTimeMillis()).coerceAtLeast(0))
        value = true
    }
    val expired = job?.expired == true || (atDeadline && job?.links?.isNotEmpty() == true)
    var settingsPrompt by remember { mutableStateOf(false) }
    var continuation by remember(reading.id) { mutableStateOf<Pair<String, Narration>?>(null) }
    var notice by remember(line.id) { mutableStateOf<String?>(null) }
    DisposableEffect(player) {
        player.loadDeviceVoice()
        onDispose { player.releaseDeviceVoice() }
    }
    LifecycleStartEffect(player) {
        onStopOrDispose { continuation = null }
    }
    DisposableEffect(line.id) { onDispose { player.stop() } }

    fun play(source: Narration) {
        val token = player.token()
        notice = null
        val deviceFailure = { notice = devicePlaybackHint }
        val networkFailure = {
            notice = "음성을 불러오지 못했어요. 네트워크 연결을 확인한 뒤 다시 눌러 주세요."
        }
        val finished = {
            val next = book.lines.getOrNull(index + 1)
            if (f.page == StoryPage.READING && f.reading?.position == line.position && f.autoPage && next != null) {
                val available = when (source) {
                    Narration.Family -> next.id in f.sound?.links.orEmpty()
                    Narration.Device -> player.deviceVoiceReady
                    is Narration.Recording -> f.clips.any { it.sentence == next.id && it.owner == source.owner }
                }
                if (available) {
                    val generation = player.token()
                    f.position(next.position) {
                        if (player.active && f.page == StoryPage.READING && player.isCurrent(generation))
                            continuation = next.id to source
                    }
                } else notice = "다음 문장의 음성이 아직 없어요. 직접 읽거나 다른 목소리를 선택해주세요."
            }
        }
        when (source) {
            Narration.Family -> {
                val job = f.sound ?: return
                f.request {
                    val fresh = try { f.server.status(job.id) }
                    catch (_: IOException) { networkFailure(); return@request }
                    f.sound = fresh
                    val link = fresh.links[line.id]
                    if (link != null) player.play(link, token, deviceFailure, networkFailure, f.speed, finished)
                    else if (fresh.state != "invalidated") notice = "이 문장의 음성이 아직 준비되지 않았어요."
                }
            }
            Narration.Device -> player.speak(line.text, f.speed, deviceFailure, finished)
            is Narration.Recording -> {
                val clip = f.clips.find { it.owner == source.owner && it.sentence == line.id } ?: return
                f.request {
                    val bytes = try { f.server.audio(clip.media) }
                    catch (_: IOException) { networkFailure(); return@request }
                    player.play(bytes, token, deviceFailure, f.speed, finished)
                }
            }
        }
    }
    LaunchedEffect(reading.id, line.id, f.listenOnEntry, busy, player.active) {
        if (!busy && f.listenOnEntry == line.id && player.active) {
            f.clearEntryPlayback()
            play(Narration.Family)
        }
    }
    LaunchedEffect(line.id, continuation, busy) {
        val next = continuation
        if (!busy && next?.first == line.id) {
            continuation = null
            if (player.active) play(next.second)
        }
    }
    val role = book.roles.find { it.id == line.role }?.name
    AText("${index + 1} / ${book.lines.size} 문장" + (role?.let { " · $it" } ?: ""), 12, true, AirangColors.Primary)
    StoryPageArt(line.text, book.row.title, highlight = f.highlight)
    notice?.let { Notice("음성 안내", it) }
    if (expired) {
        Notice("가족 음성 재생 기간이 끝났어요", "이 문장에서 음성을 다시 준비하거나 기본 음성 또는 직접 읽기로 계속할 수 있어요.")
        if (f.voiceSetting.enabled) PrimaryButton("이 문장에서 가족 음성 다시 준비", { player.stop(); notice = null; f.prepare() }, enabled = !busy)
        else AText("앱 설정에서 새 AI 음성 생성을 켜면 가족 음성을 다시 준비할 수 있어요.", 12)
    } else if (job?.state == "invalidated") {
        Notice("이 가족 음성을 사용할 수 없어요", "책 상세의 가족 캐스팅에서 목소리를 다시 확인해 주세요.")
    } else if (job?.needsRefresh == true && line.id !in job.links) {
        AText("이 문장의 가족 음성을 준비하고 있어요. 기다리는 동안 직접 읽을 수 있어요.", 12)
    }
    if (!expired && line.id in job?.links.orEmpty())
        PrimaryButton("가족 목소리 듣기", { play(Narration.Family) }, enabled = !busy)
    f.clips.filter { it.sentence == line.id }.forEach { clip ->
        val who = f.family.members.find { it.id == clip.owner }?.name ?: "가족"
        PrimaryButton("${who}의 낭독 듣기", { play(Narration.Recording(clip.owner)) }, secondary = true, enabled = !busy)
        if (clip.owner == f.user) ConfirmStory("낭독 삭제", "공유한 이 문장의 녹음을 지울까요?", busy) { f.removeClip(clip) }
    }
    if (player.deviceVoiceReady)
        PrimaryButton("기기 기본 음성으로 듣기", { play(Narration.Device) }, secondary = true, enabled = !busy)
    if (player.deviceVoiceUnavailable)
        AText("이 기기에 한국어 기본 음성이 없어요. 화면의 문장을 직접 읽거나 기기의 음성 합성 설정에서 한국어 음성을 설치해 주세요.", 12)
    if (index > 0) PrimaryButton("이전 문장", { player.stop(); f.position(book.lines[index - 1].position) }, secondary = true, enabled = !busy)
    if (index < book.lines.lastIndex)
        PrimaryButton("다음 문장", { player.stop(); f.position(book.lines[index + 1].position) }, enabled = !busy)
    else {
        Choices(PlayDraft.reactions, f.reaction, { if (!busy) f.editReflection(newReaction = it) }, "아이의 반응")
        AirangField("완독 메모", f.memo, { f.editReflection(newMemo = it) }, "${f.memo.length} / 200자", enabled = !busy)
        PrimaryButton("완독 기록 저장", f::complete, enabled = !busy && f.reaction in PlayDraft.reactions)
    }
    PrimaryButton("보호자 읽기 설정", { player.stop(); settingsPrompt = true }, secondary = true, enabled = !busy)
    if (settingsPrompt) ConfirmDialog("보호자 읽기 설정", "보호자가 읽기 속도와 화면 이동 방식을 설정해주세요.", "보호자예요",
        { settingsPrompt = false; f.page = StoryPage.SETTINGS }, { settingsPrompt = false })
    key(line.id) { CaptureForm(f, f.recordingTarget(line.id), busy, player, failed) }
    val restartPrompt = if (f.reaction.isNotEmpty() || f.memo.isNotEmpty())
        "입력한 완독 메모와 반응을 지우고 첫 문장부터 새로 읽을까요?" else "이번 진행을 닫고 첫 문장부터 시작할까요?"
    ConfirmStory("처음부터 새로 읽기", restartPrompt, busy, f::restart)
}
