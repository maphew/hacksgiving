#!/usr/bin/env python3
"""Transfer only reviewed loop source to the existing private demo Sprite."""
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

with tempfile.TemporaryDirectory(prefix="seeps-source-") as directory:
    archive = Path(directory) / "seeps-source.tar.gz"
    with tarfile.open(archive, "w:gz") as bundle:
        for name in FILES:
            bundle.add(ROOT / name, arcname=name)
    # Stream bytes: current Windows sprite file push treats remote /tmp as \\tmp.
    subprocess.run([*TARGET, "exec", "--", "bash", "-c", "cat > /tmp/seeps-source.tar.gz"],
                   input=archive.read_bytes(), check=True)
    subprocess.run([*TARGET, "exec", "--no-stdin", "--", "bash", "-c",
                    'mkdir -p /tmp/seeps-install && tar -xzf /tmp/seeps-source.tar.gz -C /tmp/seeps-install scripts/prepare-seeps.sh && bash /tmp/seeps-install/scripts/prepare-seeps.sh /tmp/seeps-source.tar.gz'], check=True)
