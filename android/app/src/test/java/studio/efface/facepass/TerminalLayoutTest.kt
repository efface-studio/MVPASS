package studio.efface.facepass

import org.junit.Assert.*
import org.junit.Test

class TerminalLayoutTest {
    @Test fun tabletsUseAvailableWidthEvenAbove770dpHeight() {
        for (width in listOf(960,1024,1280,1600)) {
            val window = TerminalLayout(width,width * 3 / 4)
            assertTrue(window.landscape)
            assertTrue(window.split)
            assertTrue(window.contentWidth in 896..1120)
            assertEquals(width, window.contentWidth + 2 * window.sideInset)
            assertEquals(4,window.shortcutColumns(4,false))
            assertEquals(3,window.shortcutColumns(5,false))
            assertEquals(3,window.shortcutColumns(6,false))
        }
    }

    @Test fun keepSinglePaneInPortraitOrSmallWindows() {
        for ((w,h) in listOf(800 to 1280,900 to 900,920 to 630,960 to 430,360 to 800)) {
            assertFalse(TerminalLayout(w,h).split)
        }
        assertEquals(700,TerminalLayout(800,1280).contentWidth)
        assertEquals(2,TerminalLayout(960,600).shortcutColumns(4,true))
    }
}
