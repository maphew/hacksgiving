#!/usr/bin/env bash
# Run in ~/seeps-demo on the existing, bootstrapped Sprite after source transfer.
set -euo pipefail
cd "$HOME/seeps-demo"
export PATH="$PWD/bin:$PATH"
swamp auth whoami --json
if [[ ! -e .swamp.yaml ]]; then
  swamp repo init --tool none --no-vault --json
fi
swamp extension trust add @maphew
swamp extension pull @maphew/bd --yes --json
# Refuse an unreviewed registry upgrade, before running any task writes.
swamp behavior type describe @maphew/bd --json | python3 -c '
import json, sys
version = json.load(sys.stdin)["version"]
if version != "2026.10.21.1":
    sys.exit("Review the new @maphew/bd version before running Seeps: " + version)
'
if [[ $# -eq 1 ]]; then
  tar -xzf "$1"
fi
swamp workflow validate seeps-compost --json
printf 'Seeps prepared. Run: python3 scripts/seeps.py\n'
