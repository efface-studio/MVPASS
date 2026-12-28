#!/bin/bash
# The first and last frames anchor the two camera cuts.
set -eu
output="${1:?Usage: bash render.sh <empty output directory>}"
source_dir="$(cd "$(dirname "$0")" && pwd)"
tool="${FFMPEG:-ffmpeg}"
mkdir -p "$output/intro" "$output/finish"
frame() {
  "$tool" -hide_banner -loglevel error -nostdin -n -i "$source_dir/scan.mp4" \
    -vf "select=eq(n\\,$1)" -frames:v 1 "$output/$2/opening.png"
}
frame 0 intro
frame 180 finish
for part in intro finish; do
  cut="$part"
  if [ "$part" = intro ]; then cut=enroll; fi
  node "$source_dir/../desk/render.mjs" "$output/$part" "$cut" 1728
done
bash "$source_dir/encode.sh" "$output/intro" "$output/finish"
