package com.airang.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
    Box(Modifier.fillMaxSize().background(Color.White).windowInsetsPadding(WindowInsets.safeDrawing).imePadding(), contentAlignment = Alignment.TopCenter) {
        Column(Modifier.widthIn(max = 600.dp).fillMaxSize().background(AirangColors.Canvas).testTag("screen_${screen.specId}")) {
            Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(end = 20.dp), verticalAlignment = Alignment.CenterVertically) {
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

@Composable internal fun StoryPageArt(text: String, title: String) {
    Feature(text, title, "book", 104.dp, assetFile = "story_book_104")
}

@Composable internal fun StoryCompleteArt(title: String) {
    Feature("이야기 한 편이\n우리의 추억이 됐어요", title, "record", 112.dp, celebrate = true, assetFile = "story_record_112")
}

@Composable internal fun VoiceIntroArt() {
    Feature("멀리 있어도,\n목소리는 가까이", "나의 목소리로 우리 가족의 동화를 읽어요.", "sound", 88.dp, assetFile = "story_sound_88")
}
