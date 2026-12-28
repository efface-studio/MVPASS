#!/bin/bash
# Use a temporary frame directory and keep existing web assets intact until review.
set -eu
frames="${1:?Usage: bash encode.sh <frame directory>}"
out="$frames/encoded"
test -s "$frames/240.jpg"
mkdir -p "$out"
for width in 1800 1000; do
  suffix=""
  if [ "$width" = 1000 ]; then suffix="-small"; fi
  "${FFMPEG:-ffmpeg}" -nostdin -n -hide_banner -loglevel error \
    -framerate 30 -i "$frames/%03d.jpg" -frames:v 241 -an \
    -vf "scale=$width:-2:flags=lanczos:out_color_matrix=bt709,format=yuv420p" \
    -colorspace bt709 -color_trc bt709 -color_primaries bt709 \
    -c:v libx264 -threads 5 -preset slow -g 15 -bf 2 -crf 18 -x264-params aq-mode=3 \
    -movflags +faststart "$out/hardware$suffix.mp4"
done
# Reduced-motion and no-script visitors see the full set, not an empty stage.
cwebp -quiet -resize 1800 0 -q 92 "$frames/240.jpg" -o "$out/hardware.webp"
cwebp -quiet -resize 1440 0 -q 90 "$frames/000.jpg" -o "$out/hardware-open.webp"
