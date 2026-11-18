package com.airang.app.hosted

import android.graphics.BitmapFactory
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.unit.dp
import com.airang.app.domain.PlayDraft
import com.airang.app.ui.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.time.LocalDate

@Composable internal fun FamilyWorkspaceScreens(f: FamilyWorkspace, busy: Boolean) {
    BackHandler { if (!busy) f.back() }
    when (f.screen) {
        "home" -> Dashboard(f, busy)
        "weekly" -> {
            Intro("주간 리포트", "${f.week}부터 일주일")
            f.report?.let { r ->
                WhiteCard {
                    AText("활동 ${r.getInt("activityCount")}회 · ${r.getInt("activeDays")}일 함께했어요", 16, true)
                    AText(elapsedLabel(r.getLong("durationSeconds")))
                    val counts = r.getJSONObject("byKind")
                    AText("놀이 ${counts.getInt("play")} · 동화 ${counts.getInt("story")} · 나들이 ${counts.getInt("outing")} · 기억 ${counts.getInt("memory")}")
                }
                WhiteCard { r.getJSONArray("daily").rows().forEach { AText("${it.getString("date")} · ${it.getInt("activityCount")}회") } }
                r.getJSONArray("byChild").rows().forEach { AText("${it.getString("childName")} · ${elapsedLabel(it.getLong("durationSeconds"))}") }
            }
            PrimaryButton("이전 주", { f.weekly(f.week.minusWeeks(1)) }, enabled = !busy, secondary = true)
            PrimaryButton("다음 주", { f.weekly(f.week.plusWeeks(1)) }, enabled = !busy && f.week.plusWeeks(1) <= LocalDate.now(korea), secondary = true)
        }
        "detail" -> f.record?.let { r ->
            Intro(r.getString("title"), "${r.getString("childName")} · ${r.getString("authorName")}와 함께")
            AText("${elapsedLabel(r.getLong("durationSeconds"))} · ${r.getString("reaction")}")
            if (r.getString("memo").isNotBlank()) AText(r.getString("memo"))
            r.ids("photoMediaIds").forEach { ServerPhoto(it, f) }
            if (r.getString("authorId") == f.user) {
                PrimaryButton("기록 수정", { f.editor(true) }, enabled = !busy)
                if (r.getString("kind") == "outing") PrimaryButton("공개 후기 작성", f.outings::draft, enabled = !busy, secondary = true)
                ConfirmWrite("기록 삭제", "이 활동 기록을 삭제할까요?", busy, f::remove)
            }
            PrimaryButton("최신 기록 다시 조회", { f.detail(r.getString("id")) }, enabled = !busy, secondary = true)
        }
        "editor" -> RecordEditor(f, busy)
        else -> OutingScreens(f, busy)
    }
    if (busy) SkeletonRows()
    PrimaryButton("돌아가기", f::back, enabled = !busy, secondary = true)
}

@Composable internal fun Dashboard(f: FamilyWorkspace, busy: Boolean, enter: () -> Unit = {}) {
    LaunchedEffect(f) { f.home() }
    f.dashboard?.let { d ->
        val today = d.getJSONObject("today")
        Intro("우리 가족의 오늘", "함께한 활동 ${today.getInt("activityCount")}회 · ${elapsedLabel(today.getLong("durationSeconds"))}")
        val recent = d.getJSONArray("recentActivities").rows()
        if (recent.isEmpty()) AText("아직 함께한 기록이 없어요.")
        recent.forEach { row ->
            MyRow(row.getString("title"), row.getString("childName")) { if (!busy) { enter(); f.detail(row.getString("id")) } }
        }
    }
    PrimaryButton("주간 리포트", { enter(); f.weekly(LocalDate.now(korea)) }, enabled = !busy, secondary = true)
    PrimaryButton("가족 기억 작성", { enter(); f.editor(false) }, enabled = !busy && f.family.children.isNotEmpty())
    PrimaryButton("홈 새로고침", f::home, enabled = !busy, secondary = true)
}

@Composable internal fun ConfirmWrite(label: String, message: String, busy: Boolean, action: () -> Unit) {
    var ask by remember { mutableStateOf(false) }
    PrimaryButton(label, { ask = true }, enabled = !busy, secondary = true)
    if (ask) ConfirmDialog(message, "", label, { ask = false; action() }, { ask = false })
}

@Composable internal fun ServerPhoto(id: String, f: FamilyWorkspace, public: Boolean = false) {
    var retry by remember(id) { mutableIntStateOf(0) }
    var error by remember(id) { mutableStateOf(false) }
    val bitmap by produceState<android.graphics.Bitmap?>(null, f, id, retry) {
        error = false
        try {
            val bytes = if (public) f.api.publicPhoto(id) else f.api.audio(id)
            value = withContext(Dispatchers.Default) {
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
                val options = BitmapFactory.Options().apply {
                    while (maxOf(bounds.outWidth, bounds.outHeight) / inSampleSize.coerceAtLeast(1) > 1024)
                        inSampleSize = inSampleSize.coerceAtLeast(1) * 2
                }
                checkNotNull(BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options))
            }
        } catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (_: Exception) { error = true }
    }
    bitmap?.let { Image(it.asImageBitmap(), "첨부 사진", Modifier.fillMaxWidth().heightIn(max = 280.dp)) }
    if (error) PrimaryButton("사진 다시 불러오기", { retry++ }, secondary = true)
}

@Composable private fun RecordEditor(f: FamilyWorkspace, busy: Boolean) {
    val row = f.record.takeIf { f.editing }
    var title by rememberSaveable { mutableStateOf(row?.getString("title").orEmpty()) }
    var child by rememberSaveable { mutableStateOf(f.family.children.firstOrNull()?.id.orEmpty()) }
    var seconds by rememberSaveable { mutableStateOf((row?.getInt("durationSeconds") ?: 60).toString()) }
    var reaction by rememberSaveable { mutableStateOf(row?.getString("reaction").orEmpty()) }
    var memo by rememberSaveable { mutableStateOf(row?.getString("memo").orEmpty()) }
    var photos by rememberSaveable { mutableStateOf(ArrayList(row?.ids("photoMediaIds").orEmpty())) }
    var files by rememberSaveable { mutableStateOf(arrayListOf<String>()) }
    val draft = rememberSaveable { requestKey() }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null && uri.toString() !in files && photos.size + files.size < 5) files = ArrayList(files + uri.toString())
    }
    Intro(if (row == null) "가족 기억 작성" else "기록 수정", f.family.family.name)
    if (row == null) {
        AirangField("기억 제목", title, { title = it.take(120) }, "", enabled = !busy)
        f.family.children.forEach { PrimaryButton(it.name, { child = it.id }, enabled = !busy, secondary = child != it.id) }
    } else AText(title, 16, true)
    AirangField("함께한 시간(초)", seconds, { seconds = it.filter(Char::isDigit).take(5) }, "1~86400초", enabled = !busy)
    Choices(PlayDraft.reactions, reaction, { if (!busy) reaction = it }, "아이 반응")
    AirangField("기억 메모", memo, { memo = it.take(200) }, "${memo.length} / 200자", enabled = !busy)
    photos.forEachIndexed { index, id ->
        ServerPhoto(id, f)
        PrimaryButton("기존 사진 ${index + 1} 제외", { photos = ArrayList(photos - id) }, enabled = !busy, secondary = true)
    }
    files.forEachIndexed { index, uri ->
        PrimaryButton("선택한 사진 ${index + 1} 제외", { files = ArrayList(files - uri) }, enabled = !busy, secondary = true)
    }
    PrimaryButton("사진 추가", { picker.launch(arrayOf("image/jpeg", "image/png", "image/webp")) },
        enabled = !busy && photos.size + files.size < 5, secondary = true)
    AText("사진은 최대 5장, 장당 10MB까지 첨부할 수 있어요.", 12)
    PrimaryButton("기억 저장", {
        val data = json("durationSeconds" to seconds.toInt(), "reaction" to reaction, "memo" to memo)
        if (row == null) data.put("childId", child).put("title", title.trim())
        f.save(data, photos, files, draft)
    }, enabled = !busy && seconds.toIntOrNull() in 1..86400 && reaction in PlayDraft.reactions &&
        (row != null || (child.isNotEmpty() && title.isNotBlank())))
    if (row != null) PrimaryButton("최신 기록 다시 조회", { f.detail(row.getString("id")) }, enabled = !busy, secondary = true)
}
