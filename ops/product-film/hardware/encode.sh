#!/bin/bash
# The large and small cuts share exactly the same 451 frames. Keep the focus
# of all three compositions within the square crop for narrow screens.
set -eu
frames="${1:?Usage: bash encode.sh <frame directory>}"
out="$frames/encoded"
test -s "$frames/450.jpg"
mkdir -p "$out"
for width in 1800 seek 1152 1000; do
  suffix=""
  filter="scale=1800:1128"
  settings=(-g 50 -keyint_min 15 -bf 2 -crf 18)
  # Same source, dimensions, shot boundaries and frame rate. Shorter GOPs reduce
  # random-access decoding while scrubbing on Windows desktops.
  if [ "$width" = seek ]; then
    suffix="-seek"
    settings=(-g 30 -keyint_min 5 -bf 0 -crf 16)
  fi
  if [ "$width" = 1152 ]; then
    suffix="-compact"
    filter="scale=1152:722"
  fi
  if [ "$width" = 1000 ]; then
    suffix="-small"
    filter="crop=1412:1412:973:160,scale=1000:1000"
  fi
  "${FFMPEG:-ffmpeg}" -nostdin -n -hide_banner -loglevel error \
    -framerate 30 -i "$frames/%03d.jpg" -frames:v 451 -an \
    -vf "$filter:flags=lanczos:out_color_matrix=bt709,format=yuv420p,setsar=1" \
    -colorspace bt709 -color_trc bt709 -color_primaries bt709 \
    -c:v libx264 -threads 5 -preset slow "${settings[@]}" -force_key_frames 5,10 \
    -x264-params aq-mode=2 -movflags +faststart "$out/hardware$suffix.mp4"
done
# Show the same photographic scenes when a visitor opts out of animation.
poster() {
  cwebp -quiet -resize 1672 1048 -q 92 "$frames/$1.jpg" -o "$out/hardware$2.webp"
}
poster 000 ""
poster 221 "-phone"
poster 340 "-kiosk"
# Use exactly the same crop as hardware-small.mp4, even before the first seek.
# Input frames are 2508 by 1572 pixels.
square() {
  cwebp -quiet -crop 973 160 1412 1412 -resize 1000 1000 -q 92 "$frames/$1.jpg" -o "$out/hardware-$2.webp"
}
square 000 open
square 221 phone-small
square 340 kiosk-small
