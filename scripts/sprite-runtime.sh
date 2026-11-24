#!/usr/bin/env bash
# Run inside the demo Sprite (normally streamed by bootstrap-sprite.sh).
set -euo pipefail
umask 077

[[ $(uname -s)/$(uname -m) == Linux/x86_64 ]] || {
  printf 'sprite-runtime: only Linux x86_64 is supported\n' >&2; exit 1;
}

workspace="$HOME/seeps-demo"
mkdir -p "$workspace/bin"
cd "$workspace"
export PATH="$workspace/bin:$PATH"
# Avoid two bootstrap processes installing or initializing the same workspace.
exec 9> .bootstrap.lock
flock -w 60 9

tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
fetch() {
  local url=$1 sha=$2 out=$3
  curl --proto '=https' --tlsv1.2 -fsSL --retry 2 --max-time 120 -o "$tmp/$out" "$url"
  (cd "$tmp" && printf '%s  %s\n' "$sha" "$out" | sha256sum --check -)
}
install_bin() {
  install -m 755 "$tmp/$1" "$workspace/bin/.$2.new"
  mv -f -- "$workspace/bin/.$2.new" "$workspace/bin/$2"
}

swamp_tag=v20261123.224216.0-sha.74da3ca0
swamp_sha=491e0da552fb452bbc6b2037357dac15a6a4b6fdf596ec9bf3994e3800afb2f4
if [[ ! -x bin/swamp ]] || ! printf '%s  bin/swamp\n' "$swamp_sha" | sha256sum -c --status; then
  fetch "https://github.com/swamp-club/swamp/releases/download/$swamp_tag/swamp-linux-x86_64" \
    "$swamp_sha" swamp-linux-x86_64
  install_bin swamp-linux-x86_64 swamp
fi

bd_tag=v1.3.4
bd_archive=beads_1.3.4_linux_amd64.tar.gz
bd_sha=175c26904bde3ff9168d2282ff6b56f17b17f60c22fa5acb3dacc9fb3465303a
bd_binary_sha=9185e9798ba044b288e781f7d57f28a48f558654e94572473e49991826e69930
if [[ ! -x bin/bd ]] || ! printf '%s  bin/bd\n' "$bd_binary_sha" | sha256sum -c --status; then
  fetch "https://github.com/gastownhall/beads/releases/download/$bd_tag/$bd_archive" \
    "$bd_sha" "$bd_archive"
  tar -xzf "$tmp/$bd_archive" -C "$tmp" bd
  (cd "$tmp" && printf '%s  bd\n' "$bd_binary_sha" | sha256sum --check -)
  install_bin bd bd
fi

if [[ ! -e .git ]]; then
  git init -q -b main
fi
bd init --init-if-missing --prefix seeps --skip-agents --skip-hooks --quiet
swamp --version
bd --version
bd list --json >/dev/null
printf 'Runtime ready in %s (Swamp and Connector auth are separate).\n' "$workspace"
