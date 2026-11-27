#!/usr/bin/env python3
"""On-Sprite bounded inspector, fixer, verifier, and idempotent Bead planter for maphew/hacksgiving.

Reads README.md live through the scoped `seeps-github` Sprites Connector, checks
all local image and documentation links against known repository paths, applies a
bounded fix for any broken Seeps hero portrait inside ~/seeps-demo/workspace,
verifies zero broken links remain, and ensures one idempotent Bead in ~/seeps-demo.
"""
from __future__ import annotations

import argparse
import base64
import difflib
import json
from pathlib import Path
import re
import subprocess
import sys
import urllib.parse
import urllib.request

REPO = "maphew/hacksgiving"
GATEWAY = "https://api.sprites.dev/v1/gateway/custom_api/sX2kvn1sfZ26S_J_xqzxng"
EXTERNAL_REF = "seeps:maphew/hacksgiving:readme-hero-portrait:v1"
WORKSPACE = Path.home() / "seeps-demo" / "workspace" / "hacksgiving"
SEEPS_DEMO = Path.home() / "seeps-demo"

# Current tracked assets and docs in maphew/hacksgiving (excluding deleted portrait names).
KNOWN_PATHS = {
    "assets/seeps-boggin-leafy-one-favicon.png",
    "assets/seeps-boggin-portrait-02.jpg",
    "assets/seeps-boggin-portrait-02.png",
    "assets/seeps-favicon.png",
    "assets/seeps-profile.png",
    "docs/Hacksgiving-quest.md",
    "docs/Seeps-agent-loop.md",
    "docs/Sprite-demo-bootstrap.md",
    "docs/Dev-notes.md",
    "docs/coexistence.md",
    "docs/Public-release-review.md",
    "docs/Quest-player-card.md",
    "docs/walkthrough.md",
    ".env.example",
    "AGENTS.md",
    "LICENSE",
}

REPLACEMENT_PORTRAIT = "assets/seeps-boggin-portrait-02.png"

IMG_RE = re.compile(r'<img\b[^>]*\bsrc="([^"]+)"', re.IGNORECASE)
MD_LINK_RE = re.compile(r'\[[^\]]+\]\(([^)]+)\)')


def connector_get(path: str) -> dict | list:
    allowed = [
        f"/repos/{REPO}",
        f"/repos/{REPO}/issues",
        f"/repos/{REPO}/contents/README.md",
    ]
    if path not in allowed:
        raise ValueError(f"Path outside Connector scope: {path}")
    req = urllib.request.Request(
        GATEWAY + path,
        method="GET",
        headers={"Accept": "application/vnd.github+json"},
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        if resp.status != 200:
            raise RuntimeError(f"Connector GET {path} returned HTTP {resp.status}")
        return json.loads(resp.read().decode("utf-8"))


def audit_readme(markdown: str) -> dict:
    broken_images: list[dict] = []
    broken_links: list[dict] = []
    checked = 0

    for match in IMG_RE.finditer(markdown):
        raw = match.group(1).strip()
        if raw.startswith(("http://", "https://", "data:", "#")):
            continue
        decoded = urllib.parse.unquote(raw.split("#", 1)[0])
        checked += 1
        if decoded not in KNOWN_PATHS:
            broken_images.append({"raw": raw, "decoded": decoded})

    for match in MD_LINK_RE.finditer(markdown):
        raw = match.group(1).strip()
        if raw.startswith(("http://", "https://", "mailto:", "#")):
            continue
        decoded = urllib.parse.unquote(raw.split("#", 1)[0])
        checked += 1
        if decoded not in KNOWN_PATHS:
            broken_links.append({"raw": raw, "decoded": decoded})

    return {
        "checkedCount": checked,
        "brokenImages": broken_images,
        "brokenLinks": broken_links,
        "ok": len(broken_images) == 0 and len(broken_links) == 0,
    }


def fetch_live_readme() -> tuple[str, str, int]:
    repo_meta = connector_get(f"/repos/{REPO}")
    issues = connector_get(f"/repos/{REPO}/issues")
    readme_obj = connector_get(f"/repos/{REPO}/contents/README.md")
    if not isinstance(readme_obj, dict) or "content" not in readme_obj:
        raise RuntimeError("Unexpected Connector README payload")
    text = base64.b64decode(readme_obj["content"]).decode("utf-8")
    open_issues = len([i for i in issues if isinstance(i, dict) and not i.get("pull_request")]) if isinstance(issues, list) else 0
    return text, str(readme_obj.get("sha", "")), open_issues


def ensure_bead(title: str, description: str) -> dict:
    bd_bin = SEEPS_DEMO / "bin" / "bd"
    bd_cmd = str(bd_bin) if bd_bin.exists() else "bd"

    existing_proc = subprocess.run(
        [bd_cmd, "list", "--all", "--limit", "0", "--external-ref", EXTERNAL_REF, "--json"],
        cwd=SEEPS_DEMO,
        capture_output=True,
        text=True,
        check=True,
        timeout=30,
    )
    existing = json.loads(existing_proc.stdout)
    if existing:
        issue = existing[0]
        return {"id": issue["id"], "status": issue["status"], "title": issue["title"], "reused": True}

    create_proc = subprocess.run(
        [
            bd_cmd,
            "create",
            "--title",
            title,
            "--description",
            description,
            "--type",
            "task",
            "--priority",
            "2",
            "--labels",
            "seeps,compost,hacksgiving",
            "--external-ref",
            EXTERNAL_REF,
            "--json",
        ],
        cwd=SEEPS_DEMO,
        capture_output=True,
        text=True,
        check=True,
        timeout=30,
    )
    issue = json.loads(create_proc.stdout)
    return {"id": issue["id"], "status": issue["status"], "title": issue["title"], "reused": False}


def cmd_inspect() -> int:
    text, sha, open_issues = fetch_live_readme()
    audit = audit_readme(text)
    WORKSPACE.mkdir(parents=True, exist_ok=True)
    (WORKSPACE / "README.md").write_text(text, encoding="utf-8")
    (WORKSPACE / "README.orig.md").write_text(text, encoding="utf-8")
    result = {
        "repo": REPO,
        "readmeSha": sha,
        "openIssues": open_issues,
        "audit": audit,
        "suggestedFix": (
            f"Replace missing portrait {audit['brokenImages'][0]['raw']} with {REPLACEMENT_PORTRAIT}"
            if audit["brokenImages"]
            else "No broken hero portrait found."
        ),
    }
    print(json.dumps(result, indent=2))
    return 0


def cmd_grow() -> int:
    orig_path = WORKSPACE / "README.orig.md"
    readme_path = WORKSPACE / "README.md"
    if orig_path.exists():
        orig = orig_path.read_text(encoding="utf-8")
        sha = "staged"
    else:
        orig, sha, _ = fetch_live_readme()
        WORKSPACE.mkdir(parents=True, exist_ok=True)
        orig_path.write_text(orig, encoding="utf-8")

    before = audit_readme(orig)
    updated = orig
    replaced: list[str] = []
    for item in before["brokenImages"]:
        if item["raw"].startswith("assets/"):
            updated = updated.replace(f'src="{item["raw"]}"', f'src="{REPLACEMENT_PORTRAIT}"')
            replaced.append(item["raw"])

    readme_path.write_text(updated, encoding="utf-8")
    after = audit_readme(updated)

    diff_lines = list(
        difflib.unified_diff(
            orig.splitlines(keepends=True),
            updated.splitlines(keepends=True),
            fromfile="a/README.md",
            tofile="b/README.md",
        )
    )
    diff_text = "".join(diff_lines)
    patch_path = WORKSPACE / "readme-portrait.patch"
    patch_path.write_text(diff_text, encoding="utf-8")

    if not after["ok"]:
        raise RuntimeError(f"Verification failed: remaining broken references: {after}")

    bead = ensure_bead(
        title="Fix broken Seeps Boggin hero portrait link in README.md",
        description=(
            f"Why: README.md referenced missing portrait(s) {', '.join(replaced) or '(already fixed)'} "
            f"after assets/ was updated in commit 48d51a0.\n\n"
            f"Action grown on Sprite: patched README.md to {REPLACEMENT_PORTRAIT} and wrote {patch_path}.\n"
            f"Verification: audited {after['checkedCount']} local links/images -> 0 broken.\n"
            f"Source README SHA: {sha}"
        ),
    )

    output = {
        "repo": REPO,
        "replaced": replaced,
        "replacement": REPLACEMENT_PORTRAIT,
        "beforeBrokenCount": len(before["brokenImages"]) + len(before["brokenLinks"]),
        "afterBrokenCount": len(after["brokenImages"]) + len(after["brokenLinks"]),
        "checkedCount": after["checkedCount"],
        "patchPath": str(patch_path),
        "diff": diff_text,
        "bead": bead,
        "note": "The bog remembers." if bead["reused"] else "Planted fresh Bead.",
    }
    print(json.dumps(output, indent=2))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["inspect", "grow"])
    args = parser.parse_args()
    if args.action == "inspect":
        return cmd_inspect()
    return cmd_grow()


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print(f"sprite-hacksgiving-grow failed: {exc}", file=sys.stderr)
        sys.exit(1)
