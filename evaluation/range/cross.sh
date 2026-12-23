#!/bin/bash
# Cross-compile the same diagnostic, using an installed NDK or llvm-mingw.
# No device credential, service API, camera access or release signing.
set -euo pipefail
cd "$(dirname "$0")/../.."
root="$PWD/.local/range"
flags=(-O3 -std=c++17 -Wall -Wextra -Werror -Icommon/vision -isystem "$root/build/native/include")
src=(common/vision/{Alignment,Detector,Range,Trial}.cpp evaluation/range/{Fixture,Checks,TrialChecks,Compare,Stream}.cpp)
case "$1" in
android)
    case "$2" in
        arm64-v8a) arch=aarch64-linux-android;;
        x86_64) arch=x86_64-linux-android;;
        *) exit 2;;
    esac
    compiler=("${ANDROID_NDK_ROOT:?}"/toolchains/llvm/prebuilt/*/bin/"${arch}29-clang++")
    "${compiler[0]}" "${flags[@]}" -static-libstdc++ -fPIE -pie -Wl,-z,max-page-size=16384 \
        "${src[@]}" -L"$root/jni/$2" -lonnxruntime -o "$root/compare-$2"
    ;;
windows)
    out="$root/win-x64"
    mkdir -p "$out"
    ort="$root/runtimes/win-x64/native"
    "${MINGW_CXX:-x86_64-w64-mingw32-clang++}" "${flags[@]}" -DNOMINMAX -static \
        "${src[@]}" "$ort/onnxruntime.lib" -o "$out/compare.exe"
    cp "$ort/onnxruntime.dll" "$out/"
    ;;
*) exit 2;;
esac
