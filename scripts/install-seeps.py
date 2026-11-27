#!/usr/bin/env python3
"""Transfer only reviewed loop source to the existing private demo Sprite."""
from __future__ import annotations

import argparse
from pathlib import Path
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parent.parent
TARGET = ["sprite", "-o", "matt-wilkie", "-s", "seeps-boggin-hacksgiving"]
FILES = [
    "AGENTS.md", "CLAUDE.md", ".gitignore",
    "extensions/models/seeps_compost.ts", "extensions/models/seeps_bd.ts",
    "extensions/models/seeps_compost_test.ts", "extensions/models/seeps_bd_integration_test.ts",
    "models/@maphew/seeps-compost/seeps-compost.yaml", "models/@maphew/bd/seeps-beads.yaml",
    "workflows/workflow-seeps-compost.yaml", "scripts/seeps.py", "scripts/prepare-seeps.sh",
    "scripts/sprite-hacksgiving-grow.py",
]


def install_grow_only() -> None:
    """Transfer only sprite-hacksgiving-grow.py without invoking prepare-seeps.sh."""
    grow_script = ROOT / "scripts" / "sprite-hacksgiving-grow.py"
    remote_cmd = (
        "mkdir -p ~/seeps-demo/scripts && "
        "cat > ~/seeps-demo/scripts/sprite-hacksgiving-grow.py && "
        "chmod +x ~/seeps-demo/scripts/sprite-hacksgiving-grow.py"
    )
    payload = grow_script.read_bytes().replace(b"\r\n", b"\n")
    subprocess.run(
        [*TARGET, "exec", "--", "bash", "-c", remote_cmd],
        input=payload,
        check=True,
    )


def install_full() -> None:
    """Bundle loop source files and run prepare-seeps.sh inside the Sprite."""
    with tempfile.TemporaryDirectory(prefix="seeps-source-") as directory:
        archive = Path(directory) / "seeps-source.tar.gz"
        with tarfile.open(archive, "w:gz") as bundle:
            for name in FILES:
                bundle.add(ROOT / name, arcname=name)
        # Stream bytes: current Windows sprite file push treats remote /tmp as \\tmp.
        subprocess.run(
            [*TARGET, "exec", "--", "bash", "-c", "cat > /tmp/seeps-source.tar.gz"],
            input=archive.read_bytes(),
            check=True,
        )
        subprocess.run(
            [
                *TARGET,
                "exec",
                "--no-stdin",
                "--",
                "bash",
                "-c",
                "mkdir -p /tmp/seeps-install && tar -xzf /tmp/seeps-source.tar.gz -C /tmp/seeps-install scripts/prepare-seeps.sh && bash /tmp/seeps-install/scripts/prepare-seeps.sh /tmp/seeps-source.tar.gz",
            ],
            check=True,
        )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--grow-only",
        action="store_true",
        help="Transfer only scripts/sprite-hacksgiving-grow.py to ~/seeps-demo/scripts without requiring on-Sprite Swamp auth.",
    )
    args = parser.parse_args(argv)
    if args.grow_only:
        install_grow_only()
    else:
        install_full()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
