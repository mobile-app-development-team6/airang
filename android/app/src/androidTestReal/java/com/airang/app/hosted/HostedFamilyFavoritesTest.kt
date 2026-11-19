package com.airang.app.hosted
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
class HostedFamilyFavoritesTest {
 @Test fun familyAndPersonalFavoriteRoutesStaySeparate() = runBlocking {
  val paths=mutableListOf<String>()
  val transport=Transport{method,path,_,_-> paths+=path; if(method=="GET") "{\"items\":[],\"nextCursor\":null}" else "" }
  val store=MemorySessions().apply{save(Tokens("a","r",Long.MAX_VALUE))}
  val api=HostedApi(transport,store)
  val run:(suspend()->Unit)->Unit={runBlocking{it()}}
  val personal=MyServices(api,run);val family=MyServices(api,run,"family-a")
  personal.list();family.list();family.toggle("place",true);personal.toggle("place",true);family.toggle("place",false)
  assertEquals(listOf("users/me/favorites?limit=50","families/family-a/favorite-places?limit=50","families/family-a/favorite-places/place","users/me/favorites/place","families/family-a/favorite-places/place"),paths)
  assertTrue(personal.saved["place"]==true);assertTrue(family.saved["place"]==false)
 }
}
