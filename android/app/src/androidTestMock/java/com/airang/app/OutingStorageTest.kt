package com.airang.app

import android.content.Context
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.data.*
import com.airang.app.domain.*
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.*
import org.junit.Assert.*
import java.util.UUID

class OutingStorageTest {
    private val context=InstrumentationRegistry.getInstrumentation().targetContext
    private val prefix="issue67_storage_${UUID.randomUUID()}"
    @After fun cleanup() { listOf(prefix,"${prefix}_other","${prefix}_records").forEach(context::deleteSharedPreferences) }
    @Test fun allDraftsFiltersPreviewsAndInteractionsRoundTripWithoutCrossFamilyLeak()=runBlocking {
        val d=OutingDraft(placeId="demo-museum",reaction="좋았어요",memo="가족 비공개",photoUri="content://family")
        val preview=OutingRules.preview(d,4).copy(body="공개용",photoUri="content://chosen",photoConfirmed=true)
        val r=OutingReader(screen=OutingScreen.PREVIEW,conditions=OutingConditions("demo-pyeongchang", 90, "무관", false, OutingTravelMode.CAR),selectedPlace=d.placeId,
            placeOrigin=OutingScreen.REVIEW,drafts=mapOf(d.placeId to d),previews=mapOf(d.id to preview),filter=ReviewFilter("3–4세","마포구"),
            selectedReview="sample",favoritesOnly=true,helpful=setOf("sample"),reports=mapOf("sample" to "광고·홍보예요"),reportDrafts=mapOf("another" to "개인정보가 담겨 있어요"))
        val all=OutingLibrary(setOf(d.placeId),mapOf("me" to r,"other" to OutingReader()))
        LocalOutingStorage(context,prefix).write(all)
        assertEquals(all,LocalOutingStorage(context,prefix).read());assertEquals(OutingLibrary(),LocalOutingStorage(context,"${prefix}_other").read())
        val raw=context.getSharedPreferences(prefix,Context.MODE_PRIVATE).getString("outings",null)!!
        val stored=JSONObject(raw).getJSONObject("readers").getJSONObject("me").getJSONObject("previews").getJSONObject(d.id)
        assertFalse(stored.has("childId"));assertFalse(stored.has("authorId"));assertFalse(stored.toString().contains("가족 비공개"));assertFalse(stored.toString().contains("content://family"))
    }
    @Test fun oldStationSelectionMigratesWithItsPreviousTransitLimit() = runBlocking {
        val storage = LocalOutingStorage(context, prefix)
        storage.write(OutingLibrary(readers = mapOf("me" to OutingReader())))
        val prefs = context.getSharedPreferences(prefix, Context.MODE_PRIVATE)
        val legacy = JSONObject(prefs.getString("outings", null)!!)
        val conditions = legacy.getJSONObject("readers").getJSONObject("me").getJSONObject("conditions")
        conditions.remove("originId")
        conditions.remove("mode")
        conditions.put("station", "강남역").put("minutes", 90)
        prefs.edit().putString("outings", legacy.toString()).commit()
        val restored = storage.read().readers.getValue("me").conditions
        assertEquals("demo-gangnam", restored.originId)
        assertEquals(OutingTravelMode.TRANSIT, restored.mode)
        assertEquals(90, restored.minutes)
    }
    @Test fun corruptStoreIsNotOverwrittenAndForeignMemberDataSurvivesUpdates()=runBlocking {
        val prefs=context.getSharedPreferences(prefix,Context.MODE_PRIVATE);prefs.edit().putString("outings","bad-json").commit()
        val repo=MockOutingRepository(LocalOutingStorage(context,prefix),"me",0)
        assertTrue(runCatching { repo.saveReader(OutingReader()) }.isFailure);assertEquals("bad-json",prefs.getString("outings",null))
        LocalOutingStorage(context,prefix).write(OutingLibrary(readers=mapOf("other" to OutingReader(selectedPlace="other-only"))))
        repo.saveReader(OutingReader(selectedPlace="mine"));assertEquals("other-only",repo.load().readers.getValue("other").selectedPlace)
    }
    @Test fun existingPlayRecordsMigrateAndOutingMetadataPersists()=runBlocking {
        val name="${prefix}_records";val storage=LocalRecordStorage(context,name)
        val old=ActivityRecord("old","cups","놀이",1000,60,"즐거워요","")
        storage.write(listOf(old));val prefs=context.getSharedPreferences(name,Context.MODE_PRIVATE)
        val array=JSONArray(prefs.getString("records",null));array.getJSONObject(0).apply { remove("placeId");remove("visitedOn");remove("strollerExperience") }
        prefs.edit().putString("records",array.toString()).commit();assertEquals(listOf(old),storage.read())
        val visit=old.copy(id="visit",kind="나들이",durationSeconds=0,placeId="demo-museum",visitedOn="2026-11-12",strollerExperience="편했어요")
        storage.write(listOf(old,visit));assertEquals(listOf(old,visit),LocalRecordStorage(context,name).read())
    }
}
