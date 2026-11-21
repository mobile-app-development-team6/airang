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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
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
        "detail" -> f.record?.let { r ->
            HostedRecordDetail(serverActivity(r), f, busy, { f.editor(true) }, f::remove)
            if (r.getString("authorId") == f.user && r.getString("kind") == "outing")
                PrimaryButton("공개 후기 작성", f.outings::draft, enabled = !busy, secondary = true)
            PrimaryButton("최신 기록 다시 조회", { f.detail(r.getString("id")) }, enabled = !busy, secondary = true)
        }
        else -> OutingScreens(f, busy)
    }
    if (busy) SkeletonRows()
    PrimaryButton("돌아가기", f::back, enabled = !busy, secondary = true)
}

@Composable private fun Dashboard(f: FamilyWorkspace, busy: Boolean) {
    LaunchedEffect(f) { f.home() }
    f.dashboard?.let { d ->
        val today = d.getJSONObject("today")
        Intro("우리 가족의 오늘", "함께한 활동 ${today.getInt("activityCount")}회 · ${elapsedLabel(today.getLong("durationSeconds"))}")
        val recent = d.getJSONArray("recentActivities").rows()
        if (recent.isEmpty()) AText("아직 함께한 기록이 없어요.")
        recent.forEach { row ->
            MyRow(row.getString("title"), row.getString("childName"), enabled = !busy) { f.detail(row.getString("id")) }
        }
    }
    PrimaryButton("주간 리포트", { f.weekly(LocalDate.now(korea)) }, enabled = !busy, secondary = true)
    PrimaryButton("가족 기억 작성", { f.editor(false) }, enabled = !busy && f.family.children.isNotEmpty())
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

internal fun memoryDurationSeconds(minutes: String, seconds: String): Int? {
    val wholeMinutes = minutes.ifEmpty { "0" }.toIntOrNull() ?: return null
    val extraSeconds = seconds.ifEmpty { "0" }.toIntOrNull() ?: return null
    if (wholeMinutes !in 0..1440 || extraSeconds !in 0..59) return null
    return (wholeMinutes * 60 + extraSeconds).takeIf { it in 1..86400 }
}

@Composable internal fun RecordEditor(f: FamilyWorkspace, busy: Boolean, error: String?) {
    val row = f.record.takeIf { f.editing }
    var title by rememberSaveable { mutableStateOf(row?.getString("title").orEmpty()) }
    var child by rememberSaveable { mutableStateOf(f.family.children.firstOrNull()?.id.orEmpty()) }
    val initialDuration = row?.getInt("durationSeconds") ?: 60
    var minutes by rememberSaveable { mutableStateOf((initialDuration / 60).toString()) }
    var extraSeconds by rememberSaveable {
        mutableStateOf((initialDuration % 60).takeIf { it != 0 }?.toString().orEmpty())
    }
    val duration = memoryDurationSeconds(minutes, extraSeconds)
    var reaction by rememberSaveable { mutableStateOf(row?.getString("reaction").orEmpty()) }
    var memo by rememberSaveable { mutableStateOf(row?.getString("memo").orEmpty()) }
    var photos by rememberSaveable { mutableStateOf(ArrayList(row?.ids("photoMediaIds").orEmpty())) }
    var files by rememberSaveable { mutableStateOf(arrayListOf<String>()) }
    val draft = rememberSaveable { requestKey() }
    val context = androidx.compose.ui.platform.LocalContext.current
    val today = LocalDate.now(korea)
    val initialDay = rememberSaveable {
        row?.let { java.time.Instant.parse(it.getString("happenedAt")).atZone(korea).toLocalDate() } ?: today
    }
    var day by rememberSaveable { mutableStateOf(initialDay) }
    var photoError by rememberSaveable { mutableStateOf(false) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null && uri.toString() !in files && photos.size + files.size < 5) {
            try {
                context.contentResolver.takePersistableUriPermission(uri, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION)
                files = ArrayList(files + uri.toString())
                photoError = false
            } catch (_: SecurityException) { photoError = true }
        }
    }
    val dirty = title != row?.getString("title").orEmpty() || day != initialDay ||
        duration != initialDuration || reaction != row?.getString("reaction").orEmpty() ||
        memo != row?.getString("memo").orEmpty() || files.isNotEmpty() || photos != row?.ids("photoMediaIds").orEmpty() ||
        (row == null && child != f.family.children.firstOrNull()?.id.orEmpty())
    MemoryForm(dirty, busy, f::back, save = {
        PrimaryButton("기억 저장하기", {
            val data = json("durationSeconds" to requireNotNull(duration), "reaction" to reaction, "memo" to memo)
            if (row == null) data.put("childId", child).put("title", title.trim())
                .put("happenedAt", day.atStartOfDay(korea).toInstant().toString())
            f.save(data, photos, files, draft)
        }, enabled = !busy && dirty && duration != null && (row != null || day <= today) && reaction in PlayDraft.reactions &&
            (row != null || (child.isNotEmpty() && title.isNotBlank())), loading = busy)
    }, fields = {
        AirangField("제목", title, { title = it.take(120) }, "가족에게 보여줄 짧은 제목", singleLine = true, enabled = !busy && row == null)
        ActivityDateField("날짜", day, today, enabled = !busy && row == null, onDate = { day = it },
            modifier = Modifier.testTag("memory_date"))
        if (row != null) AText("제목과 날짜는 처음 저장한 기록의 정보로 유지돼요.", 12, color = AirangColors.Secondary)
        AirangField("기억할 이야기", memo, { memo = it.take(200) }, "${memo.length} / 200자", placeholder = "오늘 아이와 어떤 시간을 보냈나요?", enabled = !busy)
        if (row == null) {
            AText("함께한 아이", 14, true)
            f.family.children.forEach { PrimaryButton(it.name, { child = it.id }, enabled = !busy, secondary = child != it.id) }
        }
        AirangField("함께한 시간(분)", minutes, { minutes = it.filter(Char::isDigit).take(4) }, "하루(1440분)까지 입력할 수 있어요.",
            numeric = true, enabled = !busy)
        AirangField("추가 시간(초)", extraSeconds, { extraSeconds = it.filter(Char::isDigit).take(2) },
            if (duration == null) "전체 시간이 1초 이상 24시간 이하가 되도록 분과 초(0~59)를 확인해주세요."
            else "필요하면 1~59초를 더할 수 있어요.",
            error = duration == null, singleLine = true, keyboardType = KeyboardType.Number, enabled = !busy)
        Choices(PlayDraft.reactions, reaction, if (busy) null else { value -> reaction = value }, "아이 반응")
    }, photos = {
        photos.forEachIndexed { index, id ->
            ServerPhoto(id, f)
            PrimaryButton("기존 사진 ${index + 1} 제외", { photos = ArrayList(photos - id) }, enabled = !busy, secondary = true)
        }
        files.forEachIndexed { index, uri ->
            LocalPhoto(uri)
            PrimaryButton("선택한 사진 ${index + 1} 제외", {
                f.forgetUploadedPhoto(uri)
                files = ArrayList(files - uri)
            }, enabled = !busy, secondary = true)
        }
        PrimaryButton("사진 추가 · 선택", { picker.launch(arrayOf("image/jpeg", "image/png", "image/webp")) },
            enabled = !busy && photos.size + files.size < 5, secondary = true)
        AText("사진은 최대 5장, 장당 10MB까지 첨부할 수 있어요.", 12)
        if (photoError) Notice("사진을 불러오지 못했어요", "다른 사진을 선택하거나 글만 저장할 수 있어요.")
    }, message = {
        error?.let { Notice("저장하지 못했어요", it) }
        if (row != null && error != null) ConfirmWrite("최신 기록 다시 조회", "작성 중인 변경을 버리고 최신 기록을 확인할까요?", busy) { f.detail(row.getString("id")) }
    })
}

@Composable internal fun HostedWeekReport(f: FamilyWorkspace, busy: Boolean, error: String?, records: () -> Unit) {
    WeekReportFrame(f.week, { f.weekly(f.week.minusWeeks(1)) }, { f.weekly(f.week.plusWeeks(1)) },
        f.week.plusWeeks(1) <= LocalDate.now(korea), busy, f::back, records) {
        error?.let { ErrorNotice(it) { f.weekly(f.requestedWeek) } }
        if (busy) SkeletonRows()
        f.report?.let { report ->
            val counts = report.getJSONObject("byKind")
            WeekMetrics(listOf("함께한 놀이" to "${counts.getInt("play")}번", "완독한 동화" to "${counts.getInt("story")}편",
                "전체 활동 시간" to elapsedLabel(report.getLong("durationSeconds")), "전체 가족 기록" to "${report.getInt("activityCount")}개"))
            if (report.getInt("activityCount") == 0) Notice("첫 순간을 기다리고 있어요", "짧은 놀이 하나도 우리 가족의 소중한 기억이 돼요.")
            else {
                ContentRow("함께한 활동", "활동한 날 ${report.getInt("activeDays")}일", "나들이 ${counts.getInt("outing")}회 · 기억 ${counts.getInt("memory")}개", "play", illustrationFile = "record_play")
                ContentRow("함께 읽은 동화", "완독한 동화 ${counts.getInt("story")}편", "이번 주 가족 활동 기록", "book", illustrationFile = "record_book")
                WhiteCard { report.getJSONArray("daily").rows().forEach { AText("${it.getString("date")} · ${it.getInt("activityCount")}회") } }
                report.getJSONArray("byChild").rows().forEach { AText("${it.getString("childName")} · ${elapsedLabel(it.getLong("durationSeconds"))}") }
                Notice("함께한 만큼, 천천히", "기록하지 않은 순간도 소중해요. 다음 주에도 우리 속도로 함께해요.")
            }
        }
    }
}
