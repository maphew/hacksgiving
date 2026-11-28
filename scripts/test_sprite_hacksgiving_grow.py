#!/usr/bin/env python3
"""Unit tests for scripts/sprite-hacksgiving-grow.py."""
from __future__ import annotations

import base64
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
SCRIPT_PATH = ROOT / "scripts" / "sprite-hacksgiving-grow.py"


def load_module():
    spec = importlib.util.spec_from_file_location("sprite_hacksgiving_grow", SCRIPT_PATH)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class TestSpriteHacksgivingGrow(unittest.TestCase):
    def setUp(self):
        self.mod = load_module()

    def test_audit_readme_flags_broken_portrait_and_accepts_tracked_docs(self):
        broken_md = (
            '<img src="assets/Seeps%20Boggin%20in%20a%20wider%20swamp%20frame.png" alt="Seeps">\n'
            "[Quest](docs/Repeatable-quest-lab.md)\n"
            "[Audit](docs/audit-hook.md)\n"
        )
        broken = self.mod.audit_readme(broken_md)
        self.assertFalse(broken["ok"])
        self.assertEqual(
            [item["raw"] for item in broken["brokenImages"]],
            ["assets/Seeps%20Boggin%20in%20a%20wider%20swamp%20frame.png"],
        )
        self.assertEqual(broken["brokenLinks"], [])

        current_readme = (ROOT / "README.md").read_text(encoding="utf-8")
        result = self.mod.audit_readme(current_readme)
        self.assertTrue(result["ok"], f"Live README.md has broken refs: {result}")
        self.assertEqual(result["brokenImages"], [])
        self.assertEqual(result["brokenLinks"], [])
        self.assertGreaterEqual(result["checkedCount"], 8)

    def test_fetch_live_readme_skips_issues_unless_requested(self):
        calls: list[str] = []
        payload = base64.b64encode(b"# Seeps\n").decode("ascii")

        def fake_get(path: str):
            calls.append(path)
            if path.endswith("/README.md"):
                return {"content": payload, "sha": "abc123"}
            if path.endswith("/issues"):
                return [{"number": 1}, {"number": 2, "pull_request": {}}]
            raise AssertionError(f"unexpected path: {path}")

        with mock.patch.object(self.mod, "connector_get", side_effect=fake_get):
            text, sha, open_issues = self.mod.fetch_live_readme()
            self.assertEqual((text, sha, open_issues), ("# Seeps\n", "abc123", 0))
            self.assertEqual(calls, [f"/repos/{self.mod.REPO}/contents/README.md"])

            calls.clear()
            text, sha, open_issues = self.mod.fetch_live_readme(include_issues=True)
            self.assertEqual((text, sha, open_issues), ("# Seeps\n", "abc123", 1))
            self.assertEqual(
                calls,
                [f"/repos/{self.mod.REPO}/contents/README.md", f"/repos/{self.mod.REPO}/issues"],
            )

    def test_cmd_grow_uses_live_readme_and_records_real_sha(self):
        broken_md = (
            "# Seeps\n"
            '<img src="assets/Seeps%20Boggin%20in%20a%20wider%20swamp%20frame.png" alt="Seeps">\n'
        )
        captured_desc: list[str] = []

        def fake_ensure(title: str, description: str):
            captured_desc.append(description)
            return {"id": "seeps-42", "status": "open", "title": title, "reused": False}

        with tempfile.TemporaryDirectory() as tmp:
            workspace = Path(tmp) / "workspace"
            workspace.mkdir()
            # Pre-seed a stale README.orig.md to verify cmd_grow ignores cached text.
            (workspace / "README.orig.md").write_text("# Stale cached README\n", encoding="utf-8")

            out = io.StringIO()
            with (
                mock.patch.object(self.mod, "WORKSPACE", workspace),
                mock.patch.object(self.mod, "fetch_live_readme", return_value=(broken_md, "deadbeef40", 0)),
                mock.patch.object(self.mod, "ensure_bead", side_effect=fake_ensure),
                contextlib.redirect_stdout(out),
            ):
                rc = self.mod.cmd_grow(require_fix=True)

            self.assertEqual(rc, 0)
            data = json.loads(out.getvalue())
            self.assertEqual(data["status"], "fixed")
            self.assertEqual(data["readmeSha"], "deadbeef40")
            self.assertEqual(data["afterBrokenCount"], 0)
            self.assertEqual(data["bead"]["id"], "seeps-42")
            self.assertIn("Source README SHA: deadbeef40", captured_desc[0])
            self.assertIn(self.mod.REPLACEMENT_PORTRAIT, (workspace / "README.md").read_text(encoding="utf-8"))

    def test_cmd_grow_skips_bead_on_clean_readme_and_honors_require_fix(self):
        clean_md = '<img src="assets/seeps-boggin-portrait-02.png" alt="Seeps">\n'
        existing_bead = {"id": "seeps-fg0", "status": "open", "title": "Fix portrait", "reused": True}
        with tempfile.TemporaryDirectory() as tmp:
            workspace = Path(tmp) / "workspace"
            out_none = io.StringIO()
            with (
                mock.patch.object(self.mod, "WORKSPACE", workspace),
                mock.patch.object(self.mod, "fetch_live_readme", return_value=(clean_md, "clean123", 0)),
                mock.patch.object(self.mod, "lookup_existing_bead", return_value=None),
                mock.patch.object(self.mod, "ensure_bead") as ensure_mock,
                contextlib.redirect_stdout(out_none),
            ):
                rc_none = self.mod.cmd_grow(require_fix=False)
                ensure_mock.assert_not_called()

            self.assertEqual(rc_none, 0)
            data_none = json.loads(out_none.getvalue())
            self.assertEqual(data_none["status"], "healthy")
            self.assertIsNone(data_none["bead"])

            out_reused = io.StringIO()
            err = io.StringIO()
            with (
                mock.patch.object(self.mod, "WORKSPACE", workspace),
                mock.patch.object(self.mod, "fetch_live_readme", return_value=(clean_md, "clean123", 0)),
                mock.patch.object(self.mod, "lookup_existing_bead", return_value=existing_bead),
                mock.patch.object(self.mod, "ensure_bead") as ensure_mock,
                contextlib.redirect_stdout(out_reused),
                contextlib.redirect_stderr(err),
            ):
                rc_default = self.mod.cmd_grow(require_fix=False)
                first_json = out_reused.getvalue()
                out_reused.truncate(0)
                out_reused.seek(0)
                rc_required = self.mod.cmd_grow(require_fix=True)
                ensure_mock.assert_not_called()

            self.assertEqual(rc_default, 0)
            self.assertEqual(rc_required, 1)
            data_reused = json.loads(first_json)
            self.assertEqual(data_reused["status"], "healthy")
            self.assertEqual(data_reused["bead"], existing_bead)
            self.assertIn("The bog remembers.", data_reused["note"])
            self.assertIn("no broken portrait found", err.getvalue())

    def test_ensure_bead_create_reuse_duplicate_and_stderr(self):
        created = {"id": "seeps-7", "status": "open", "title": "Fix portrait"}

        with mock.patch.object(self.mod, "run_bd", side_effect=[[], created]):
            res = self.mod.ensure_bead("Fix portrait", "desc")
            self.assertEqual(res, {"id": "seeps-7", "status": "open", "title": "Fix portrait", "reused": False})

        with mock.patch.object(self.mod, "run_bd", return_value=[created]):
            res = self.mod.ensure_bead("Fix portrait", "desc")
            self.assertTrue(res["reused"])

        with mock.patch.object(self.mod, "run_bd", return_value=[created, created]):
            with self.assertRaisesRegex(RuntimeError, "Duplicate Beads"):
                self.mod.ensure_bead("Fix portrait", "desc")

        err = subprocess.CalledProcessError(1, ["bd", "list"], stderr="database locked\n")
        with mock.patch.object(subprocess, "run", side_effect=err):
            with self.assertRaisesRegex(RuntimeError, "database locked"):
                self.mod.run_bd(["list"])

    def test_install_script_includes_sprite_hacksgiving_grow_and_supports_grow_only(self):
        install_path = ROOT / "scripts" / "install-seeps.py"
        spec = importlib.util.spec_from_file_location("install_seeps", install_path)
        assert spec is not None and spec.loader is not None
        install_mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(install_mod)

        self.assertIn("scripts/sprite-hacksgiving-grow.py", install_mod.FILES)
        calls: list[tuple[list[str], bytes | None]] = []

        def fake_run(cmd, input=None, check=False):
            calls.append((cmd, input))
            return subprocess.CompletedProcess(cmd, 0)

        with mock.patch.object(install_mod.subprocess, "run", side_effect=fake_run):
            rc = install_mod.main(["--grow-only"])

        self.assertEqual(rc, 0)
        self.assertEqual(len(calls), 1)
        cmd, payload = calls[0]
        self.assertIn("exec", cmd)
        self.assertTrue(any("sprite-hacksgiving-grow.py" in part for part in cmd))
        self.assertFalse(any("prepare-seeps.sh" in part for part in cmd))
        assert payload is not None
        self.assertIn(b"def lookup_existing_bead", payload)
        self.assertNotIn(b"\r\n", payload)


if __name__ == "__main__":
    unittest.main()
