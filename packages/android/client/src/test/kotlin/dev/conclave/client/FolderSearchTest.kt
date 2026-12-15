package dev.conclave.client

import dev.conclave.client.logic.Panel
import dev.conclave.client.model.Project
import dev.conclave.client.model.ProjectLocation
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The folder picker's search, project lookup and New folder names (web FolderPicker.tsx). */
class FolderSearchTest {
    private val home = "/home/me"
    private val widgets = Project("p1", "Widgets", locations = listOf(ProjectLocation(device = "mac", path = "/home/me/work/widgets")))
    private val api = Project("p2", "API", locations = listOf(ProjectLocation(device = "mac", path = "/home/me/work/widgets/api"), ProjectLocation(device = "pc", path = "/srv/api")))

    @Test
    fun `search matches every word over recent and project folders once`() {
        val recent = listOf(Panel.FolderRow("~/code/conclave", "conclave", "~/code/conclave"), Panel.FolderRow("~/work/widgets", "widgets", "~/work/widgets"))
        val all = Panel.searchFolders(recent, listOf(widgets, api), "mac", home, "")
        assertEquals(listOf("~/code/conclave", "~/work/widgets", "~/work/widgets/api"), all.map { it.path })
        assertEquals(listOf("API"), Panel.searchFolders(recent, listOf(widgets, api), "mac", home, "widgets API").map { it.name })
        assertTrue(Panel.searchFolders(recent, listOf(widgets, api), "mac", home, "nothing").isEmpty())
    }

    @Test
    fun `the deepest project holds a folder`() {
        assertEquals("p2", Panel.projectOf(listOf(widgets, api), "mac", "/home/me/work/widgets/api/src")?.id)
        assertEquals("p1", Panel.projectOf(listOf(widgets, api), "mac", "/home/me/work/widgets")?.id)
        assertNull(Panel.projectOf(listOf(widgets, api), "mac", "/home/me/work/widgets2"))
        assertNull(Panel.projectOf(listOf(widgets, api), "pc", "/home/me/work/widgets"))
    }

    @Test
    fun `new folder names`() {
        assertTrue(Panel.folderNameOk("notes"))
        assertFalse(Panel.folderNameOk(" "))
        assertFalse(Panel.folderNameOk(".."))
        assertFalse(Panel.folderNameOk("a/b"))
    }
}
