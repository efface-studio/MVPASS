#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
out="$PWD/.local/range"
ln -sf "$out/runtimes/osx-arm64/native/libonnxruntime.dylib" "$out/libonnxruntime.1.dylib"
flags=(-O3 -std=c++17 -Wall -Wextra -Werror -Icommon/vision -isystem "$out/build/native/include")
clang++ "${flags[@]}" common/vision/{Alignment,Detector,Range,Trial}.cpp evaluation/range/{Fixture,Checks,TrialChecks,Compare,Stream}.cpp \
    "$out/libonnxruntime.1.dylib" -Wl,-rpath,@executable_path -o "$out/compare"
