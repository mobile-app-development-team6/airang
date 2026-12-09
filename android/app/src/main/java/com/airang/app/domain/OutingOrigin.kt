package com.airang.app.domain

/** A specific starting point chosen from the search results. */
internal data class OutingOrigin(val id: String, val name: String, val address: String)

enum class OutingTravelMode(val wire: String, val label: String) {
    TRANSIT("transit", "대중교통"),
    CAR("car", "자동차"),
    WALK("walk", "도보"),
}
