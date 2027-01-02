#!/bin/bash
# Same model binaries and source files as evaluation/device/rgb.sh.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
lib=$(cd "$1" && pwd)
kind=$2
shift 2
extras=()
support=0
arc=0
audit=0
admission=0
causes=0
gaps=0
depth_enrollment=0
cadence=0
residual=0
native_veto=0
case "$kind" in
  native-veto-front-signal|native-veto-depth-admission|native-veto-check)
    native_veto=1
    kind="residual-${kind#native-veto-}"
    ;;
esac
case "$kind" in
  angular) support=1; arc=1; kind=paired ;;
  angular-audit) support=1; arc=1; audit=1; kind=paired ;;
  supported) support=1; kind=paired ;;
  supported-scale) support=1; kind=paired-scale ;;
  supported-motion) support=1; kind=surface-motion ;;
  native-veto-motion) support=1; native_veto=1; kind=surface-motion ;;
  supported-admission) support=1; admission=1; kind=surface-motion ;;
  supported-depth-admission) support=1; admission=1; kind=surface-motion; depth_enrollment=1 ;;
  supported-neutral-admission) support=1; admission=1; kind=surface-motion; depth_enrollment=1; cadence=1 ;;
  supported-neutral-cost) support=1; admission=1; kind=surface-motion; depth_enrollment=1; cadence=2 ;;
  supported-front-signal) support=1; admission=4; kind=surface-motion; depth_enrollment=1 ;;
  residual-front-signal) support=1; admission=4; kind=surface-motion; depth_enrollment=1; residual=1 ;;
  residual-depth-admission) support=1; admission=1; kind=surface-motion; depth_enrollment=1; residual=1 ;;
  residual-check) kind=paired-check; residual=1 ;;
  supported-gallery) support=1; admission=2; kind=surface-motion; depth_enrollment=1 ;;
  supported-deferred) support=1; admission=3; kind=surface-motion; depth_enrollment=1 ;;
  supported-gallery-causes)
    support=1; admission=2; kind=surface-motion; depth_enrollment=1
    causes=1
    ;;
  supported-depth-motion) support=1; kind=surface-motion; depth_enrollment=1 ;;
  supported-check) support=1; kind=region-check ;;
  supported-audit) support=1; audit=1; kind=paired ;;
  supported-scale-audit) support=1; audit=1; kind=paired-scale ;;
  supported-gaps) support=1; gaps=1; kind=paired ;;
  supported-scale-gaps) support=1; gaps=1; kind=paired-scale ;;
esac
case "$kind" in
  compare) entry=Compare ;;
  arc-geometry)
    entry=fusion/ProjectionChecks
    extras=(evaluation/heads/fusion/{NativeDetail,ObliqueProjection,ArcEvidence}.swift)
    ;;
  paired|paired-check|paired-motion|paired-scale|surface-motion|region-check)
    entry=fusion/CompareStudy
    if [[ "$kind" == paired-check ]]; then entry=fusion/Checks; fi
    extras=(evaluation/heads/fusion/{NativeDetail,AlignedBand,PairedView,PairedSampler,PairedMatch}.swift)
    if [[ "$support" == 1 ]]; then
      extras+=(-DMVPASS_SUPPORT_REPLAY evaluation/heads/fusion/{RegionView,RegionSupport,RegionMatch,RegionTrack}.swift)
      if [[ "$arc" == 1 ]]; then
        extras+=(-DMVPASS_ARC_REPLAY evaluation/heads/fusion/{ObliqueProjection,ArcReference,ArcStudy,ArcEvidence}.swift)
      fi
      if [[ "$audit" == 1 ]]; then
        extras+=(-DMVPASS_TRACK_AUDIT evaluation/heads/fusion/TrackAudit.swift)
      fi
      if [[ "$gaps" == 1 ]]; then
        extras+=(-DMVPASS_GAPS evaluation/heads/fusion/GalleryGaps.swift)
      fi
      case "$kind" in
        region-check) entry=fusion/RegionChecks; extras+=(-DMVPASS_SUPPORT_TEST) ;;
        paired|paired-scale) extras+=(-DMVPASS_DIRECT_TRACE) ;;
      esac
    elif [[ "$kind" == region-check ]]; then
      exit 2
    fi
    if [[ "$kind" == paired-scale || "$kind" == paired-check ]]; then
      extras+=(evaluation/heads/fusion/ScalePlan.swift)
    fi
    if [[ "$kind" == paired-scale ]]; then extras+=(-DMVPASS_SCALE_REPLAY); fi
    if [[ "$kind" == surface-motion || "$kind" == paired-check ]]; then
      extras+=(evaluation/heads/fusion/NativeSurface.swift)
    fi
    if [[ "$kind" == paired-check ]]; then
      extras+=(evaluation/heads/fusion/{SurfaceChecks,SurfaceNoiseChecks}.swift)
    fi
    if [[ "$kind" == surface-motion ]]; then extras+=(-DMVPASS_SURFACE_REPLAY); fi
    if [[ "$depth_enrollment" == 1 ]]; then extras+=(-DMVPASS_ENROLLMENT_SURFACE); fi
    if [[ "$residual" == 1 ]]; then extras+=(-DMVPASS_RESIDUAL_STUDY); fi
    if [[ "$native_veto" == 1 ]]; then extras+=(-DMVPASS_NATIVE_VETO); fi
    if [[ "$cadence" != 0 ]]; then
      extras+=(-DMVPASS_NEUTRAL_CADENCE evaluation/heads/fusion/{NeutralCadence,NeutralAdmission}.swift)
      if [[ "$cadence" == 2 ]]; then extras+=(-DMVPASS_OMIT_UNUSED_VIEWS); fi
    fi
    if [[ "$kind" == paired-motion || "$kind" == surface-motion ]]; then
      entry=Motion
      if [[ "$admission" == 4 ]]; then
        entry=fusion/FrontSignal
        extras+=(-DMVPASS_ENROLLMENT_AUDIT evaluation/heads/fusion/ExposureControl.swift)
      elif [[ "$admission" == 1 ]]; then
        entry=fusion/EnrollmentAudit
        extras+=(-DMVPASS_ENROLLMENT_AUDIT evaluation/heads/fusion/ExposureControl.swift)
      elif [[ "$admission" == 2 || "$admission" == 3 ]]; then
        entry=fusion/AdmissionGallery
        if [[ "$admission" == 3 ]]; then entry=fusion/DeferredAdmission; fi
        extras+=(-DMVPASS_GALLERY_AUDIT -DMVPASS_ENROLLMENT_AUDIT evaluation/heads/fusion/{AdmissionEvidence,ExposureControl}.swift)
        if [[ "$causes" == 1 ]]; then
          extras+=(-DMVPASS_GALLERY_CAUSES evaluation/heads/fusion/{GalleryReasons,GalleryGaps}.swift)
        fi
      fi
      extras+=(-DMVPASS_PAIRED_REPLAY evaluation/heads/{Depth,Session,fusion/CaptureProof}.swift)
    fi
    ;;
  motion) entry=Motion; extras=(evaluation/heads/{Depth,Session}.swift) ;;
  *) exit 2 ;;
esac
save=0
if [[ "${1:-}" == --build-only ]]; then
    [[ $# == 2 ]] || exit 2
    mkdir -m 700 -- "$2"
    work=$(cd "$2" && pwd)
    save=1
else
    work=$(mktemp -d)
fi
cleanup_replay_build() {
    rm -f "$work"/{Vision.swift,embed.o,pad.o}
    if [[ "$save" != 2 ]]; then
        rm -f "$work"/{run,libonnxruntime.1.dylib,face_recognition_sface_2021dec_int8.onnx,minifasnet_v2.onnx}
        rmdir "$work"
    fi
}
trap cleanup_replay_build EXIT
ln -s "$lib/libonnxruntime.dylib" "$work/libonnxruntime.1.dylib"
ln -s "$PWD/.local/lab/face_recognition_sface_2021dec_int8.onnx" "$work/"
ln -s "$PWD/.local/motion/minifasnet_v2.onnx" "$work/"
headers=.local/lab/onnxruntime.xcframework/ios-arm64/onnxruntime.framework/Headers
sed '/^final class FeedView/,$d' ipad/FacePass/VisionFrame.swift > "$work/Vision.swift"
clang++ -O3 -std=c++17 -I"$headers" -c ipad/Lab/SFace.cpp -o "$work/embed.o"
clang++ -O3 -std=c++17 -I"$headers" -c ipad/Pilot/Presentation.cpp -o "$work/pad.o"
swiftc -j 1 -O -DMVPASS_DEVICE_BENCH -DMVPASS_FACE_TRIAL -import-objc-header ipad/Pilot/FaceModels.h \
    ipad/Sources/FacePassCore/Engine.swift ipad/Lab/{TrialFlow,TrialAttendance,Embedder}.swift \
    ipad/Pilot/{CircularEnrollment,RGBInput,RGBPresence,RelativeDepth,PresentationCheck,RGBSession,PresentationModel}.swift \
    "$work/Vision.swift" evaluation/heads/{Frames,Gallery,Order,Sampler}.swift "evaluation/heads/$entry.swift" ${extras[@]+"${extras[@]}"} \
    "$work/pad.o" "$work/embed.o" -L"$lib" -lonnxruntime -lc++ -Xlinker -rpath -Xlinker "$work" -o "$work/run"
if [[ "$save" == 1 ]]; then
    save=2
    shasum -a 256 "$work/run"
else
    "$work/run" "$@"
fi
