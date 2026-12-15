#!/usr/bin/env bash
# Use the pinned GOWS build for the local Docker host.
set -euo pipefail
dir=$(cd -- "$(dirname -- "$0")" && pwd)
files=(-f "$dir/waha.compose.yaml")
case "$(uname -m)" in
  aarch64|arm64) files+=(-f "$dir/waha.arm64.yaml") ;;
  x86_64|amd64) ;;
  *) echo 'WAHA requires 64-bit ARM or x86-64 Linux.' >&2; exit 1 ;;
esac
exec docker compose "${files[@]}" "$@"
