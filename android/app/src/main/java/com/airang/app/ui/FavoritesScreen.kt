package com.airang.app.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.Alignment
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.airang.app.*
import com.airang.app.data.*
import com.airang.app.domain.*

@Composable internal fun FavoritesScreen(vm: AirangViewModel, story: StoryViewModel?, outing: OutingViewModel?) {
    val all by vm.favorites.entries.collectAsStateWithLifecycle()
    val books = story?.state?.collectAsStateWithLifecycle()?.value
    val places = outing?.state?.collectAsStateWithLifecycle()?.value
    var filter by rememberSaveable { mutableStateOf("전체") }
    var removed by remember { mutableStateOf<Favorite?>(null) }
    val visible = all.filter { filter == "전체" || it.type.label == filter }
    ScreenFrame(Screen.FAVORITES, vm::back) {
        Intro("다음에 함께하고 싶은 것", "우리 가족의 즐거운 계획을 모았어요.")
        Choices(listOf("전체") + ActivityType.entries.map { it.label }, filter, { filter = it })
        removed?.let { item -> WhiteCard {
            MyRow("찜을 해제했어요", "되돌리기") { vm.favorites.set(item.type, item.id, true, item.addedAt); removed = null }
        } }
        if (books?.loading == true || places?.initializing == true) { SkeletonRows(); return@ScreenFrame }
        books?.error?.let { ErrorNotice(it, story::retry) }
        places?.error?.let { ErrorNotice(it, outing::retry) }
        if (visible.isEmpty()) {
            Notice("아직 찜한 활동이 없어요", "함께하고 싶은 활동을 발견하면 찜해보세요.")
            PrimaryButton("함께하기 둘러보기", { vm.tab(Screen.TOGETHER) })
        }
        visible.forEach { item ->
            val play = PlayCatalog.find(item.id).takeIf { item.type == ActivityType.PLAY }
            val book = books?.books?.find { it.id == item.id && item.type == ActivityType.STORY }
            val place = DemoOutingCatalog.all.find { it.id == item.id && item.type == ActivityType.OUTING && places?.ready == true }
            val title = play?.title ?: book?.title ?: place?.title
            val description = when {
                play != null -> "${play.minutes}분 · ${play.space} · ${play.materialLabel}"
                book != null -> "${book.minAge}세부터 · 가족 목소리 동화"
                place != null -> "${place.space} · ${place.minAge}–${place.maxAge}세"
                else -> "현재 목록에서 찾을 수 없는 활동이에요."
            }
            val open: (() -> Unit)? = when {
                play != null -> ({ vm.openPlay(item.id) })
                book != null -> ({ story?.openBook(item.id, fromFavorites = true) })
                place != null -> ({ outing?.openPlace(item.id, fromFavorites = true) })
                else -> null
            }
            WhiteCard(onClick = open) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    SvgAsset(when(item.type) { ActivityType.PLAY -> "play_40"; ActivityType.STORY -> "story_book_40"; ActivityType.OUTING -> "outing_pin_40" }, 40.dp)
                    Column(Modifier.weight(1f)) {
                        AText(title ?: "이용할 수 없는 활동", 16, true)
                        AText(description, 12)
                        if (open != null) AText(when (item.type) {
                            ActivityType.PLAY -> "놀이 살펴보기"
                            ActivityType.STORY -> "동화 소개 보기"
                            ActivityType.OUTING -> "장소 살펴보기"
                        }, 12, color = AirangColors.Primary)
                    }
                }
                TextButton(onClick = { vm.favorites.set(item.type, item.id, false); removed = item }) { AText("찜 해제", 12, color = AirangColors.Primary) }
            }
        }
    }
}
