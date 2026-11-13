package com.airang.app.domain

interface StoryProvider { fun summarize(record: ActivityRecord): String }
class TemplateStoryProvider : StoryProvider {
    override fun summarize(record: ActivityRecord) = buildString {
        append("${record.childName}와 ${record.authorName}가 ${record.title}${when(record.kind) { "동화" -> " 동화를 함께 들었어요."; "나들이" -> "에 다녀왔어요."; else -> " 놀이를 함께했어요." }}\n")
        append(if (record.kind == "나들이") "함께 다녀온 하루를 ‘${record.reaction}’로 기억했어요." else "함께한 ${record.minutes}분, ‘${record.reaction}’로 기억했어요.")
        if (record.memo.isNotBlank()) append("\n${record.memo}")
    }
}
