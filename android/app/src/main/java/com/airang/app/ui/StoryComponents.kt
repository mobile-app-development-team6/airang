package com.airang.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Switch
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.layout.*
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.airang.app.domain.StoryScreen

@Composable internal fun StoryFrame(screen: StoryScreen, mode: String, enabled: Boolean, onBack: () -> Unit,
    footer: @Composable () -> Unit = {}, content: @Composable ColumnScope.() -> Unit) {
    Box(Modifier.fillMaxSize().background(AirangColors.Surface).windowInsetsPadding(WindowInsets.safeDrawing).imePadding(), contentAlignment = Alignment.TopCenter) {
        Column(Modifier.widthIn(max = 600.dp).fillMaxSize().background(AirangColors.Canvas).testTag("screen_${screen.specId}")) {
            Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).background(AirangColors.TopBar).padding(end = 20.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onBack, enabled = enabled, modifier = Modifier.testTag("story_back")) { SvgAsset("pl01_icon_back", 24.dp, description = "뒤로") }
                AText(screen.title, 18, true, modifier = Modifier.weight(1f))
                AText(mode, 10, color = AirangColors.Muted)
            }
            content()
            footer()
        }
    }
}

@Composable internal fun StoryShelfIntro() {
    Intro("익숙한 목소리로\n포근한 이야기", "오늘 밤, 함께 이야기 속으로 떠나요.", "가족 목소리 동화")
}

@Composable internal fun StoryShelfItem(title: String, subtitle: String, featured: Boolean, enabled: Boolean = true, open: () -> Unit) {
    if (featured) {
        Box(Modifier.clickable(enabled = enabled, onClick = open)) {
            Feature(title, subtitle, "book", 80.dp, assetFile = "story_book_80")
        }
        PrimaryButton("가족 목소리로 읽어줘", open, enabled = enabled)
    } else ContentRow(title, subtitle, "함께 읽어보기", "book", open.takeIf { enabled }, "story_book_40")
}

@Composable internal fun StoryBookCover(title: String, description: String) {
    Feature(title, description, "book", 112.dp, assetFile = "story_book_112")
}

@Composable internal fun StoryPreparationArt(ready: Int, total: Int) {
    Feature("우리 가족의 목소리를\n한 문장씩 담고 있어요", "$ready / ${total}문장 준비됨", "book", 104.dp, assetFile = "story_book_104")
    LinearProgressIndicator(progress = { ready.toFloat() / total.coerceAtLeast(1) },
        modifier = Modifier.fillMaxWidth().height(8.dp), color = AirangColors.Primary)
}

@Composable internal fun StoryPageArt(text: String, title: String, highlight: Boolean = false) {
    Feature(text, title, "book", 104.dp, assetFile = "story_book_104",
        titleColor = if (highlight) AirangColors.Primary else AirangColors.Ink)
}

@Composable internal fun StoryCompleteArt(title: String) {
    Feature("이야기 한 편이\n우리의 추억이 됐어요", title, "record", 112.dp, celebrate = true, assetFile = "story_record_112")
}

@Composable internal fun VoiceIntroArt() {
    Feature("멀리 있어도,\n목소리는 가까이", "나의 목소리로 우리 가족의 동화를 읽어요.", "sound", 88.dp, assetFile = "story_sound_88")
}

@Composable internal fun StoryCastIntro(book: String) {
    Intro("누가 읽어줄까요?", "한 사람이 여러 역할을 맡아도 괜찮아요.", book)
}

@Composable internal fun StoryRoleRow(index: Int, name: String, voice: String, enabled: Boolean, choose: () -> Unit) {
    val icons = listOf("story_book_40", "story_user_40", "story_record_40")
    ContentRow(name, voice, "목소리 고르기", "book", choose.takeIf { enabled }, icons[index % icons.size], chevron = true)
}

@Composable internal fun StoryChoiceIntro(role: String?) {
    Intro("어떤 목소리로 읽을까요?", "미리듣기는 선택을 바꾸지 않아요.", role)
}

@Composable internal fun StoryChoiceRow(label: String, detail: String, selected: Boolean, enabled: Boolean,
    asset: String, choose: () -> Unit) {
    ContentRow((if (selected) "✓ " else "") + label, detail, if (selected) "선택됨" else "선택하기",
        "book", choose.takeIf { enabled }, asset)
}

@Composable internal fun StoryPreparation(ready: Int, total: Int, cast: String, voiceType: String, fromFirst: Boolean = true) {
    StoryPreparationArt(ready, total)
    // When the first sentence has no audio, listening starts later: do not promise the first page.
    Notice(if (fromFirst) "첫 페이지부터 들을 수 있어요" else "준비된 문장부터 들을 수 있어요", "다른 화면에 다녀와도 같은 작업을 이어가요. 준비되지 않은 문장은 자동으로 건너뛰지 않아요.")
    ContentRow("이번 동화의 가족 캐스팅", cast, voiceType, "record", illustrationFile = "story_record_40")
}

@Composable internal fun StoryReadingSettings(speed: Float, auto: Boolean, highlight: Boolean, enabled: Boolean,
    voiceType: String, setSpeed: (Float) -> Unit, setAuto: (Boolean) -> Unit, setHighlight: (Boolean) -> Unit,
    record: () -> Unit) {
    Intro("우리에게 맞게 읽어요", "읽던 문장은 그대로 남아 있어요.")
    val speeds = mapOf("천천히" to .8f, "보통" to 1f, "조금 빠르게" to 1.2f)
    Choices(speeds.keys.toList(), speeds.entries.firstOrNull { it.value == speed }?.key,
        if (enabled) { label -> setSpeed(speeds.getValue(label)) } else null, "읽기 속도")
    WhiteCard {
        StoryToggle("페이지 자동 넘김", auto, enabled, setAuto)
        StoryToggle("읽는 문장 강조", highlight, enabled, setHighlight)
        AText("음성 종류 · $voiceType", 12, color = AirangColors.Secondary)
    }
    Notice("내 목소리 그대로 읽어줄게", "AI 목소리 없이도 내가 맡은 문장을 직접 녹음할 수 있어요.")
    PrimaryButton("내 문장 직접 읽기", record, secondary = true, enabled = enabled)
}

@Composable private fun StoryToggle(label: String, checked: Boolean, enabled: Boolean, change: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().toggleable(value = checked, enabled = enabled, role = Role.Switch, onValueChange = change)
        .heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
        AText(label, modifier = Modifier.weight(1f))
        Switch(checked, onCheckedChange = null, enabled = enabled)
    }
}

@Composable internal fun StoryFooterButton(label: String, action: () -> Unit, enabled: Boolean, loading: Boolean) {
    Box(Modifier.fillMaxWidth().background(AirangColors.Surface).padding(horizontal = 24.dp, vertical = 16.dp)) {
        PrimaryButton(label, action, enabled = enabled, loading = loading, tag = "story_primary")
    }
}
