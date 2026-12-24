#!/bin/bash
# Pass the source checkout, before/after mode and the directory containing
# libonnxruntime.dylib from the pinned Microsoft.ML.OnnxRuntime archive.
set -euo pipefail
root=$(cd "$1" && pwd)
case "$2" in before) mode=BEFORE;; after) mode=AFTER;; *) exit 2;; esac
lib=$(cd "$3" && pwd)
here=$(cd "$(dirname "$0")" && pwd)
out=$(mktemp -d)
trap 'rm -f "$out"/{bench,libonnxruntime.1.dylib,Vision.swift,embed.o,check-in.webp,face_recognition_sface_2021dec_int8.onnx}; rmdir "$out"' EXIT
ln -s "$lib/libonnxruntime.dylib" "$out/libonnxruntime.1.dylib"
cd "$root"
assets="$root/.local/lab"
ln -s "$here/../../web/public/product/check-in.webp" "$out/check-in.webp"
ln -s "$assets/face_recognition_sface_2021dec_int8.onnx" "$out/"
# Omit UIKit's preview layer. Keep the same Vision and array processing.
sed '/^final class FeedView/,$d' ipad/FacePass/VisionFrame.swift > "$out/Vision.swift"
clang++ -O3 -std=c++17 -I"$assets/onnxruntime.xcframework/ios-arm64/onnxruntime.framework/Headers" \
    -c ipad/Lab/SFace.cpp -o "$out/embed.o"
args=()
[[ $# -le 5 ]] || exit 2
case "${4:-}" in
  "") ;;
  foreground)
    [[ "$mode" == AFTER && $# -eq 4 ]] || exit 2
    args=(-D MVPASS_FOREGROUND_BENCH "$here/Foreground.swift");;
  smoke|even|odd) args=(-D MVPASS_SEQUENCE_BENCH "$here/Sequences.swift");;
  *) exit 2;;
esac
case "${5:-}" in
  "") ;;
  fhd) [[ -n "$4" ]] || exit 2; args+=(-D MVPASS_FHD_SEQUENCE);;
  small)
    [[ -n "$4" ]] || exit 2
    # Both sources already have the five-pose path and withTrialFrame.
    # Never substitute the legacy three-pose path in this comparison.
    if [[ "$mode" == BEFORE ]]; then args+=(-D MVPASS_SMALL_BASELINE); fi
    mode=AFTER
    args+=(-D MVPASS_FHD_SEQUENCE -D MVPASS_SMALL_SEQUENCE)
    ;;
  *) exit 2;;
esac
swiftc -O -D "$mode" ${args[@]+"${args[@]}"} -D MVPASS_DEVICE_BENCH -import-objc-header ipad/Lab/SFace.h \
    ipad/Sources/FacePassCore/Engine.swift ipad/Lab/{TrialAttendance,TrialFlow,Embedder}.swift \
    "$out/Vision.swift" "$here/Bench.swift" "$out/embed.o" -L"$lib" -lonnxruntime -lc++ \
    -Xlinker -rpath -Xlinker "$out" -o "$out/bench"
"$out/bench" "${4:-}"
