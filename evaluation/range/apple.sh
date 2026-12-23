#!/bin/bash
# Reference pipeline and the same rendered input as Android and the portable build.
set -euo pipefail
cd "$(dirname "$0")/../.."
root=$PWD/.local/range
here=$PWD/evaluation/range
out="$root/apple"
mkdir -p "$out"
ln -sf "$root/runtimes/osx-arm64/native/libonnxruntime.dylib" "$out/libonnxruntime.1.dylib"
ln -sf "$root/assets/sface.onnx" "$out/face_recognition_sface_2021dec_int8.onnx"
sed '/^final class FeedView/,$d' ipad/FacePass/VisionFrame.swift > "$out/Vision.swift"
printf '#include "%s"\n' "$PWD/ipad/Lab/SFace.h" "$here/Fixture.h" > "$out/bridge.h"
clang++ -O3 -std=c++17 -I"$root/build/native/include" -c ipad/Lab/SFace.cpp -o "$out/embed.o"
clang++ -O3 -std=c++17 -c "$here/Fixture.cpp" -o "$out/fixture.o"
swiftc -O -D MVPASS_DEVICE_BENCH -import-objc-header "$out/bridge.h" \
    ipad/Sources/FacePassCore/Engine.swift ipad/Lab/{TrialAttendance,TrialFlow,Embedder}.swift \
    "$out/Vision.swift" "$here/Apple.swift" "$out/embed.o" "$out/fixture.o" \
    "$out/libonnxruntime.1.dylib" -lc++ -Xlinker -rpath -Xlinker "$out" -o "$out/bench"
"$out/bench" "$root/assets/sample.bgra" "${1:-60}" "${2:-range}"
