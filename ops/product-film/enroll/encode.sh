#!/bin/bash
# Only write new files in the supplied working directory.
set -eu
dir="$(cd "${1:?Usage: bash encode.sh <opening frames> <final frames>}" && pwd)"
finish="$(cd "${2:?Missing final frames}" && pwd)"
source_dir="$(cd "$(dirname "$0")" && pwd)"
out="$dir/encoded"
tool="${FFMPEG:-ffmpeg}"
test -s "$dir/149.jpg"
test -s "$finish/089.jpg"
mkdir -p "$out"
encode() {
  "$tool" -nostdin -n -hide_banner -loglevel error -framerate 30 -i "$1/%03d.jpg" \
    -frames:v "$2" -vf "scale=1152:1152:flags=lanczos:out_color_matrix=bt601,format=yuv420p,setsar=1" \
    -colorspace bt470bg -an -c:v libx264 -threads 5 -preset slow -g 15 -bf 2 -crf 16 \
    "$dir/$3.mp4"
}
encode "$dir" 150 intro
encode "$finish" 90 finish
# Preserve all 181 original scan frames on the full-size cut.
cp "$source_dir/scan.mp4" "$dir/scan.mp4"
printf "file 'intro.mp4'\nfile 'scan.mp4'\nfile 'finish.mp4'\n" > "$dir/concat.txt"
"$tool" -nostdin -n -hide_banner -loglevel error -f concat -i "$dir/concat.txt" \
  -an -c copy -movflags +faststart "$out/enroll.mp4"
"$tool" -nostdin -n -hide_banner -loglevel error -i "$out/enroll.mp4" \
  -vf "scale=832:832:flags=lanczos,format=yuv420p" -an -c:v libx264 -threads 5 \
  -preset slow -g 15 -bf 2 -crf 19 -colorspace bt470bg -movflags +faststart "$out/enroll-small.mp4"
cwebp -quiet -resize 1152 0 -q 92 "$dir/000.jpg" -o "$out/enroll-open.webp"
