"""Aggregate fixed-frame diagnostics only. This is not a participant trial."""

import argparse
import csv
import json
import math
from collections import Counter, defaultdict
from io import StringIO
from pathlib import Path
from statistics import median

from capture_report import paired_runtime
from metrics import summary

FRAMES = {1080: (50, 55, 60, 75, 92, 132, 200), 720: (33, 37, 40, 55, 92)}
SCENES = (
    "standard",
    "dim",
    "glare",
    "blur",
    "two",
    "empty",
    "dark",
    "clipped",
    "occluded",
    "shift",
)
STREAM = ("shift", "still", "missing", "ambiguous", "multiple")
TARGETS = (50, 55, 60)
RUNTIMES = {"macos", "android_emulator", "android", "windows"}
RGB = "width,height,px,sample,count,reason,ms"
NATIVE = RGB + ",scene,path,detail"
NATIVE_CASES = (
    [(w, px, "standard") for w in FRAMES for px in FRAMES[w]]
    + [(1080, px, "standard") for px in (100, 160)]
    + [(1080, 92, s) for s in ("dim", "glare", "walk")]
    + [(1080, 132, s) for s in ("two", "empty", "blur", "dark", "occluded", "clipped")]
)
RANGE = (
    RGB
    + ",scene,box,eyes,confidence,quality,passive,similarity,detect,refine,pad,extract"
)
FLOW = "px,sample,scene,full,offered,processed,embeddings,retries,result,candidate,ms,from_usable,work,search"
REASONS = {
    "usable",
    "absent",
    "multiple",
    "changed",
    "border",
    "distance",
    "geometry",
    "light",
    "focus",
}
HOLD = {"passive_risk", "independent_pad_required"}
RESULTS = HOLD | {
    "more",
    "clock",
    "quality",
    "multiple",
    "changed",
    "duplicate",
    "unknown",
    "ambiguous",
}


def rows(path, schema):
    stream = (
        path
        if isinstance(path, StringIO)
        else path.open(encoding="utf-8-sig", newline="")
    )
    with stream as source:
        data = csv.DictReader(source)
        header = schema.split(",")
        if data.fieldnames != header:
            raise ValueError("열 구성이 일치하지 않습니다.")
        for row in data:
            if None in row or any(not x for x in row.values()):
                raise ValueError("입력 행을 확인하세요.")
            parsed = {}
            for key, value in row.items():
                if key in {"reason", "result", "overview", "refined"} or (
                    schema == NATIVE and key in {"scene", "path", "detail"}
                ):
                    parsed[key] = value
                elif key in {
                    "width",
                    "height",
                    "px",
                    "sample",
                    "count",
                    "scene",
                    "full",
                    "offered",
                    "processed",
                    "embeddings",
                    "retries",
                    "candidate",
                }:
                    parsed[key] = int(value)
                else:
                    parsed[key] = float(value)
                    if not math.isfinite(parsed[key]):
                        raise ValueError("유한한 값이 필요합니다.")
            yield parsed


def duration(numbers):
    values = summary(numbers)
    return {k: round(v, 3) if isinstance(v, float) else v for k, v in values.items()}


def frame_summary(records, reference):
    usable = [r for r in records if r["reason"] == "usable"]
    stats = {
        "n": len(records),
        "single": sum(r["count"] == 1 for r in records),
        "usable": len(usable),
        "rejected": dict(
            Counter(r["reason"] for r in records if r["reason"] != "usable")
        ),
        "usable_ms": duration(r["ms"] for r in usable),
    }
    if not reference:
        stats["high_passive"] = sum(r["passive"] >= 0.9 for r in usable)
        for key in ("box", "eyes"):
            values = [r[key] for r in usable]
            stats[f"{key}_median_px"] = round(median(values), 3) if values else None
    return stats


def native_detail(path, count):
    """Match the two Vision paths by source frame, never by row order."""
    if not 1 <= count <= 180:
        raise ValueError("반복 횟수를 확인하세요.")
    captures = {"base": {}, "detail": {}}
    reasons = {
        "usable",
        "absent",
        "multiple",
        "light",
        "blur",
        "closer",
        "farther",
        "center",
        "landmarks",
    }
    for row in rows(path, NATIVE):
        width, px, scene = row["width"], row["px"], row["scene"]
        key = (width, px, scene, row["sample"])
        mode, stage = row["path"], row["detail"]
        if (
            (width, px, scene) not in NATIVE_CASES
            or row["height"] != width * 16 // 9
            or row["sample"] not in range(count)
            or mode not in captures
            or key in captures[mode]
            or stage not in ("primary", "recovered", "unresolved", "conflict")
            or (mode == "base" and stage != "primary")
            or row["ms"] <= 0
            or row["reason"] not in reasons
            or row["count"] < 0
            or (row["reason"] == "absent") != (row["count"] == 0)
            or (row["reason"] == "multiple") != (row["count"] > 1)
        ):
            raise ValueError("영상 조건, 경로 또는 중복 측정값을 확인하세요.")
        captures[mode][key] = row
    if any(len(items) != len(NATIVE_CASES) * count for items in captures.values()):
        raise ValueError("비교에 필요한 같은 영상의 측정값이 빠졌습니다.")

    base, detail = captures["base"], captures["detail"]
    changed = Counter()
    for key, old in base.items():
        new = detail[key]
        if old["reason"] != new["reason"]:
            changed[f"{old['reason']} -> {new['reason']}"] += 1
    return {
        "setup": "macos_vision_paired_demo_frames",
        "participants": 0,
        "camera_sessions": 0,
        "pairs": len(base),
        "changed": dict(changed),
        "detail_stages": dict(Counter(r["detail"] for r in detail.values())),
        "frame_ms": {
            mode: duration(r["ms"] for r in data.values())
            for mode, data in captures.items()
        },
        "retried_frame_ms": duration(
            r["ms"] for r in detail.values() if r["detail"] != "primary"
        ),
        "cases": {
            f"{w}/{px}/{scene}": {
                mode: frame_summary(
                    [data[(w, px, scene, i)] for i in range(count)], reference=True
                )
                for mode, data in captures.items()
            }
            for w, px, scene in NATIVE_CASES
        },
    }


def frames(path, count, *, reference=False, controls=False):
    if reference and controls:
        raise ValueError("대조 영상은 새 처리 경로에서만 측정합니다.")
    if controls:
        expected = {
            (1080, px, scene, n)
            for px in (55, 132)
            for scene in range(1, len(SCENES))
            for n in range(count)
        }
    else:
        expected = {
            (w, p, 0, n) for w in FRAMES for p in FRAMES[w] for n in range(count)
        }
    by_size = defaultdict(list)
    target = []
    for r in rows(path, RGB if reference else RANGE):
        w, p, s = r["width"], r["px"], r.get("scene", 0)
        key = (w, p, s, r["sample"])
        if key not in expected or r["height"] * 9 != w * 16:
            raise ValueError("프레임 크기 또는 중복 표본을 확인하세요.")
        expected.remove(key)
        reason = r["reason"]
        if r["ms"] <= 0 or r["count"] < 0 or (reason == "usable" and r["count"] != 1):
            raise ValueError("검출 개수 또는 시간을 확인하세요.")
        if reference:
            if reason not in {
                "absent",
                "multiple",
                "usable",
                "closer",
                "farther",
                "center",
                "landmarks",
                "light",
                "blur",
            }:
                raise ValueError("기존 측정 단계를 확인하세요.")
        else:
            if (
                reason not in REASONS
                or r["count"] not in (0, 1, 2)
                or (reason == "absent") != (r["count"] == 0)
                or (reason == "multiple") != (r["count"] == 2)
                or not 0 <= r["quality"] <= 1
                or not 0 <= r["confidence"] <= 1
                or any(
                    not 0 <= r[key] <= r["ms"]
                    for key in ("detect", "refine", "pad", "extract")
                )
                or not 0 <= r["passive"] <= 1
                or not -1 <= r["similarity"] <= 1
            ):
                raise ValueError("모델 결과를 확인하세요.")
            if (reason == "usable") != (r["extract"] > 0):
                raise ValueError("특징 추출 단계가 일치하지 않습니다.")
            if reason == "usable" and not (
                r["box"] >= 32
                and r["eyes"] >= 14
                and r["confidence"] >= 0.8
                and r["quality"] > 0
            ):
                raise ValueError("필수 특징점이나 원본 화소가 부족합니다.")
            if s in (3, 4, 5, 6, 7, 8) and reason == "usable":
                raise ValueError("부적합 영상에서 특징이 생성됐습니다.")
            if (s == 4 and (r["count"] != 2 or reason != "multiple")) or (
                s == 5 and (r["count"] != 0 or reason != "absent")
            ):
                raise ValueError("음성 대조군 검출 개수를 확인하세요.")
        by_size[f"{w}/{p}" if not controls else f"{SCENES[s]}/{p}"].append(r)
        if not s and w == 1080 and p in TARGETS:
            target.append(r)
    if expected:
        raise ValueError(f"누락된 프레임이 {len(expected)}개입니다.")
    result = {k: frame_summary(v, reference) for k, v in by_size.items()}
    if target:
        result["1080/50-60"] = frame_summary(target, reference)
        result["1080/50-60"]["original"] = sum(
            r["sample"] % 2 == 0 and r["reason"] == "usable" for r in target
        )
        result["1080/50-60"]["mirror"] = sum(
            r["sample"] % 2 == 1 and r["reason"] == "usable" for r in target
        )
        if not reference:
            for phase in ("detect", "refine", "pad", "extract"):
                result["1080/50-60"][f"{phase}_ms"] = duration(
                    r[phase] for r in target if r["reason"] == "usable"
                )
    return result


def stream_summary(records):
    matched = [r for r in records if r["candidate"]]
    # A one-frame multiple-face control is a latency sample only.
    # Across paced sequences, report the share of offered 60 Hz ticks consumed.
    offered = sum(r["offered"] for r in records)
    processed = sum(r["processed"] for r in records)
    return {
        "n": len(records),
        "candidate": len(matched),
        "restarts": sum(r["retries"] for r in records),
        "result": dict(Counter(r["result"] for r in records)),
        "offered": offered,
        "processed": processed,
        "embedding_frames": sum(r["embeddings"] for r in records),
        "processed_fraction": round(processed / offered, 5),
        "candidate_ms": duration(r["from_usable"] for r in matched),
        "from_input_ms": duration(r["ms"] for r in matched),
        "processing_ms": duration(r["work"] for r in matched),
    }


def sequences(path, count):
    expected = {
        (p, n, 0, f) for n in range(count) for p in (*TARGETS, 92, 132) for f in (0, 1)
    }
    expected.update(
        (132 if n % 2 else 55, n, s, 0) for n in range(count) for s in range(1, 5)
    )
    data = defaultdict(list)
    for r in rows(path, FLOW):
        px, n, s, full = r["px"], r["sample"], r["scene"], r["full"]
        key = (px, n, s, full)
        if key not in expected:
            raise ValueError("시퀀스 조건 또는 중복을 확인하세요.")
        expected.remove(key)
        if not (
            0 <= r["search"] <= r["work"] <= r["ms"]
            and r["ms"] > 0
            and 0 < r["processed"] <= r["offered"] <= 120
            and 0 <= r["embeddings"] <= r["processed"]
            and 0 <= r["retries"] <= r["processed"]
        ):
            raise ValueError("시퀀스 시간 또는 프레임 수를 확인하세요.")
        if r["result"] not in RESULTS or r["candidate"] != int(r["result"] in HOLD):
            raise ValueError("미확인 판정 또는 후보 통계 오류입니다.")
        if r["candidate"] and (
            s or r["embeddings"] < 3 or not (0 < r["from_usable"] <= r["ms"] <= 2000)
        ):
            raise ValueError("후보 비교에 필요한 세 표본과 대조군 결과를 확인하세요.")
        if s:
            data[STREAM[s]].append(r)
        else:
            kind = "every" if full else "spaced"
            data[f"{kind}/{px}"].append(r)
            if px in TARGETS:
                data[f"{kind}/50-60"].append(r)
    if expected:
        raise ValueError(f"누락된 시퀀스가 {len(expected)}개입니다.")
    return {k: stream_summary(items) for k, items in data.items()}


def ablation(path, count):
    """Same frames and quality gate, with and without local landmark refinement."""
    expected = {
        (p, n, s)
        for n in range(count)
        for p in (*TARGETS, 92, 132)
        for s in ((0, 3, 4, 8) if p in (55, 132) else (0,))
    }
    counts = defaultdict(Counter)
    for r in rows(path, "px,sample,scene,overview,refined"):
        p, n, s = r["px"], r["sample"], r["scene"]
        if (p, n, s) not in expected or {r["overview"], r["refined"]} - REASONS:
            raise ValueError("재검출 비교 조건과 중복을 확인하세요.")
        expected.remove((p, n, s))
        if s and r["refined"] == "usable":
            raise ValueError("재검출 후 대조군을 거부하지 못했습니다.")
        groups = [f"{SCENES[s]}/{p}"]
        if p in TARGETS and s == 0:
            groups.append("standard/50-60")
        for group in groups:
            c = counts[group]
            c["n"] += 1
            c["overview"] += int(r["overview"] == "usable")
            c["refined"] += int(r["refined"] == "usable")
    if expected:
        raise ValueError("재검출 비교 표본이 누락됐습니다.")
    return dict(counts)


def inputs(folder):
    """Only an iOS capture from the same hardware class and OS can be paired."""
    files = {}
    metadata = []
    for name in ("reference", "frames", "controls", "stream"):
        # Files saves a prefixed copy. devicectl reads the protected original.
        paths = [
            path
            for prefix in ("fixture-range-", "range-")
            if (path := folder / f"{prefix}{name}.json").is_file()
        ]
        if len(paths) != 1 or paths[0].stat().st_size > 1_048_576:
            raise ValueError("종류별로 원본 측정 파일을 한 개씩 넣어 주세요.")
        doc = json.loads(paths[0].read_text(encoding="utf-8"))
        if (
            not isinstance(doc, dict)
            or set(doc) != {"scope", "test", "runtime", "csv"}
            or doc["scope"] != "range-172-demo-only"
            or doc["test"] != name
            or not isinstance(doc["csv"], str)
        ):
            raise ValueError("앱에서 내보낸 예시 영상 측정 결과를 확인하세요.")
        metadata.append({"runtime": doc["runtime"]})
        files[name] = StringIO(doc["csv"])
    return paired_runtime(metadata), files


def run_summary(shots, controls, stream, trials):
    return {
        "frames": frames(shots, 60),
        "controls": frames(controls, 60, controls=True),
        "sequences": sequences(stream, trials),
    }


def report(reference, runs, trials, *, ios_export=None):
    if not 2 <= trials <= 180 or trials % 2:
        raise ValueError("원본과 좌우 반전을 같은 횟수로 측정하세요.")
    if ios_export is not None:
        if reference or runs or trials != 30:
            raise ValueError(
                "iOS 결과는 같은 앱의 기존·신규 경로 네 파일로 집계하세요."
            )
        runtime, files = inputs(ios_export)
        reference = files["reference"]
    elif not runs:
        raise ValueError("측정한 폴더가 필요합니다.")
    result = {
        "scope": "single_demo_crop_only_no_camera_no_live_authorization",
        "participants": 0,
        "simulated_input_hz": 60,
        "sequences_per_size": trials,
        "not_measured": [
            "physical_distance",
            "actual_camera_fps",
            "human_identification",
            "far",
            "frr",
            "tar",
            "eer",
            "real_attack_acceptance",
            "authentication_ms",
        ],
        "apple_reference": frames(reference, 60, reference=True) if reference else None,
        "runs": {},
    }
    if ios_export is not None:
        platform = "ios" if runtime["platform"] == "ios-device" else "ios_simulator"
        result["runtime"] = runtime
        result["runs"][platform] = run_summary(
            files["frames"], files["controls"], files["stream"], trials
        )
    for platform, folder in runs:
        if platform not in RUNTIMES or platform in result["runs"]:
            raise ValueError("실행 환경을 확인하세요.")
        base = Path(folder)
        result["runs"][platform] = run_summary(
            base / "frames.csv",
            base / "controls.csv",
            base / "stream.csv",
            trials,
        )
        detail = base / "ablation.csv"
        if detail.is_file():
            result["runs"][platform]["landmark_quality"] = ablation(detail, 60)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--reference", type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument(
        "--run", action="append", nargs=2, metavar=("PLATFORM", "FOLDER"), default=[]
    )
    mode.add_argument("--ios-export", type=Path)
    mode.add_argument("--detail", type=Path)
    parser.add_argument("--trials", type=int, default=30)
    options = parser.parse_args()
    print(
        json.dumps(
            native_detail(options.detail, options.trials)
            if options.detail
            else report(
                options.reference,
                options.run,
                options.trials,
                ios_export=options.ios_export,
            ),
            indent=2,
            allow_nan=False,
        )
    )
