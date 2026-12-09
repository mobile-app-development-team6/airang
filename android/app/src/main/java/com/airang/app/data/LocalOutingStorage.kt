package com.airang.app.data

import android.content.Context
import com.airang.app.domain.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/** Family favorites are shared, while drafts, previews and interactions are scoped to each member. */
class LocalOutingStorage(context:Context, name:String) : OutingStorage {
    private val prefs=context.getSharedPreferences(name,Context.MODE_PRIVATE)
    override suspend fun read():OutingLibrary = withContext(Dispatchers.IO) {
        val raw=prefs.getString("outings",null) ?: return@withContext OutingLibrary()
        val o=JSONObject(raw)
        // A corrupt store must fail closed, never overwrite a family with empty data.
        check(o.getInt("version")==1) { "저장된 나들이 형식을 확인할 수 없어요." }
        OutingLibrary(o.getJSONArray("favorites").strings().toSet(),o.getJSONObject("readers").objects { r ->
            val c=r.getJSONObject("conditions");val f=r.getJSONObject("filter")
            OutingReader(r.optString("screen").takeIf { it.isNotEmpty() }?.let(OutingScreen::valueOf),
                OutingConditions(
                    originId = if (c.has("originId")) c.getString("originId") else
                        OutingConditions.demoOrigins.find { it.name == c.getString("station") }?.id.orEmpty(),
                    minutes = c.getInt("minutes"), space = c.getString("space"), stroller = c.getBoolean("stroller"),
                    mode = OutingTravelMode.entries.find { it.wire == c.optString("mode") } ?: OutingTravelMode.TRANSIT,
                ),
                r.getString("selectedPlace"),OutingScreen.valueOf(r.getString("placeOrigin")),
                r.getJSONObject("drafts").objects { d -> OutingDraft(d.getString("id"),d.getString("placeId"),d.getString("visitedOn"),
                    d.getString("reaction"),d.getString("memo"),d.getString("stroller"),d.getString("photoUri"),d.getBoolean("saved"), d.optString("initialDay", d.getString("visitedOn"))) },
                r.getJSONObject("previews").objects { p -> OutingPreview(p.getString("placeId"),p.getString("reaction"),p.getString("ageBand"),
                    p.getString("nickname"),p.getString("neighborhood"),p.getString("body"),p.getString("photoUri"),p.getBoolean("photoConfirmed")) },
                ReviewFilter(f.getString("ageBand"),f.getString("neighborhood")),r.getString("selectedReview"),r.getBoolean("favoritesOnly"),
                r.getJSONArray("helpful").strings().toSet(),r.getJSONObject("reports").stringMap(),r.getJSONObject("reportDrafts").stringMap())
        })
    }
    override suspend fun write(library:OutingLibrary):Unit = withContext(Dispatchers.IO) {
        val readers=JSONObject()
        library.readers.forEach { (id,r) -> readers.put(id,JSONObject().apply {
            put("screen",r.screen?.name ?: "");put("selectedPlace",r.selectedPlace);put("placeOrigin",r.placeOrigin.name)
            put("conditions",JSONObject().apply { put("originId",r.conditions.originId);put("mode",r.conditions.mode.wire);put("minutes",r.conditions.minutes);put("space",r.conditions.space);put("stroller",r.conditions.stroller) })
            put("filter",JSONObject().apply { put("ageBand",r.filter.ageBand);put("neighborhood",r.filter.neighborhood) })
            put("selectedReview",r.selectedReview);put("favoritesOnly",r.favoritesOnly);put("helpful",JSONArray(r.helpful.toList()))
            put("reports",JSONObject(r.reports));put("reportDrafts",JSONObject(r.reportDrafts))
            put("drafts",JSONObject().apply { r.drafts.forEach { (key,d) -> put(key,JSONObject().apply {
                put("id",d.id);put("placeId",d.placeId);put("visitedOn",d.visitedOn);put("reaction",d.reaction);put("memo",d.memo)
                put("stroller",d.stroller);put("photoUri",d.photoUri);put("saved",d.saved);put("initialDay",d.initialDay)
            }) } })
            put("previews",JSONObject().apply { r.previews.forEach { (key,p) -> put(key,JSONObject().apply {
                put("placeId",p.placeId);put("reaction",p.reaction);put("ageBand",p.ageBand);put("nickname",p.nickname)
                put("neighborhood",p.neighborhood);put("body",p.body);put("photoUri",p.photoUri);put("photoConfirmed",p.photoConfirmed)
            }) } })
        }) }
        val result=JSONObject().put("version",1).put("favorites",JSONArray(library.favorites.toList())).put("readers",readers)
        check(prefs.edit().putString("outings",result.toString()).commit()) { "기기에 저장하지 못했어요. 저장 공간을 확인해주세요." }
    }
}
private fun JSONArray.strings()=List(length()) { getString(it) }
private fun <T> JSONObject.objects(read:(JSONObject)->T):Map<String,T> = keys().asSequence().associateWith { read(getJSONObject(it)) }
private fun JSONObject.stringMap():Map<String,String> = keys().asSequence().associateWith { getString(it) }
