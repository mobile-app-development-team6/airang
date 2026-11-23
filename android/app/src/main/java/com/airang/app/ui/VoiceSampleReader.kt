package com.airang.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties

private const val voiceStoryTitle = "도토리 우체통"
private val voiceStoryParagraphs = listOf(
    "느티나무 아래에는 도토리 모양의 우체통이 하나 있었어요. 비가 보슬보슬 내리는 아침, 우체부 다람쥐 토리가 뚜껑을 열었어요. 안에는 빗방울 냄새가 나는 편지가 한 통 들어 있었지요.",
    "“창문으로만 봄을 보는 할머니께, 숲에서 제일 예쁜 소리를 보내고 싶어요.” 아기 토끼의 편지였어요. 토리는 빈 봉투를 활짝 벌리고 시냇가로 달려갔어요. 졸졸졸, 물소리가 봉투 속으로 들어올까요?",
    "봉투를 얼른 닫아 귀에 대 보니 아무 소리도 들리지 않았어요. 토리는 풀잎에 앉은 개구리에게 물었어요. “네 노래를 조금만 담아 줄래?” 개구리가 개굴개굴 노래했지만, 봉투는 여전히 조용했어요.",
    "그때 바람이 물가의 갈대를 흔들었어요. 사각사각. 토리가 갈대 잎 두 장을 살살 비비자, 손안에서 똑같은 소리가 났어요. “아하! 소리가 나는 걸 보내면 되겠구나.” 토리는 마른 잎 두 장을 봉투에 넣었어요.",
    "봉투 겉에는 파란 물결 세 줄을 그리고, 옆엔 두 볼이 풍선처럼 불룩한 개구리를 그렸어요. “그림은 왜 그려?” 마중 나온 아기 토끼가 물었어요. 토리가 눈을 찡긋했어요. “할머니랑 같이 이 소리들도 내 보는 거야.” 둘은 언덕을 올랐어요.",
    "해 질 무렵, 토리와 아기 토끼는 할머니 창가에 나란히 섰어요. 할머니가 봉투에서 잎을 꺼내 살며시 비볐어요. 사각사각. “어머, 내 방에 봄바람이 찾아왔네!” 아기 토끼는 할머니 귀에 대고 개굴, 하고 속삭였어요.",
    "할머니는 웃으며 찻잔에 따뜻한 물을 따랐어요. 졸졸졸. 방 안에 시냇물까지 흘러들어 온 것 같았지요. 그날 밤 아기 토끼는 할머니 곁에서 손에 잎 한 장을 꼭 쥔 채 잠이 들었답니다.",
)

@Composable internal fun VoiceSampleReader(
    recording: Boolean, progress: String, durationHint: String, canStart: Boolean, startLabel: String, stopLabel: String,
    onStart: () -> Unit, onStop: () -> Unit,
) {
    var preview by rememberSaveable { mutableStateOf(false) }
    if (!recording && !preview) {
        ContentRow(voiceStoryTitle, "녹음하며 읽을 동화 · 약 2분", "동화 미리 읽기", "book",
            { preview = true }, illustrationFile = "story_book_40", chevron = true)
        AText(durationHint, 14, color = AirangColors.Secondary)
        PrimaryButton(startLabel, onStart, enabled = canStart, arrow = false)
        return
    }

    Dialog(
        onDismissRequest = { if (recording) onStop() else preview = false },
        properties = DialogProperties(usePlatformDefaultWidth = false, dismissOnClickOutside = !recording),
    ) {
        KeepScreenOn(recording)
        Box(Modifier.fillMaxSize().background(AirangColors.Canvas), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 600.dp).fillMaxSize().background(AirangColors.Surface)) {
                Row(Modifier.fillMaxWidth().background(AirangColors.Soft).padding(horizontal = 20.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    SvgAsset("story_book_40", 40.dp)
                    Column(Modifier.weight(1f)) {
                        AText("녹음용 동화 · 약 2분", 12, color = AirangColors.Secondary)
                        AText(voiceStoryTitle, 20, bold = true, modifier = Modifier.semantics { heading() })
                    }
                    if (!recording) TextButton(onClick = { preview = false }) { AText("닫기", color = AirangColors.Primary) }
                }
                // Return to the opening when a recording starts after previewing the ending.
                val scroll = key(recording) { rememberScrollState() }
                Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(scroll).padding(24.dp),
                    verticalArrangement = Arrangement.spacedBy(20.dp)) {
                    voiceStoryParagraphs.forEach { AText(it, size = 18, lineHeight = 31) }
                }
                Column(Modifier.fillMaxWidth().background(AirangColors.Canvas).padding(horizontal = 20.dp, vertical = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (recording) AText(progress, 14, bold = true, color = AirangColors.Primary)
                    else AText(durationHint, 14, color = AirangColors.Secondary)
                    // Start and stop share this spot: the second tap of a double tap must not end the take it just began.
                    val settled = rememberSettled(recording, enabled = recording)
                    PrimaryButton(if (recording) stopLabel else startLabel, {
                        if (settled()) {
                            preview = false
                            if (recording) onStop() else onStart()
                        }
                    }, enabled = recording || canStart, arrow = false)
                }
            }
        }
    }
}
