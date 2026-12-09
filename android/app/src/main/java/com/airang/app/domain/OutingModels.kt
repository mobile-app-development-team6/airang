package com.airang.app.domain

import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID

enum class OutingScreen(val specId: String, val title: String, val nodeId: String) {
    CONDITIONS("OT-01", "나들이 조건", "159:1445"), RESULTS("OT-02", "나들이 추천", "159:1524"),
    PLACE("OT-03", "장소 상세", "159:1665"), MEMORY("OT-04", "나들이 기억 남기기", "159:1746"),
    SAVED("SH-01", "나들이 공유 선택", "160:1580"), PREVIEW("SH-02", "공유 전 확인", "160:1665"),
    FEED("CM-01", "부모들의 나들이", "160:1751"), REVIEW("CM-02", "나들이 후기 상세", "160:1871")
}

data class OutingConditions(
    val originId: String = "",
    val minutes: Int = 60,
    val space: String = "실내",
    val stroller: Boolean = true,
    val mode: OutingTravelMode = OutingTravelMode.TRANSIT,
) {
    internal val origin get() = demoOrigins.find { it.id == originId }
    val valid get() = origin != null && minutes in listOf(30, 60, 90) && space in listOf("실내", "실외", "무관")
    val summary get() = "${origin?.name.orEmpty()} · ${mode.label} ${travelLimitLabel(minutes)} 이내 · $space" + if (stroller) " · 유모차" else ""

    companion object {
        internal val demoOrigins = listOf(
            OutingOrigin("demo-sangdo", "상도역", "서울 동작구"),
            OutingOrigin("demo-seoul", "서울역", "서울 용산구"),
            OutingOrigin("demo-gangnam", "강남역", "서울 강남구"),
            OutingOrigin("demo-pyeongchang", "평창군청", "강원특별자치도 평창군 평창읍"),
        )
    }
}

data class OutingPlace(val id: String, val title: String, val type: String, val description: String,
    val minAge: Int, val maxAge: Int, val space: String, val stroller: Boolean?, val travel: Map<String, Map<OutingTravelMode, Int>>,
    val stayMinutes: Int, val neighborhood: String, val address: String? = null, val fee: String? = null,
    val hours: String? = null, val sourceUrl: String? = null, val checkedOn: String? = null,
    val source: String = "AIRANG 창작 예시 · 실제 장소가 아니에요", val developmentOnly: Boolean = true) {
    fun travelMinutes(conditions: OutingConditions) = travel[conditions.originId]?.get(conditions.mode)
    val icon get() = if (type == "도서관") "book" else "pin"
    val rowAsset get() = if (icon == "book") "story_book_40" else "outing_pin_40"
}

data class OutingDraft(val id: String = UUID.randomUUID().toString(), val placeId: String,
    val visitedOn: String = LocalDate.now().toString(), val reaction: String = "", val memo: String = "",
    val stroller: String = "해당 없음", val photoUri: String = "", val saved: Boolean = false,
    val initialDay: String = visitedOn) {
    val dirty get() = !saved && (visitedOn != initialDay || reaction.isNotEmpty() || memo.isNotEmpty() || photoUri.isNotEmpty() || stroller != "해당 없음")
    fun error(today: LocalDate = LocalDate.now()): String? = when {
        runCatching { LocalDate.parse(visitedOn) }.getOrNull() == null -> "방문일을 YYYY-MM-DD 형식으로 입력해주세요."
        LocalDate.parse(visitedOn) > today -> "실제로 다녀온 날을 선택해주세요. 미래 날짜는 저장할 수 없어요."
        reaction !in reactions -> "우리 가족에게 어땠는지 고르면 저장할 수 있어요."
        memo.length > 200 -> "메모는 200자까지 남길 수 있어요."
        stroller !in strollerExperiences -> "유모차 경험을 확인해주세요."
        else -> null
    }
    companion object {
        val reactions = listOf("좋았어요", "괜찮아요", "아쉬워요")
        val strollerExperiences = listOf("편했어요", "불편했어요", "해당 없음")
    }
}

/** Explicit public allowlist. No family/child identifiers, birth, relationship, private memo or inherited photo. */
data class OutingPreview(val placeId: String, val reaction: String, val ageBand: String,
    val nickname: String = "나들이친구", val neighborhood: String = "동작구", val body: String = "",
    val photoUri: String = "", val photoConfirmed: Boolean = false)

data class ReviewFilter(val ageBand: String = "전체", val neighborhood: String = "전체")
data class OutingReview(val id: String, val placeId: String, val nickname: String, val neighborhood: String,
    val age: Int, val reaction: String, val body: String, val helpful: Int, val visible: Boolean = true)

data class OutingReader(val screen: OutingScreen? = null, val conditions: OutingConditions = OutingConditions(),
    val selectedPlace: String = "", val placeOrigin: OutingScreen = OutingScreen.RESULTS,
    val drafts: Map<String,OutingDraft> = emptyMap(), val previews: Map<String,OutingPreview> = emptyMap(),
    val filter: ReviewFilter = ReviewFilter(), val selectedReview: String = "", val favoritesOnly: Boolean = false,
    val helpful: Set<String> = emptySet(), val reports: Map<String,String> = emptyMap(),
    val reportDrafts: Map<String,String> = emptyMap()) {
    val draft get() = drafts[selectedPlace]
    val preview get() = draft?.let { previews[it.id] }
}
data class OutingLibrary(val favorites: Set<String> = emptySet(), val readers: Map<String,OutingReader> = emptyMap())

object OutingRules {
    fun preview(draft: OutingDraft, age: Int) = OutingPreview(draft.placeId,draft.reaction,when(age) { in 0..2 -> "2세 이하"; in 3..4 -> "3–4세"; else -> "5–6세" })
    fun rank(places: List<OutingPlace>, c: OutingConditions, age: Int, records: List<ActivityRecord>, today: LocalDate): List<OutingPlace> {
        val start = today.minusDays(55).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
        val end = today.plusDays(1).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
        val recent = records.filter { it.kind == "나들이" && it.createdAt in start until end }
        val ranked = places.filter { age in it.minAge..it.maxAge && ((it.travelMinutes(c) ?: Int.MAX_VALUE) <= c.minutes) &&
            (c.space == "무관" || it.space == c.space) && (!c.stroller || it.stroller == true) }
            .sortedBy { p -> recent.filter { it.placeId == p.id }.sumOf { 10 + if(it.reaction == "아쉬워요") 10 else 0 } }
        val diverse = ranked.distinctBy { it.type }.take(3)
        return diverse + ranked.filterNot { it in diverse }
    }
}

/** Fictional, versioned fixture only; none of the travel/age values are verified travel advice. */
object DemoOutingCatalog {
    val all: List<OutingPlace> = buildList {
        fun exampleTimes(minutes: Int) = mapOf(
            OutingTravelMode.TRANSIT to minutes,
            OutingTravelMode.CAR to minutes - 8,
            OutingTravelMode.WALK to minutes + 20,
        )
        fun place(id:String,title:String,type:String,minutes:Int,stay:Int,space:String="실내",stroller:Boolean=true,minAge:Int=2,area:String="동작구") =
            OutingPlace(id,title,type,"작은 발견이 가득한 ${space} 나들이",minAge,6,space,stroller,
                if (area == "평창군") mapOf("demo-pyeongchang" to exampleTimes(minutes))
                else mapOf("demo-sangdo" to exampleTimes(minutes), "demo-seoul" to exampleTimes(minutes + 10),
                    "demo-gangnam" to exampleTimes(minutes + 20)), stay, area)
        add(place("demo-museum","도담 어린이박물관","박물관",40,90,minAge=3))
        add(place("demo-playground","새싹 실내놀이터","놀이터",25,60))
        add(place("demo-library","달빛 그림책도서관","도서관",35,60))
        val types=listOf("박물관","놀이터","도서관","공원","숲길","체험관")
        val names=listOf("노을","별빛","푸른","햇살","초록")
        repeat(27) { i -> val type=types[i%types.size];add(place("demo-place-$i","${names[i/6]} $type",type,
            20+(i%7)*10,60+(i%3)*30,if(type in listOf("공원","숲길")) "실외" else "실내",i%5!=0,
            if(i%4==0) 3 else 2,if(i%2==0) "마포구" else "강남구")) }
        add(place("demo-pyeongchang-museum", "평창 작은 박물관", "박물관", 33, 60, area = "평창군"))
        add(place("demo-pyeongchang-library", "들꽃 그림책방", "도서관", 24, 60, area = "평창군"))
        add(place("demo-pyeongchang-park", "강가 산책공원", "공원", 18, 60, space = "실외", area = "평창군"))
    }
    val reviews = listOf(
        OutingReview("demo-review-1","demo-museum","산책좋아","동작구",4,"좋았어요","체험 전시가 많아 시간이 금방 갔어요.\n입구에 유모차 보관 공간이 있어 편했어요.\n붐비기 전 오전 시간에 가보세요.",12),
        OutingReview("demo-review-2","demo-library","책읽는저녁","동작구",5,"좋았어요","조용히 책 읽기 좋은 주말이었어요.",8),
        OutingReview("demo-review-3","demo-playground","초록산책","마포구",3,"괜찮아요","천천히 둘러보며 함께 놀았어요.",3),
        OutingReview("demo-hidden","demo-museum","숨김 예시","강남구",4,"괜찮아요","숨김 상태",0,visible=false)
    )
}

/** The travel limit as the picker names it, so the conditions and the result header read the same. */
fun travelLimitLabel(minutes: Int) = if (minutes == 60) "1시간" else "${minutes}분"

/** A place at the starting point comes back as 0 minutes; "약 0분" would read like a missing value. */
fun travelTimeLabel(mode: String, minutes: Int) = if (minutes <= 0) "출발지 바로 근처" else "$mode 약 ${minutes}분"
