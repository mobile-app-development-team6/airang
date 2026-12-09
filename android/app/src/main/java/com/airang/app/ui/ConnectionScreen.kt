package com.airang.app.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.airang.app.*
import com.airang.app.domain.Screen

@Composable internal fun ConnectionScreen(vm: AirangViewModel, story: StoryViewModel?) {
    val connection = vm.connection ?: return
    val state by connection.state.collectAsStateWithLifecycle()
    val records by vm.state.collectAsStateWithLifecycle()
    var message by rememberSaveable { mutableStateOf("") }
    ScreenFrame(Screen.CONNECTION, vm::back, {
        PrimaryButton(if (state.offline) "다시 연결 확인" else "연결 끊김 체험", {
            connection.setOffline(!state.offline)
            message = if (connection.state.value.offline) "연결 끊김을 재현했어요. 활동은 계속 기록할 수 있어요." else "로컬 연결을 복구했어요. 대기 중인 항목을 다시 시도할 수 있어요."
        })
    }) {
        Feature(if (state.offline) "지금은 기기에\n저장된 내용을 보고 있어요" else "로컬 연결이 준비됐어요", "개발용 연결 체험 · 실제 서버 전송 없이 동작해요.", "record", 96.dp, assetFile = "auth_record_96")
        Notice("동기화 대기 · ${state.count}건", "가족 기록 ${state.records.size}건 · 직접 녹음 ${state.recordings.size}건")
        val retry = { recording: Boolean, id: String ->
            message = if (connection.retry(recording, id)) "선택한 항목의 로컬 재시도를 마쳤어요." else "연결을 먼저 확인해주세요."
        }
        state.records.sorted().forEach { id ->
            PendingRow(records.records.find { it.id == id }?.title ?: "가족 기록 변경", !state.offline) { retry(false, id) }
        }
        state.recordings.sorted().forEach { id ->
            PendingRow("직접 녹음 · ${id.substringAfterLast('/')}", !state.offline) { retry(true, id) }
        }
        if (message.isNotBlank()) AText(message, 13, color = AirangColors.Primary)
        ContentRow("지금도 할 수 있어요", "저장된 동화 듣기 · 직접 녹음", "새 가족 음성은 연결 후 생성해요.", "book", illustrationFile = "story_book_40")
        if (story != null) PrimaryButton("저장된 동화 보기", { story.openShelf() }, secondary = true)
    }
}

@Composable private fun PendingRow(label: String, enabled: Boolean, retry: () -> Unit) {
    WhiteCard { Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        AText(label, modifier = Modifier.weight(1f))
        TextButton(enabled = enabled, onClick = retry) { AText("다시 시도", 12, color = if (enabled) AirangColors.Primary else AirangColors.Muted) }
    } }
}
