package com.airang.app.ui

import androidx.compose.runtime.*
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.airang.app.*
import com.airang.app.data.*
import com.airang.app.domain.*

@Composable internal fun FavoritesScreen(vm: AirangViewModel, story: StoryViewModel?, outing: OutingViewModel?) {
    val all by vm.favorites.entries.collectAsStateWithLifecycle()
    val books = story?.state?.collectAsStateWithLifecycle()?.value
    val places = outing?.state?.collectAsStateWithLifecycle()?.value
    val filter = vm.state.collectAsStateWithLifecycle().value.favoriteTab
    var removed by remember(filter) { mutableStateOf<Favorite?>(null) }
    val visible = all.filter { it.type == filter }
    ScreenFrame(Screen.FAVORITES, vm::back) {
        FavoriteTabs(filter, vm::selectFavoriteTab)
        if (filter == ActivityType.OUTING) Intro("가족이 찜한 장소", "가족 누구나 장소를 담거나 뺄 수 있어요.")
        removed?.let { item -> WhiteCard {
            MyRow("찜을 해제했어요", "되돌리기") { vm.favorites.set(item.type, item.id, true, item.addedAt); removed = null }
        } }
        if (books?.loading == true || places?.initializing == true) { SkeletonRows(); return@ScreenFrame }
        books?.error?.let { ErrorNotice(it, story::retry) }
        places?.error?.let { ErrorNotice(it, outing::retry) }
        if (visible.isEmpty()) {
            FavoriteEmpty(filter == ActivityType.OUTING,
                if (filter == ActivityType.OUTING) outing?.let { it::open } else ({ vm.tab(Screen.TOGETHER) }))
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
            FavoriteCard(item.type, title ?: "이용할 수 없는 활동", description, open) {
                vm.favorites.set(item.type, item.id, false)
                removed = item
            }
        }
    }
}
