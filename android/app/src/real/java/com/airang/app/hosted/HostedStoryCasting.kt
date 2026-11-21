package com.airang.app.hosted

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import com.airang.app.ui.*

@Composable internal fun HostedStoryAction(f: HostedStoryFlow, busy: Boolean) {
    val hasReader = f.child != null && f.book?.lines?.isNotEmpty() == true
    when (f.page) {
        StoryPage.BOOK -> StoryFooterButton("가족 캐스팅 시작", f::openCast,
            !busy && f.book?.roles?.isNotEmpty() == true, busy)
        StoryPage.CAST -> {
            // Choosing the last voice returns here with the button already enabled under the same finger.
            // A second tap meant for "이 목소리 선택" must not start generating audio.
            val settled = rememberSettled(f.page)
            StoryFooterButton(if (f.canGenerate) "이 목소리로 동화 준비" else "배역 저장하고 계속",
                { if (settled()) f.prepareCast() }, !busy && f.allCast, busy)
        }
        StoryPage.CHOICE -> StoryFooterButton("이 목소리 선택", f::confirmChoice, !busy && f.candidate != null, busy)
        StoryPage.PREPARE -> StoryFooterButton("준비된 문장부터 듣기", f::startPrepared, !busy && hasReader && f.firstPlayable != null, busy)
        StoryPage.SETTINGS -> StoryFooterButton("동화로 돌아가기", f::back, !busy, false)
        else -> Unit
    }
}

@Composable internal fun HostedCasting(f: HostedStoryFlow, busy: Boolean) {
    val book = f.book ?: return
    StoryCastIntro(book.row.title)
    book.roles.forEachIndexed { index, role ->
        val member = f.family.members.find { it.id == f.choices[role.id] }
        StoryRoleRow(index, role.name, member?.name ?: "아직 선택하지 않았어요", !busy) { f.chooseRole(role) }
    }
    PrimaryButton("지난 배정 불러오기", f::reloadCast, secondary = true, enabled = !busy)
    // The prompt to choose goes away once every role has a reader.
    if (!f.allCast) Notice("역할마다 목소리를 골라주세요", "목소리 등록이 끝난 가족은 AI 음성으로, 다른 가족은 직접 읽기로 참여할 수 있어요.")
    else Notice("배역을 모두 정했어요", if (f.canGenerate) "아래 버튼을 누르면 가족 목소리로 동화를 준비해요."
        else "목소리 등록이 끝나지 않은 가족의 배역은 직접 읽기로 참여해요.")
}

@Composable internal fun HostedVoiceChoice(f: HostedStoryFlow, busy: Boolean, player: StoryPlayer, failed: () -> Unit) {
    DisposableEffect(player) {
        player.loadDeviceVoice()
        onDispose { player.releaseDeviceVoice() }
    }
    StoryChoiceIntro(f.role?.name)
    f.family.members.forEach { member ->
        val voice = f.readyVoice(member.id)
        val clip = f.latestClip(member.id)
        val label = if (voice == null) "${member.name} · 직접 읽기" else member.name
        val detail = when {
            voice == null -> "직접 녹음해서 이 역할을 읽어요"
            voice.simulated -> "등록 완료 · 서버 모의 음성"
            else -> "등록 완료 · 가족 목소리"
        }
        StoryChoiceRow(label, detail, member.id == f.candidate, !busy,
            if (voice == null) "story_record_40" else "story_user_40") { f.candidate = member.id }
        if (clip != null) PrimaryButton("${member.name}의 공유 낭독 미리듣기", {
            val token = player.token()
            f.request { player.play(f.server.audio(clip.media), token, failed) }
        }, secondary = true, enabled = !busy)
    }
    val example = f.book?.lines?.firstOrNull { it.role == f.role?.id }
    if (player.deviceVoiceReady && example != null) {
        ContentRow("기기 기본 음성", "가족 배정 없이 이 기기의 한국어 음성으로 동화를 읽어요.", "동화 듣기로",
            "sound", { f.start() }.takeIf { !busy && f.child != null }, "story_sound_40")
        PrimaryButton("기기 기본 음성 미리듣기", { player.speak(example.text, f.speed, failed) {} },
            enabled = !busy, secondary = true)
    }
    if (example != null && player.deviceVoiceUnavailable) {
        Notice("한국어 기본 음성이 없어요", "기기의 음성 합성 설정에서 한국어 음성을 설치하거나 가족이 직접 읽을 수 있어요.")
        PrimaryButton("동화 직접 읽기", f::start, enabled = !busy && f.child != null, secondary = true)
    }
    PrimaryButton("내 목소리 등록·관리", f::showVoices, secondary = true, enabled = !busy)
}

@Composable internal fun HostedPreparation(f: HostedStoryFlow, busy: Boolean) {
    val book = f.book ?: return
    val job = f.sound
    val assignments = book.roles.joinToString(" · ") { role ->
        val member = f.family.members.find { it.id == f.casting.members[role.id] }
        "${role.name} · ${member?.name ?: "미배정"}"
    }
    val firstLine = book.lines.firstOrNull()?.id
    StoryPreparation(job?.links.orEmpty().size, book.lines.size, assignments, "우리 가족 배역",
        fromFirst = job == null || !(job.state == "failed" || firstLine in job.failed))
    when {
        job != null -> {
            AText("음성 작업 · " + stateText(job.state))
            // The server says why it failed (for example the AI quota). Without it the parent only saw "실패".
            if (job.state in setOf("failed", "partial")) f.jobFailureHint(job.errorCode)?.let { AText(it, 12) }
            if (job.simulated) Notice("서버 모의 처리", "음성 파일은 생성되지 않아요. 직접 읽기와 문장 녹음을 이용할 수 있어요.")
            // A job whose every sentence failed is replaced by a new one; a partly failed job retries what is missing.
            if (job.state == "failed") {
                Notice("가족 음성을 만들지 못했어요", "다시 만들기를 누르면 새로 준비해요. 직접 읽기와 문장 녹음은 지금도 쓸 수 있어요.")
                PrimaryButton("가족 음성 다시 만들기", { f.prepare(true) }, enabled = !busy && f.voiceSetting.enabled, arrow = false)
            } else if (job.state in setOf("partial", "queued", "running"))
                PrimaryButton("생성 재시도", { f.prepare(true) }, enabled = !busy && f.voiceSetting.enabled, secondary = true)
            // Audio whose time ran out, was lost, or was replaced by a newer job only has to be asked for again.
            if (job.expired) PrimaryButton("가족 음성 다시 준비", { f.prepare() }, enabled = !busy && f.voiceSetting.enabled, arrow = false)
            else if (job.state == "invalidated") PrimaryButton("가족 캐스팅 다시 확인", f::openCast, secondary = true, enabled = !busy)
            PrimaryButton("생성 상태 확인", f::refreshJob, secondary = true, enabled = !busy)
        }
        f.previousJob != null -> AText("이전 음성 작업을 확인하고 있어요.")
        f.canGenerate -> PrimaryButton("가족 목소리 동화 준비", { f.prepare() }, enabled = !busy, arrow = false)
        else -> Notice("직접 읽을 수 있어요", if (f.voiceSetting.enabled)
            "AI 음성은 모든 배역에 등록이 끝난 목소리를 선택하면 준비할 수 있어요."
            else "앱 설정에서 새 AI 음성 생성을 켤 수 있어요.")
    }
    PrimaryButton("동화 직접 읽기", f::start, enabled = !busy && f.child != null && book.lines.isNotEmpty(), secondary = true)
    PrimaryButton("책장으로 돌아가기", { f.page = StoryPage.SHELF; if (f.books == null) f.shelf() }, secondary = true, enabled = !busy)
}
