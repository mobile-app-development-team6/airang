package com.airang.app.hosted
import android.net.Uri
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
class HostedPlaceAreasTest {
 @Test fun regionFiltersResetAndPaginationKeepsTheOriginalSelection() = runBlocking {
  val paths=mutableListOf<String>()
  val transport=Transport{_,path,_,_->paths+=path;if(path=="places/areas") "{\"items\":[{\"district\":\"동작구\",\"placeCount\":2,\"unassignedNeighborhoodCount\":1,\"neighborhoods\":[{\"name\":\"상도동\",\"placeCount\":1}]}],\"unassignedDistrictCount\":0}" else "{\"items\":[],\"nextCursor\":\"11111111-1111-4111-8111-111111111111\"}"}
  val store=MemorySessions().apply{save(Tokens("a","r",Long.MAX_VALUE))};val api=HostedApi(transport,store)
  val run:(suspend()->Unit)->Unit={runBlocking{it()}}
  val family=FamilyDetails(Family("f","가족",true),emptyList(),emptyList(),emptyList(),null)
  val f=FamilyWorkspace(InstrumentationRegistry.getInstrumentation().targetContext,family,"u",api,MyServices(api,run),run){}
  val o=f.outings;o.search(false);o.area("동작구");o.neighborhood("상도동");o.search(false,true)
  assertEquals("places/areas",paths.first());assertTrue(paths.last().contains("district=${Uri.encode("동작구")}"));assertTrue(paths.last().contains("neighborhood=${Uri.encode("상도동")}"));assertTrue(paths.last().contains("cursor="))
  o.resetArea();assertEquals("places?limit=20",paths.last());assertEquals("",o.neighborhood);assertEquals("",o.district)
 }
}
