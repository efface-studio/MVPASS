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

    @Test fun landscapeRowsKeepAllEnabledServicesAndAlignBothGroups() {
        val window = TerminalLayout(1280,728)
        for (count in 0..6) for (desk in listOf(emptyList(),listOf(7,8))) {
            val services = (1..count).toList()
            val rows = window.serviceRows(services,desk)
            assertEquals(services + desk,rows.flatten())
            if (desk.isNotEmpty()) assertEquals(desk,rows.last())
            if (rows.isEmpty()) continue
            for (methods in 1..3) for (available in listOf(170,406,422,610)) {
                fun span(n: Int, m: Int): Int {
                    val height = window.menuRowHeight(n,m,available)
                    assertTrue(height >= 76)
                    return n * (height + 12) - 12
                }
                assertTrue(kotlin.math.abs(span(methods,rows.size)-span(rows.size,methods)) < 4)
            }
        }
    }

    @Test fun centerOnlyLandscapeFaceAuthentication() {
        for (window in listOf(TerminalLayout(1280,728),TerminalLayout(960,600),TerminalLayout(850,540))) {
            assertTrue(window.centerPreview(face=true,enrolling=false))
            assertFalse(window.centerPreview(face=true,enrolling=true))
            assertFalse(window.centerPreview(face=false,enrolling=false))
        }
        assertFalse(TerminalLayout(800,1280).centerPreview(face=true,enrolling=false))
    }

    @Test fun captureAndKeyboardHaveSeparateSpaceInWideWindows() {
        for (width in listOf(960,1024,1100,1280,1366,1600)) {
            val window = TerminalLayout(width,600)
            assertTrue(width - window.dockWidth - 40 >= 320)
            assertTrue(window.dockWidth - 44 - 9*(if (width < 1100) 4 else 8) >= 480)
            assertTrue(width * (1f - window.cameraShare) in 303f..421f)
            assertTrue(width * window.cameraShare - 40 >= 600)
        }
    }

    @Test fun keepSinglePaneInPortraitOrSmallWindows() {
        for ((w,h) in listOf(800 to 1280,900 to 900,920 to 630,960 to 430,360 to 800)) {
            assertFalse(TerminalLayout(w,h).split)
            assertEquals(0,TerminalLayout(w,h).dockWidth)
        }
        assertEquals(700,TerminalLayout(800,1280).contentWidth)
        assertEquals(2,TerminalLayout(960,600).shortcutColumns(4,true))
    }
}
