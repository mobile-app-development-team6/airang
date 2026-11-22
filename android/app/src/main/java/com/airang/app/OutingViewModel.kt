package com.airang.app

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.airang.app.data.*
import com.airang.app.domain.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.LocalDate
import java.time.ZoneId

data class OutingState(val reader:OutingReader=OutingReader(), val favorites:Set<String> = emptySet(),
    val initializing:Boolean=true, val loading:Boolean=false, val busy:Boolean=false, val ready:Boolean=false,
    val error:String?=null, val message:String?=null, val places:List<OutingPlace> = emptyList(),
    val place:OutingPlace?=null, val reviews:List<OutingReview> = emptyList(), val review:OutingReview?=null,
    val originInput: String? = null, val dialog:String?=null, val childName:String="", val age:Int=4, val page:Int=0) {
    val screen get()=reader.screen
    val lastPage get() = (places.size - 1).coerceAtLeast(0) / 3
    val visiblePlaces get() = places.drop(page * 3).take(3)
}

class OutingViewModel(private val repository:OutingRepository, private val records:AirangRepository,
    private var family:FamilyPlayContext, private val today:()->LocalDate={LocalDate.now()}) : ViewModel() {
    private val mutable=MutableStateFlow(OutingState(childName=family.child.name,age=family.child.age()))
    val state=mutable.asStateFlow()
    private var favoriteStore: FamilyFavorites? = null
    private var detailFromFavorites = false
    fun connectFavorites(store: FamilyFavorites) {
        favoriteStore = store
        if (state.value.ready) store.importLegacy(ActivityType.OUTING, state.value.favorites)
        viewModelScope.launch { store.entries.collect { items ->
            update { it.copy(favorites = items.filter { item -> item.type == ActivityType.OUTING }.map { item -> item.id }.toSet()) }
        } }
    }
    private val writeLock=Mutex()
    private var query:Job?=null
    private var retryAction:(()->Unit)?=null
    private var requestedOpen=false
    private var closedDuringLoad=false
    init { load() }
    private fun update(change:(OutingState)->OutingState) { mutable.value=change(mutable.value) }
    private fun fail(e:Exception, retry:()->Unit) { retryAction=retry;update { it.copy(error=e.message ?: "처리하지 못했어요. 다시 시도해주세요.") } }
    fun retry() { update { it.copy(error=null) };retryAction?.invoke() }
    private suspend fun write(reader:OutingReader) = writeLock.withLock { repository.saveReader(reader) }
    private fun checkpoint() {
        val snapshot=state.value.reader
        viewModelScope.launch { try { write(snapshot) } catch(e:CancellationException) { throw e } catch(e:Exception) { fail(e,::checkpoint) } }
    }
    private fun edit(change:(OutingReader)->OutingReader) {
        if(!state.value.ready || state.value.busy) return
        update { it.copy(reader=change(it.reader),error=null,message=null) };checkpoint()
    }
    private fun load() {
        if(state.value.loading) return
        update { it.copy(initializing=true,loading=true,error=null) }
        viewModelScope.launch { try {
            val all=repository.load();var reader=all.readers[family.userId] ?: OutingReader()
            if (reader.conditions.origin == null) {
                val screen = if (reader.screen == OutingScreen.RESULTS && !reader.favoritesOnly) OutingScreen.CONDITIONS else reader.screen
                reader = reader.copy(screen = screen, conditions = reader.conditions.copy(originId = ""))
            }
            if(closedDuringLoad) reader=reader.copy(screen=null) else if(requestedOpen) reader=reader.copy(screen=OutingScreen.CONDITIONS)
            favoriteStore?.importLegacy(ActivityType.OUTING, all.favorites)
            val ids = favoriteStore?.entries?.value?.filter { it.type == ActivityType.OUTING }?.map { it.id }?.toSet() ?: all.favorites
            update { it.copy(reader=reader,favorites=ids,ready=true,initializing=false,loading=false) }
            requestedOpen=false;closedDuringLoad=false;refresh()
        } catch(e:CancellationException) { throw e } catch(e:Exception) { update { it.copy(initializing=false,loading=false) };fail(e,::load) } }
    }
    fun syncFamily(value:FamilyPlayContext) { family=value;update { it.copy(childName=value.child.name,age=value.child.age()) } }
    fun conditions(change:(OutingConditions)->OutingConditions) = edit { it.copy(conditions=change(it.conditions)) }
    fun editOrigin(input: String) {
        if (!state.value.ready || state.value.busy) return
        if (state.value.reader.conditions.originId.isNotEmpty()) conditions { it.copy(originId = "") }
        update { it.copy(originInput = input.take(80), error = null, message = null) }
    }
    internal fun selectOrigin(origin: OutingOrigin) {
        if (origin !in OutingConditions.demoOrigins) return
        conditions { it.copy(originId = origin.id) }
        update { it.copy(originInput = null) }
    }
    fun changePage(number: Int) = update { it.copy(page = number.coerceIn(0, it.lastPage)) }
    fun show(screen:OutingScreen?) {
        if(state.value.busy) return
        if (!state.value.ready && screen==null) { requestedOpen=false;closedDuringLoad=true }
        query?.cancel();update { it.copy(loading=false,dialog=null,error=null,message=null,originInput=null) }
        if (state.value.ready) edit { it.copy(screen=screen) } else update { it.copy(reader=it.reader.copy(screen=screen)) }
    }
    fun open() {
        if(!state.value.ready) {
            requestedOpen=true;closedDuringLoad=false;update { it.copy(reader=it.reader.copy(screen=OutingScreen.CONDITIONS)) }
            if(!state.value.initializing && !state.value.loading) load()
            return
        }
        show(OutingScreen.CONDITIONS)
    }
    fun back() {
        if(state.value.busy) return
        if(state.value.dialog!=null) { dismiss();return }
        when(state.value.screen) {
            OutingScreen.CONDITIONS -> show(null)
            OutingScreen.RESULTS,OutingScreen.FEED -> show(OutingScreen.CONDITIONS)
            OutingScreen.PLACE -> { if (detailFromFavorites) show(null) else { show(state.value.reader.placeOrigin); refresh() } }
            OutingScreen.MEMORY -> if (state.value.reader.draft?.dirty == true) update { it.copy(dialog = "discardMemory") } else show(OutingScreen.PLACE)
            OutingScreen.PREVIEW -> show(OutingScreen.SAVED)
            OutingScreen.REVIEW -> { show(OutingScreen.FEED);refresh() }
            OutingScreen.SAVED -> show(null)
            null -> Unit
        }
    }
    private fun fetch(action:suspend ()->Unit, retry:()->Unit) {
        query?.cancel();update { it.copy(loading=true,error=null,message=null) }
        query=viewModelScope.launch { try { action() } catch(e:CancellationException) { throw e } catch(e:Exception) { fail(e,retry) }
            finally { if(isActive) update { it.copy(loading=false) } } }
    }
    fun search(favorites:Boolean=false) {
        if(!state.value.ready || state.value.busy) return
        if(!favorites && (!state.value.reader.conditions.valid || state.value.originInput != null)) { message("출발 위치와 이동 조건을 선택해주세요.");return }
        edit { it.copy(screen=OutingScreen.RESULTS,favoritesOnly=favorites) };update { it.copy(places=emptyList(),page=0) };recommend()
    }
    private fun recommend() {
        val reader=state.value.reader
        update { it.copy(places=emptyList()) }
        fetch({
            val places=if(reader.favoritesOnly) state.value.favorites.mapNotNull { repository.place(it) }
                else repository.recommend(reader.conditions,state.value.age,records.records(),today())
            update { state -> state.copy(places=places).let { it.copy(page=it.page.coerceAtMost(it.lastPage)) } }
        },::recommend)
    }
    fun openPlace(id:String,origin:OutingScreen=state.value.screen ?: OutingScreen.RESULTS, fromFavorites: Boolean = false) {
        detailFromFavorites = fromFavorites
        edit { it.copy(screen=OutingScreen.PLACE,selectedPlace=id,placeOrigin=origin) };update { it.copy(place=null) };place()
    }
    private fun place() { val id=state.value.reader.selectedPlace;fetch({ val result=repository.place(id);update { it.copy(place=result) } },::place) }
    private fun action(retry:()->Unit, block:suspend ()->Unit) {
        if(state.value.busy || !state.value.ready) return
        update { it.copy(busy=true,error=null,message=null) }
        viewModelScope.launch { try { block() } catch(e:CancellationException) { throw e } catch(e:Exception) { fail(e,retry) }
            finally { update { it.copy(busy=false) } } }
    }
    fun favorite() {
        val p=state.value.place ?: return
        val selected=p.id !in state.value.favorites
        favoriteStore?.let { it.set(ActivityType.OUTING, p.id, selected); return }
        action(::favorite) { val result=repository.favorite(p.id,selected);update { it.copy(favorites=result,message=if(selected) "가족 찜 목록에 담았어요." else "찜을 해제했어요.") } }
    }
    fun discardMemory() {
        if (state.value.dialog != "discardMemory" || state.value.busy) return
        action(::discardMemory) {
            val reader = state.value.reader
            val next = reader.copy(screen = OutingScreen.PLACE, drafts = reader.drafts - reader.selectedPlace)
            write(next)
            update { it.copy(reader = next, dialog = null) }
        }
    }
    fun beginMemory() {
        val p=state.value.place ?: return
        edit { r -> val draft=r.drafts[p.id]?.takeUnless { it.saved } ?: OutingDraft(placeId=p.id,visitedOn=today().toString())
            r.copy(screen=OutingScreen.MEMORY,drafts=r.drafts+(p.id to draft)) }
    }
    fun draft(change:(OutingDraft)->OutingDraft) = edit { r -> r.draft?.takeUnless { it.saved }?.let { r.copy(drafts=r.drafts+(r.selectedPlace to change(it))) } ?: r }
    fun saveMemory() {
        val reader=state.value.reader;val draft=reader.draft ?: return;val place=state.value.place ?: return
        draft.error(today())?.let { message(it);return }
        if(draft.saved) return
        action(::saveMemory) {
            // Persist the submission UUID before saving; retry/process recreation uses the same key.
            write(reader)
            val committed=records.save(ActivityRecord(draft.id,place.id,place.title,LocalDate.parse(draft.visitedOn).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli(),
                0,draft.reaction,draft.memo,draft.photoUri,family.userId,family.child.name,family.authorName,"나들이",
                placeId=place.id,visitedOn=draft.visitedOn,strollerExperience=draft.stroller))
            val stored=draft.copy(saved=true,visitedOn=committed.visitedOn,reaction=committed.reaction,
                memo=committed.memo,photoUri=committed.photoUri,stroller=committed.strollerExperience)
            val next=reader.copy(screen=OutingScreen.SAVED,drafts=reader.drafts+(place.id to stored))
            write(next);update { it.copy(reader=next) }
        }
    }
    fun openPreview() {
        val d=state.value.reader.draft?.takeIf { it.saved } ?: return
        edit { r -> r.copy(screen=OutingScreen.PREVIEW,previews=r.previews+(d.id to (r.previews[d.id] ?: OutingRules.preview(d,state.value.age)))) }
    }
    fun preview(change:(OutingPreview)->OutingPreview) = edit { r -> val id=r.draft?.id;val p=r.preview
        if(id==null || p==null) r else r.copy(previews=r.previews+(id to change(p))) }
    fun filter(change:(ReviewFilter)->ReviewFilter) { edit { it.copy(filter=change(it.filter)) };feed() }
    fun openFeed() { show(OutingScreen.FEED);feed() }
    private fun feed() { val filter=state.value.reader.filter;update { it.copy(reviews=emptyList()) };fetch({ val result=repository.feed(filter);update { it.copy(reviews=result) } },::feed) }
    fun openReview(id:String) { edit { it.copy(screen=OutingScreen.REVIEW,selectedReview=id) };update { it.copy(review=null) };review() }
    private fun review() { val id=state.value.reader.selectedReview;fetch({ val result=repository.review(id);update { it.copy(review=result) } },::review) }
    fun helpful() {
        val id=state.value.review?.id ?: return
        action(::helpful) { val r=state.value.reader;val next=r.copy(helpful=if(id in r.helpful) r.helpful-id else r.helpful+id)
            write(next);update { it.copy(reader=next,message="이 기기에서만 반영한 예시예요.") } }
    }
    fun report() { if(state.value.review!=null) update { it.copy(dialog="report") } }
    fun reportReason(value:String) = edit { it.copy(reportDrafts=it.reportDrafts+(it.selectedReview to value)) }
    fun submitReport() {
        val id=state.value.review?.id ?: return;val r=state.value.reader
        val reason=r.reportDrafts[id]?.takeIf { it in reportReasons } ?: return
        if(id in r.reports) { update { it.copy(dialog=null,message="이미 기기에 저장한 신고 예시예요. 실제 신고는 전송되지 않았어요.") };return }
        action(::submitReport) { val next=r.copy(reports=r.reports+(id to reason));write(next)
            update { it.copy(reader=next,dialog=null,message="신고 예시를 기기에 저장했어요. 실제 신고는 전송되지 않았어요.") } }
    }
    fun dismiss() { if(!state.value.busy) update { it.copy(dialog=null) } }
    fun message(value:String) { update { it.copy(message=value) } }
    private fun refresh() { when(state.value.screen) {
        OutingScreen.RESULTS -> recommend();OutingScreen.PLACE,OutingScreen.MEMORY,OutingScreen.SAVED,OutingScreen.PREVIEW -> place()
        OutingScreen.FEED -> feed();OutingScreen.REVIEW -> review();else -> Unit
    } }
    companion object { val reportReasons=listOf("개인정보가 담겨 있어요","광고·홍보예요","부적절한 내용이에요") }
}
