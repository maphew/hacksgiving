#!/usr/bin/env bash
# Run from the host. Uses your existing Sprites CLI login, not flyctl credentials.
set -euo pipefail

usage() {
  printf 'Usage: bash scripts/bootstrap-sprite.sh [--create] <sprites-org> <sprite-name>\n'
  printf 'Use --create to provision a missing Sprite (subject to your Fly plan).\n'
}

die() { printf 'bootstrap-sprite: %s\n' "$*" >&2; exit 1; }

create=false
case ${1:-} in
  --help|-h) usage; exit 0 ;;
  --create) create=true; shift ;;
esac
[[ $# == 2 ]] || { usage >&2; exit 2; }
org=$1
name=$2
label=hacksgiving-seeps
[[ $org =~ ^[a-z0-9][a-z0-9-]*$ ]] || die 'expected a Sprites organization slug'
[[ $name =~ ^seeps-[a-z0-9][a-z0-9-]*$ ]] || die 'use a dedicated Sprite name starting with seeps-'
for tool in sprite jq; do command -v "$tool" >/dev/null || die "$tool is required on the host"; done

# Prevent Git Bash on Windows from rewriting remote arguments as Windows paths.
export MSYS2_ARG_CONV_EXCL='*'
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
remote=(sprite -o "$org" -s "$name")

fetch_sprite() {
  response=$(sprite -o "$org" api "sprites/$name" -- -sS --max-time 20 -w $'\n%{http_code}') \
    || die 'could not look up the Sprite'
  status=${response##*$'\n'}
}

fetch_sprite
if [[ $status == 404 && $create == true ]]; then
  sprite -o "$org" create --skip-console --label "$label" "$name"
  fetch_sprite
fi
[[ $status == 200 ]] || die "Sprite lookup returned HTTP $status (use --create only to provision a missing demo Sprite)"
jq -e --arg name "$name" --arg label "$label" '
  .name == $name and (.labels | index($label) != null) and
  .url_settings.auth == "sprite" and .url_settings.private_access == "admins"
' <<< "${response%$'\n'*}" >/dev/null \
  || die 'refusing to install: target must be an admin-only Sprite with the hacksgiving-seeps label'

"${remote[@]}" exec --no-port-forward -- bash -s < "$script_dir/sprite-runtime.sh"
