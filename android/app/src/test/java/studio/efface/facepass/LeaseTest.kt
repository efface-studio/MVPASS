package studio.efface.facepass

import org.junit.Assert.*
import org.junit.Test

class LeaseTest {
    private val lease = Lease(1000,5000,1120,1060)

    @Test fun expiryIsExclusiveAndCannotBeExtendedByClockChanges() {
        assertEquals(1059L,lease.now(1059,64000,false))
        assertThrows(Retry::class.java) { lease.now(1060,65000,false) }
        assertThrows(Retry::class.java) { lease.now(960,64000,true) }
        assertThrows(Retry::class.java) { lease.now(1000,4000,false) }
        assertThrows(Retry::class.java) { lease.now(1120,125000,true) }
        assertThrows(Retry::class.java) { lease.copy(offlineUntil = 1000).now(1000,5000,false) }
    }
}
