#!/bin/bash
# The argument is the macOS directory containing libonnxruntime.dylib from
# the same pinned Microsoft.ML.OnnxRuntime archive as ipad/Lab/prepare.py.
set -euo pipefail
umask 077
lib=$(cd "$1" && pwd)
cd "$(dirname "$0")/../.."
work=$(mktemp -d)
trap 'rm -f "$work"/{check,libonnxruntime.1.dylib,Vision.swift,embed.o,pad.o,face_recognition_sface_2021dec_int8.onnx,minifasnet_v2.onnx,T1.jpg,F1.jpg,F2.jpg}; rmdir "$work"' EXIT
ln -s "$lib/libonnxruntime.dylib" "$work/libonnxruntime.1.dylib"
ln -s "$PWD/.local/lab/face_recognition_sface_2021dec_int8.onnx" "$work/"
ln -s "$PWD/.local/motion/minifasnet_v2.onnx" "$work/"
entry=evaluation/device/RGB.swift
if [[ ${2:-} == --android-pair ]]; then
    entry=evaluation/device/AndroidPair.swift
else
# Load the three public upstream smoke-test fixtures only. Do not use member data.
samples=https://raw.githubusercontent.com/minivision-ai/Silent-Face-Anti-Spoofing/b6d5f04ad78778917853b25c778acef6d5626d15/images/sample
for name in T1 F1 F2; do
    curl -q -fsSL --proto '=https' --max-time 30 --max-filesize 200000 --retry 2 \
        "$samples/image_$name.jpg" -o "$work/$name.jpg"
done
(cd "$work" && shasum -a 256 -c - <<'DIGESTS'
f4455149f488f76205fdee5499ec5261d08ef6279a1cff7b778ea85405331e94  T1.jpg
4b11b5d7a8a8e4a88f5f16a5426a0a7692e39e5bb45bb03b4ebe5e1606336860  F1.jpg
fbbea73450ae9d9bb555c8ccac77bf39d234261fe3be4190e3ed2999690c485f  F2.jpg
DIGESTS
)
fi
headers=.local/lab/onnxruntime.xcframework/ios-arm64/onnxruntime.framework/Headers
sed '/^final class FeedView/,$d' ipad/FacePass/VisionFrame.swift > "$work/Vision.swift"
clang++ -O3 -std=c++17 -I"$headers" -c ipad/Lab/SFace.cpp -o "$work/embed.o"
clang++ -O3 -std=c++17 -I"$headers" -c ipad/Pilot/Presentation.cpp -o "$work/pad.o"
swiftc -O -DMVPASS_DEVICE_BENCH -DMVPASS_FACE_TRIAL -import-objc-header ipad/Pilot/FaceModels.h \
    ipad/Sources/FacePassCore/Engine.swift ipad/Lab/{TrialFlow,TrialAttendance,Embedder}.swift \
    ipad/Pilot/{CircularEnrollment,RGBInput,RGBPresence,RelativeDepth,PresentationCheck,RGBSession,PresentationModel}.swift \
    "$work/Vision.swift" "$entry" "$work/pad.o" "$work/embed.o" \
    -L"$lib" -lonnxruntime -lc++ -Xlinker -rpath -Xlinker "$work" -o "$work/check"
if [[ ${2:-} == --android-pair ]]; then
    "${PYTHON:-python3}" evaluation/device/android_pair.py "$work/check"
else
    "$work/check" "$work" ops/product-film/enroll/scan.mp4 web/public/product/{enroll,portrait-960}.mp4
fi
