package com.airang.app.domain

/** A station on one line, identified by the source that supplied the search result. */
internal data class OutingStation(val id: String, val name: String, val line: String)
