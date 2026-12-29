#!/bin/bash
# Run only after installing both debug APKs in an isolated Android emulator.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
[[ ${ANDROID_SERIAL:-} =~ ^emulator-[0-9]+$ ]] || exit 2
[[ $(adb shell getprop ro.kernel.qemu | tr -d '\r') == 1 ]] || exit 2
method=$1
shift
paired="${HEAD_PAIRED:-false}"
[[ "$paired" == true || "$paired" == false ]] || exit 2
case "$method" in
  compare) class=HeadReplayTest ;;
  scale) class=HeadScaleTest ;;
  motion) class=HeadMotionTest ;;
  *) exit 2 ;;
esac
pkg=studio.efface.facepass
directory=cache/synthetic-heads
runner="$pkg.test/androidx.test.runner.AndroidJUnitRunner"
(( $# > 0 )) || exit 2
base="${HEAD_INPUTS:-$PWD/.local/heads/inputs}"
inputs=()
for name in "$@"; do
  [[ "$name" =~ ^[a-z0-9-]{1,32}$ ]] || exit 2
  inputs+=("$base/$name")
done
python evaluation/heads/verify.py "${inputs[@]}" >&2
adb shell run-as "$pkg" mkdir -p "$directory"
# Transfer only the scheduled JPEGs and indices. Never stage app data or depth.
(
  cd "$base"
  for name in "$@"; do
    printf '%s/frames.tsv\n' "$name"
    awk -F '\t' -v d="$name" '{print d "/" $1 ".jpg"}' "$name/frames.tsv"
  done | COPYFILE_DISABLE=1 tar -cf - -T -
) | adb exec-in run-as "$pkg" tar -xf - -C "$directory"
names=$(IFS=,; echo "$*")
# Some device bridges time out on a long run with no output. Emit liveness
# messages independently from the test results and require the runner verdict.
log=$(mktemp)
trap 'rm -f "$log"' EXIT
adb shell -T "
  am instrument -w -r -e heads '$names' -e paired '$paired' -e class '$pkg.$class#$method' '$runner' &
  job=\$!
  while kill -0 \"\$job\" 2>/dev/null; do
    echo '...'
    sleep 5
  done
  wait \"\$job\"
" > "$log" || { tail -30 "$log" >&2; exit 1; }
grep -q '^OK (1 test)' "$log" || { tail -30 "$log" >&2; exit 1; }
grep '^OK (' "$log" >&2
adb exec-out run-as "$pkg" cat "$directory/$method.tsv"
