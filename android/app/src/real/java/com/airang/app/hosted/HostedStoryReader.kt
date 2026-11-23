package com.airang.app.hosted

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleStartEffect
import com.airang.app.domain.PlayDraft
import com.airang.app.ui.*
import java.io.IOException
import kotlinx.coroutines.delay

internal sealed interface Narration {
    data object Family : Narration
    data object Device : Narration
    data class Recording(val owner: String) : Narration
}

/** What the scrolling page and the fixed controls of the reading screen both need for one sentence. */
internal class ReaderUi(
    val flow: HostedStoryFlow, val book: Book, val index: Int, val line: Line, val job: SoundJob?,
    val expired: Boolean, val notice: String?,
    /** The voice the fixed listen button plays; the other voices stay in the page. */
    val main: Narration?, val others: List<Narration>,
    val play: (Narration) -> Unit, val clearNotice: () -> Unit,
    /** The server still lists family audio for this sentence, but its file can no longer be fetched. */
    val deadLink: Boolean = false,
    /** The server has noticed the lost file and is making this sentence again. */
    val repairing: Boolean = false,
) {
    val last get() = index == book.lines.lastIndex
    /** This sentence has no family audio and waiting will not bring one. */
    val failedLine get() = !expired && !deadLink && job != null && job.state != "invalidated" && line.id !in job.links &&
        (job.state == "failed" || line.id in job.failed)

    /** The voice named on the line under the sentence. */
    fun voice(source: Narration?) = when (source) {
        Narration.Family -> "가족 목소리"
        Narration.Device -> "기기 기본 음성"
        is Narration.Recording -> (flow.family.members.find { it.id == source.owner }?.name ?: "가족") + "의 낭독"
        null -> "직접 읽기"
    }

    fun label(source: Narration) = when (source) {
        Narration.Family -> "가족 목소리 듣기"
        Narration.Device -> "기기 기본 음성으로 듣기"
        is Narration.Recording -> (flow.family.members.find { it.id == source.owner }?.name ?: "가족") + "의 낭독 듣기"
    }
}

@Composable internal fun rememberReader(f: HostedStoryFlow, busy: Boolean, player: StoryPlayer): ReaderUi? {
    val book = f.book ?: return null
    val reading = f.reading ?: return null
    val index = book.lines.indexOfFirst { it.position == reading.position }
    val line = book.lines.getOrNull(index) ?: return null
    val job = f.sound
    val atDeadline by produceState(false, job?.id, job?.expiresAtMillis) {
        value = false
        val expires = job?.expiresAtMillis ?: return@produceState
        delay((expires - System.currentTimeMillis()).coerceAtLeast(0))
        value = true
    }
    val expired = job?.expired == true || (atDeadline && job?.links?.isNotEmpty() == true)
    var continuation by remember(reading.id) { mutableStateOf<Pair<String, Narration>?>(null) }
    var notice by remember(line.id) { mutableStateOf<String?>(null) }
    // The job says "completed" but the audio file behind this sentence's link is gone (HTTP 4xx).
    // The link is remembered so the same one is not fetched again; a different link ends the state.
    var deadUrl by remember(line.id) { mutableStateOf<String?>(null) }
    val link = job?.links?.get(line.id)
    val deadLink = deadUrl != null && (link == null || link == deadUrl)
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
                    // The page turns at once. Saving the place follows in the background.
                    f.position(next.position)
                    if (player.active) continuation = next.id to source
                } else notice = "다음 문장의 음성이 아직 없어요. 직접 읽거나 다른 목소리를 선택해주세요."
            }
        }
        when (source) {
            Narration.Family -> {
                val current = f.sound ?: return
                f.request {
                    val fresh = try { f.server.status(current.id) }
                    catch (_: IOException) { networkFailure(); return@request }
                    f.sound = fresh
                    val url = fresh.links[line.id]
                    if (url == null) {
                        if (fresh.state != "invalidated" && deadUrl == null) notice = "이 문장의 음성이 아직 준비되지 않았어요."
                        return@request
                    }
                    // The app fetches the audio itself. A link the audio server no longer honours then shows
                    // up as an HTTP 4xx, not as a media player error that used to be retried without end.
                    val bytes = try { f.server.linkAudio(url) }
                    catch (_: IOException) { networkFailure(); return@request }
                    catch (e: ApiError) {
                        if (e.status !in 400..499) { networkFailure(); return@request }
                        // Reading the job again lets the server notice the lost file and prepare it anew.
                        val again = try { f.server.status(current.id) }
                        catch (_: IOException) { networkFailure(); return@request }
                        f.sound = again
                        // One more try, on the newer link when the server has one. A second refusal is final.
                        val target = again.links[line.id] ?: url
                        val second = try { f.server.linkAudio(target) }
                        catch (_: IOException) { networkFailure(); return@request }
                        catch (_: ApiError) { null }
                        if (second == null) {
                            deadUrl = target
                            // Ask for the audio to be prepared again right away, as the button below would.
                            f.repairAudio(line.id)
                            return@request
                        }
                        second
                    }
                    deadUrl = null
                    if (bytes == null) player.play(url, token, deviceFailure, networkFailure, f.speed, finished)
                    else player.play(bytes, token, deviceFailure, f.speed, finished)
                }
            }
            Narration.Device -> player.speak(line.text, f.speed, deviceFailure, finished)
            is Narration.Recording -> {
                val clip = f.latestClip(source.owner, line.id) ?: return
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
    // While a link is dead, look at the job again about every 30 seconds: the server re-checks the audio
    // service at that pace and prepares the sentence again. Three looks, then the reader decides.
    LaunchedEffect(line.id, deadUrl) {
        val dead = deadUrl ?: return@LaunchedEffect
        repeat(3) {
            delay(30_000)
            val id = f.sound?.id ?: return@LaunchedEffect
            if (f.page != StoryPage.READING) return@LaunchedEffect
            val fresh = try { f.server.status(id) }
            catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (_: Exception) { return@repeat }
            f.sound = fresh
            if (fresh.links[line.id]?.let { it != dead } == true) return@LaunchedEffect
        }
    }
    // The newly prepared audio arrived for the sentence the reader was trying to hear: play it.
    LaunchedEffect(line.id, link, deadUrl, busy, player.active) {
        if (deadUrl != null && link != null && link != deadUrl && !busy && player.active) {
            deadUrl = null
            play(Narration.Family)
        }
    }
    val sources = buildList {
        if (!expired && !deadLink && link != null) add(Narration.Family)
        // One entry per reader. A sentence recorded again is played from its newest take.
        f.clips.filter { it.sentence == line.id }.map { it.owner }.distinct().forEach { add(Narration.Recording(it)) }
        if (player.deviceVoiceReady) add(Narration.Device)
    }
    return ReaderUi(f, book, index, line, job, expired, notice, sources.firstOrNull(), sources.drop(1), ::play, { notice = null },
        deadLink, repairing = deadLink && link == null && job?.needsRefresh == true)
}

/** The sentence and everything that changes with it. It scrolls; the controls below it do not. */
@Composable internal fun ReaderPage(r: ReaderUi, busy: Boolean, player: StoryPlayer, failed: () -> Unit) {
    val f = r.flow
    val line = r.line
    val job = r.job
    var settingsPrompt by remember { mutableStateOf(false) }
    var retried by remember(line.id) { mutableStateOf(false) }
    val role = r.book.roles.find { it.id == line.role }?.name
    // Recording a line and starting over stay one tap away; a take in progress or waiting to be sent keeps them open.
    var more by rememberSaveable { mutableStateOf(false) }
    val capture = f.recordingTarget(line.id)
    val capturing = f.recorder.destination == capture || f.target == capture
    StorySentence(line.text, r.book.row.title, highlight = f.highlight)
    StoryReadingStatus(listOfNotNull(role, r.voice(r.main)).joinToString(" · "),
        "${r.index + 1} / ${r.book.lines.size} 문장", (r.index + 1f) / r.book.lines.size)
    r.notice?.let { Notice("음성 안내", it) }
    if (r.expired) {
        // A job replaced by a newer one did not run out of time; it only needs to be asked for again.
        Notice(if (job?.superseded == true) "가족 음성을 다시 준비해야 해요" else "가족 음성 재생 기간이 끝났어요",
            "이 문장에서 음성을 다시 준비하거나 기본 음성 또는 직접 읽기로 계속할 수 있어요.")
        if (f.voiceSetting.enabled) PrimaryButton("이 문장에서 가족 음성 다시 준비", { player.stop(); r.clearNotice(); f.prepare() },
            enabled = !busy, arrow = false)
        else AText("앱 설정에서 새 AI 음성 생성을 켜면 가족 음성을 다시 준비할 수 있어요.", 12)
    } else if (r.deadLink) {
        if (r.repairing) Notice("가족 음성을 불러오지 못했어요", "다시 준비하고 있어요. 준비되면 이 문장부터 들려드릴게요. 그동안 직접 읽어 줄 수 있어요.")
        else {
            Notice("가족 음성을 불러오지 못했어요", "서버에 이 문장의 음성 파일이 남아 있지 않아요. 잠시 뒤 자동으로 다시 확인해요. 바로 다시 준비하거나 기본 음성 또는 직접 읽기로 계속할 수도 있어요.")
            if (f.voiceSetting.enabled) PrimaryButton("이 문장에서 가족 음성 다시 준비", { player.stop(); r.clearNotice(); f.prepare() },
                enabled = !busy, arrow = false)
            else AText("앱 설정에서 새 AI 음성 생성을 켜면 가족 음성을 다시 준비할 수 있어요.", 12)
        }
    } else if (job?.state == "invalidated") {
        Notice("이 가족 음성을 사용할 수 없어요", "책 상세의 가족 캐스팅에서 목소리를 다시 확인해 주세요.")
    } else if (r.failedLine) {
        // Without this the sentence simply had no listen button and no reason.
        Notice("이 문장은 가족 목소리로 만들지 못했어요",
            "직접 읽어 주거나 음성을 다시 만들어 볼 수 있어요. 이미 준비된 문장은 그대로 들을 수 있어요.")
        // A new attempt ran and this sentence failed again: say so, or the press looks ignored.
        if (retried && !busy && job?.needsRefresh == false)
            AText("다시 만들었지만 이 문장은 아직 준비되지 않았어요. 직접 읽어 주거나 잠시 뒤 다시 시도해 주세요.", 12)
        if (f.voiceSetting.enabled) PrimaryButton("가족 음성 다시 만들기", { player.stop(); r.clearNotice(); retried = true; f.prepare(true) },
            secondary = true, enabled = !busy)
        f.nextPlayable(line.position)?.let { next ->
            PrimaryButton("준비된 다음 문장으로", { player.stop(); f.position(next.position) }, secondary = true, arrow = true)
        }
    } else if (job?.needsRefresh == true && line.id !in job.links) {
        AText("이 문장의 가족 음성을 준비하고 있어요. 기다리는 동안 직접 읽을 수 있어요.", 12)
    }
    // Only when the device voice would have been the way to listen: with family audio or a recording
    // available, a missing device voice is not the reader's problem.
    if (player.deviceVoiceUnavailable && r.main == null)
        AText("이 기기에 한국어 기본 음성이 없어요. 화면의 문장을 직접 읽거나 기기의 음성 합성 설정에서 한국어 음성을 설치해 주세요.", 12)
    if (r.last) {
        Choices(PlayDraft.reactions, f.reaction, { if (!busy) f.editReflection(newReaction = it) }, "아이의 반응")
        AirangField("완독 메모", f.memo, { f.editReflection(newMemo = it) }, "${f.memo.length} / 200자", enabled = !busy)
        PrimaryButton("완독 기록 저장", f::complete, enabled = !busy && f.reaction in PlayDraft.reactions, arrow = false)
    }
    StoryMoreEntry("직접 녹음과 다시 읽기",
        if (r.others.isEmpty()) "이 문장을 녹음하거나 처음부터 새로 읽어요."
        else "다른 목소리로 듣거나, 녹음하거나, 처음부터 새로 읽어요.",
        expanded = more || capturing, enabled = !capturing) { more = !more }
    if (more || capturing) {
        r.others.forEach { source ->
            PrimaryButton(r.label(source), { r.play(source) }, secondary = true, enabled = !busy)
        }
        key(line.id) { CaptureForm(f, capture, busy, player, failed) }
        f.latestClip(f.user, line.id)?.let { clip ->
            ConfirmStory("낭독 삭제", "공유한 이 문장의 녹음을 지울까요?", busy) { f.removeClip(clip) }
        }
        val restartPrompt = if (f.reaction.isNotEmpty() || f.memo.isNotEmpty())
            "입력한 완독 메모와 반응을 지우고 첫 문장부터 새로 읽을까요?" else "이번 진행을 닫고 첫 문장부터 시작할까요?"
        ConfirmStory("처음부터 새로 읽기", restartPrompt, busy, f::restart)
    }
    LinkButton("보호자 읽기 설정", { player.stop(); settingsPrompt = true }, Modifier.fillMaxWidth(), enabled = !busy)
    if (settingsPrompt) ConfirmDialog("보호자 읽기 설정", "보호자가 읽기 속도와 화면 이동 방식을 설정해주세요.", "보호자예요",
        { settingsPrompt = false; f.page = StoryPage.SETTINGS }, { settingsPrompt = false })
}

/**
 * Listen, previous and next stay in one place for every sentence. Whatever notice or option appears
 * in the page above, the thumb finds the same button at the same height.
 */
@Composable internal fun ReaderBar(r: ReaderUi, busy: Boolean, player: StoryPlayer) {
    val f = r.flow
    val main = r.main
    Column(Modifier.fillMaxWidth().background(AirangColors.Surface).padding(horizontal = 24.dp, vertical = 12.dp).testTag("reader_bar"),
        verticalArrangement = Arrangement.spacedBy(8.dp)) {
        when {
            player.playing -> PrimaryButton("재생 멈추기", player::stop, secondary = true, arrow = false, tag = "reader_listen")
            main != null -> PrimaryButton(r.label(main), { r.play(main) }, enabled = !busy,
                secondary = main != Narration.Family, arrow = false, tag = "reader_listen")
            // Nothing to play here. That is a state, not an action, so it is text in the button's place.
            else -> StoryControlStatus("이 문장은 직접 읽어 주세요", "reader_status")
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PrimaryButton("이전 문장", { player.stop(); f.position(r.book.lines[r.index - 1].position) }, Modifier.weight(1f),
                enabled = r.index > 0, secondary = true, arrow = false, tag = "reader_previous")
            // One filled button at a time: listening when there is something to hear, otherwise moving on.
            PrimaryButton(if (r.last) "마지막 문장" else "다음 문장", { player.stop(); f.position(r.book.lines[r.index + 1].position) },
                Modifier.weight(1f), enabled = !r.last, secondary = player.playing || main != null, arrow = false, tag = "reader_next")
        }
    }
}
