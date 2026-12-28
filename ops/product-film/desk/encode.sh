#!/bin/bash
# Encode only temporary frames. Review the results before copying them to web/public/product.
set -eu
work="${1:?Usage: bash encode.sh <frame directory>}"
ffmpeg="${FFMPEG:-ffmpeg}"
out="$work/encoded"
mkdir -p "$out"

encode_cut() {
  local cut=$1 name=$2 width=$3
  test -s "$work/$cut/600.jpg"
  "$ffmpeg" -nostdin -n -hide_banner -loglevel error \
    -framerate 30 -i "$work/$cut/%03d.jpg" -frames:v 601 \
    -vf "scale=$width:-2:flags=lanczos:out_color_matrix=bt709,format=yuv420p" \
    -colorspace bt709 -color_trc bt709 -color_primaries bt709 \
    -c:v libx264 -threads 5 -preset slow -g 15 -bf 2 -crf 18.5 -x264-params aq-mode=3 \
    -movflags +faststart -an "$out/$name-$width.mp4"
  if [[ "$width" = 1920 || "$cut" != wide ]]; then
    cwebp -quiet -q 92 -resize "$width" 0 "$work/$cut/000.jpg" -o "$out/$name.webp"
  fi
}

encode_cut wide desk 1920
encode_cut wide desk 960
encode_cut classic classic 1440
encode_cut portrait portrait 960
