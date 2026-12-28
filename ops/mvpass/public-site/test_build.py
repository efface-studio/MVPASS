"""Check release overlap without calling Cloudflare or starting a web server."""
import json
import tempfile
import unittest
from pathlib import Path

from build import retain_previous


class PreviousReleaseTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.previous = self.root / "previous"
        self.current = self.root / "current"
        self.current.mkdir()
        self.static = Path("assets/_next/static")
        self.chunks = self.previous / self.static / "chunks"
        self.chunks.mkdir(parents=True)
        self.page = "app/page-1234567890abcdef.js"
        (self.chunks / "app").mkdir()
        self.set_page(self.page)

    def set_page(self, name):
        html = f'<script src="/_next/static/chunks/{name}"></script>'
        (self.previous / "pages.json").write_text(json.dumps({"/": {"html": html}}))

    def test_previous_public_dependencies_expire_after_one_release(self):
        lazy = "62.4242424242424242.js"
        for name in (self.page, lazy, "debug.map", "local.env", "app/unreferenced-1234567890abcdef.js"):
            (self.chunks / name).write_text(name)
        retain_previous(self.previous, self.current)
        files = json.loads((self.current / "retained.json").read_text())
        self.assertCountEqual(files, ["chunks/" + self.page, "chunks/" + lazy])
        for name in (self.page, lazy):
            self.assertEqual((self.current / self.static / "chunks" / name).read_text(), name)
        (self.current / "pages.json").write_text("{}")
        following = self.root / "following"
        following.mkdir()
        retain_previous(self.current, following)
        self.assertEqual(json.loads((following / "retained.json").read_text()), [])

    def test_existing_files_are_not_replaced(self):
        dest = self.current / self.static / "chunks" / self.page
        dest.parent.mkdir(parents=True)
        dest.write_text("current")
        (self.chunks / self.page).write_text("previous")
        with self.assertRaisesRegex(RuntimeError, "Conflicting"):
            retain_previous(self.previous, self.current)
        self.assertEqual(dest.read_text(), "current")

    def test_symlink_and_parent_paths_are_rejected(self):
        (self.chunks / self.page).symlink_to(self.previous / "pages.json")
        with self.assertRaisesRegex(RuntimeError, "Invalid"):
            retain_previous(self.previous, self.current)
        self.set_page("../" + self.page)
        with self.assertRaisesRegex(RuntimeError, "Invalid"):
            retain_previous(self.previous, self.current)
