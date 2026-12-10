#!/usr/bin/env bash
set -euo pipefail

run="$PWD/runs/wokwi"
mkdir -p "$run"
pdk=$(realpath "$PDK_ROOT/gf180mcuD")
test -d "$pdk/libs.ref"
test "$(basename "$(dirname "$pdk")")" = "$PDK_VERSION"

python tt/tt_tool.py --pdk gf180mcuD --create-user-config
image=ghcr.io/librelane/librelane:3.0.14
docker image inspect "$image" >/dev/null 2>&1 || docker pull "$image"
if ! docker run --rm --pull=never --network=none --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -v "$PWD/src:$PWD/src:ro" -v "$PWD/tt/tech/gf180mcuD:$PWD/tt/tech/gf180mcuD:ro" \
  -v "$PWD/.github/scripts:$PWD/.github/scripts:ro" -v "$(dirname "$pdk"):$(dirname "$pdk"):ro" \
  -v "$run:$run" -w "$PWD" "$image" \
  python3 .github/scripts/harden.py "$(dirname "$pdk")" "$run" >"$run/console.log" 2>&1; then
  tail -50 "$run/console.log"
  exit 1
fi

python .github/scripts/harden.py --verify "$run"
python tt/tt_tool.py --pdk gf180mcuD --create-tt-submission
cp "$run"/final/render/*.png gds_render.png
