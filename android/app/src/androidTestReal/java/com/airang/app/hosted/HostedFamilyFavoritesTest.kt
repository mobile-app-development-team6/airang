package com.airang.app.hosted

import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class HostedFamilyFavoritesTest {
    @Test fun membersShareFamilyPlaceFavoritesAcrossSessionsAndKeepPersonalFavoritesSeparate() = runBlocking {
        val favorites = mutableSetOf<String>()
        val paths = mutableListOf<String>()
        val transport = Transport { method, path, _, bearer ->
            requireNotNull(bearer)
            paths += "$method $path"
            val key = if (path.startsWith("users/me/")) "$bearer/$path" else path
            when (method) {
                "GET" -> json("contentId" to "place", "favorite" to (key in favorites)).toString()
                "PUT" -> { favorites.add(key); "" }
                "DELETE" -> { favorites.remove(key); "" }
                else -> error("Unexpected method $method")
            }
        }
        fun service(user: String, family: String? = null): MyServices {
            val tokens = MemorySessions().apply { save(Tokens(user, "refresh", Long.MAX_VALUE)) }
            return MyServices(HostedApi(transport, tokens), { action -> runBlocking { action() } }, family)
        }

        val owner = service("owner", "family-a")
        val member = service("member", "family-a")
        owner.toggle("place", true)
        member.check("place")
        assertEquals(true, member.saved["place"])
        val otherFamily = service("member", "family-b")
        otherFamily.check("place")
        assertEquals(false, otherFamily.saved["place"])
        val personal = service("member")
        personal.check("place")
        assertEquals(false, personal.saved["place"])
        personal.toggle("place", true)
        member.toggle("place", false)
        owner.check("place")
        assertEquals(false, owner.saved["place"])
        val signedInAgain = service("member")
        signedInAgain.check("place")
        assertEquals(true, signedInAgain.saved["place"])
        val ownerPersonal = service("owner")
        ownerPersonal.check("place")
        assertEquals(false, ownerPersonal.saved["place"])
        assertEquals(setOf("GET families/family-a/favorite-places/place", "GET families/family-b/favorite-places/place",
            "GET users/me/favorites/place"), paths.filter { it.startsWith("GET") }.toSet())
    }
}
