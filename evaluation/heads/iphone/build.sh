#!/bin/bash
# Build the unsigned replay executable. No signing, installation or network calls.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../../.."
root=evaluation/heads
out=$1
shift
study=core
if [[ "${1:-}" == --study ]]; then
    study=$2
    shift 2
fi
extras=()
case "$study" in
    core|third) ;;
    scale) extras=(-DMVPASS_SCALE_REPLAY "$root/fusion/ScalePlan.swift" "$root/iphone/ScaleBaseline.swift") ;;
    *) echo '지원하지 않는 시험입니다.' >&2; exit 2 ;;
esac
for arg in "$@"; do
    [[ "$arg" != --study* ]] || { echo '시험 종류는 출력 경로 바로 뒤에 한 번만 지정하세요.' >&2; exit 2; }
done
test ! -e "$out"
mkdir -p "$out"
work=$(mktemp -d)
trap 'rm -f "$work"/{embed.o,pad.o,runtime.o,Vision.swift}; rmdir "$work"' EXIT
lib=.local/lab/onnxruntime.xcframework/ios-arm64
sdk=$(xcrun --sdk iphoneos --show-sdk-path)
target=arm64-apple-ios16.0
# Match the macOS study. No camera view or live capture source in the input.
sed '/^final class FeedView/,$d' ipad/FacePass/VisionFrame.swift > "$work/Vision.swift"
compile() {
    xcrun --sdk iphoneos clang++ -target "$target" -isysroot "$sdk" -O3 -std=c++17 \
        -I"$lib/onnxruntime.framework/Headers" -c "$1" -o "$2"
}
compile ipad/Lab/SFace.cpp "$work/embed.o"
compile ipad/Pilot/Presentation.cpp "$work/pad.o"
compile "$root/iphone/ReplayRuntime.cpp" "$work/runtime.o"
xcrun --sdk iphoneos swiftc -swift-version 5 -target "$target" -sdk "$sdk" -O \
    -DMVPASS_REPLAY_APP -DMVPASS_FACE_TRIAL -DMVPASS_DEVICE_BENCH -DMVPASS_SUPPORT_REPLAY \
    -import-objc-header "$root/iphone/ReplayRuntime.h" -module-name MovePassReplay \
    ipad/Sources/FacePassCore/Engine.swift ipad/Lab/{TrialFlow,TrialAttendance,Embedder}.swift \
    ipad/Pilot/{CircularEnrollment,RGBInput,RGBPresence,RelativeDepth,PresentationCheck,RGBSession,PresentationModel}.swift \
    "$work/Vision.swift" "$root"/{Frames,Gallery,Order,Sampler,Compare}.swift \
    "$root"/fusion/{NativeDetail,AlignedBand,PairedView,PairedSampler,PairedMatch,CompareStudy}.swift \
    "$root"/fusion/{RegionView,RegionSupport,RegionMatch,RegionTrack}.swift \
    ${extras[@]+"${extras[@]}"} "$root"/iphone/{ReplayLog,ReplayApp}.swift "$work/pad.o" "$work/embed.o" \
    "$work/runtime.o" -F"$lib" -framework onnxruntime -framework CoreML -framework Accelerate -framework Metal \
    -lc++ -lz -lsqlite3 -Xlinker -dead_strip -o "$out/MovePassReplay"
export PYTHONPATH="$PWD/evaluation:$PWD/evaluation/heads"
python "$root/iphone/package_replay.py" "$out" --study "$study" "$@"
