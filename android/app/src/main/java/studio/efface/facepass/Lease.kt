package studio.efface.facepass

import kotlin.math.abs

// A lease must be anchored by a fresh authenticated response after every process restart.
data class Lease(val issued: Long, val uptime: Long, val until: Long, val offlineUntil: Long) {
    fun now(wall: Long, monotonic: Long, online: Boolean): Long {
        if (monotonic < uptime) throw Retry("expired")
        val projected = issued + (monotonic-uptime)/1000
        if (abs(projected-wall) > 30 || projected >= until || (!online && projected >= offlineUntil))
            throw Retry("expired")
        return projected
    }
}
