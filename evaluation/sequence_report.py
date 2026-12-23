"""Camera-free sequence timing. Never combine these rows with field measurements."""

import argparse
import json
import math
from collections import Counter
from pathlib import Path

from capture_report import paired_runtime, timings

KIND = "mac-synthetic-sequence-v1"
IOS_KIND = "ios-synthetic-sequence-v1"
FHD_KIND = "mac-synthetic-fhd-sequence-v1"
SMALL_KIND = "mac-synthetic-small-sequence-v1"
IOS_SMALL_KIND = "ios-synthetic-small-sequence-v1"
SMALL_KINDS = (SMALL_KIND, IOS_SMALL_KIND)
HD_KINDS = (FHD_KIND, *SMALL_KINDS)
WIDTHS = (160, 108, 92)
FHD_WIDTHS = (160, 132, 108, 92)
CONTROLS = ("absent", "tie", "flat", "missing")
SMALL_CONTROLS = (*CONTROLS, "tilt", "spike", "cylinder")
SHAPE_CONTROLS = frozenset(SMALL_CONTROLS[2:])
OUTCOMES = {"match", "unknown", "ambiguous", "changed", "incomplete"}


def widths(kind):
    if kind in SMALL_KINDS:
        return (160, 132, 108, 93, 92, 90, 88)
    return FHD_WIDTHS if kind == FHD_KIND else WIDTHS


def expected(batch, kind=KIND):
    rows = {
        ("target", width, position, mirror)
        for width in widths(kind)
        for position in range(int(batch == "odd"), 30, 2)
        for mirror in (False, True)
    } | {(name, 160, 0, mirror) for name in CONTROLS for mirror in (False, True)}
    if kind in SMALL_KINDS:
        rows.update(
            (name, 93, 0, mirror) for name in SMALL_CONTROLS for mirror in (False, True)
        )
    return rows


def key(row):
    if type(row["mirror"]) is not bool or any(
        type(row[k]) is not int for k in ("px", "position")
    ):
        raise ValueError("예시 이미지의 위치 또는 크기가 잘못됐습니다.")
    return row["control"], row["px"], row["position"], row["mirror"]


def check(row):
    frames = row["frames"]
    counts = ("frames", "measured", "samples", "below_rgb", "below_depth")
    if any(type(row[k]) is not int or row[k] < 0 for k in counts):
        raise ValueError("프레임 수를 확인하세요.")
    if not (
        1 <= frames <= 20
        and row["samples"] <= row["measured"] <= frames
        and max(row["below_rgb"], row["below_depth"]) <= row["measured"]
    ):
        raise ValueError("프레임 수가 일치하지 않습니다.")
    outcome = row["outcome"]
    if outcome not in OUTCOMES or (row["control"] != "target" and outcome == "match"):
        raise ValueError("알 수 없는 판정 또는 대조군 수락입니다.")
    if row["control"] in SHAPE_CONTROLS and row["samples"]:
        raise ValueError("깊이 대조군에서 특징값을 추출했습니다.")
    if (outcome != "incomplete") != ("decision_ms" in row):
        raise ValueError("미완료 시도를 정상 판정으로 집계할 수 없습니다.")
    if ("first_usable_ms" in row) != (row["samples"] > 0):
        raise ValueError("첫 유효 프레임의 시각을 확인하세요.")
    duration = row["elapsed_ms"]
    times = [duration, row["work_ms"]] + [
        row[k]
        for k in ("first_detected_ms", "first_usable_ms", "decision_ms")
        if k in row
    ]
    if not all(
        type(v) in (float, int) and math.isfinite(v) and 0 <= v <= duration
        for v in times
    ):
        raise ValueError("시간 측정값의 범위를 확인하세요.")
    if row["measured"] and "first_detected_ms" not in row:
        raise ValueError("검출 시각이 없습니다.")
    if row["samples"] and row["first_detected_ms"] > row["first_usable_ms"]:
        raise ValueError("프레임 순서를 확인하세요.")
    # Both scanner versions require three probes at least 180 ms apart.
    # They truncate the monotonic timestamps to integer milliseconds.
    if "decision_ms" in row and (
        row["samples"] < 3
        or row["decision_ms"] < 359
        or not math.isclose(
            row["decision_ms"] + row["first_usable_ms"], duration, abs_tol=0.01
        )
    ):
        raise ValueError("연속 판정의 경과 시간이 잘못됐습니다.")


def load_runs(runs, variant, kind):
    if len(runs) != 2 or {d["batch"] for d in runs} != {"even", "odd"}:
        raise ValueError("짝수 위치와 홀수 위치를 각각 한 번씩 측정하세요.")
    rows = []
    for run in runs:
        if run["kind"] != kind or run["variant"] != variant:
            raise ValueError("시험 종류와 비교 버전을 확인하세요.")
        planned = expected(run["batch"], kind)
        # Earlier 4:3 files did not include dimensions. FHD always does.
        if kind in HD_KINDS or "resolution" in run:
            dims = run.get("resolution")
            expected_dims = (
                [1080, 1920, 360, 640] if kind in HD_KINDS else [1440, 1920, 480, 640]
            )
            if dims != expected_dims or any(type(v) is not int for v in dims):
                raise ValueError("시험 영상과 가상 깊이의 해상도를 확인하세요.")
        actual = run["rows"]
        if len(actual) != len(planned) or {key(r) for r in actual} != planned:
            raise ValueError("누락·중복된 위치 또는 대조 조건이 있습니다.")
        if len(run["thermal"]) != 2 or any(
            type(t) is not int or t not in range(4) for t in run["thermal"]
        ):
            raise ValueError("기기의 발열 상태가 잘못됐습니다.")
        for r in actual:
            check(r)
            if kind in SMALL_KINDS:
                for field, maximum in (
                    ("width_total", 1080),
                    ("depth_span_total", 735),
                ):
                    value = r.get(field)
                    if (
                        type(value) not in (int, float)
                        or not math.isfinite(value)
                        or not 0 <= value <= maximum * r["measured"]
                        or (value == 0) != (r["measured"] == 0)
                    ):
                        raise ValueError("관측한 얼굴 폭과 두 눈 간격을 확인하세요.")
                peak = r.get("width_max")
                if (
                    type(peak) not in (float, int)
                    or not 0 <= peak <= 1080
                    or peak > r["width_total"]
                    or r["width_total"] > peak * r["measured"] + 1e-6
                ):
                    raise ValueError("최대 얼굴 폭과 누적 측정값이 일치하지 않습니다.")
        rows.extend(actual)
    return rows


def summarize(rows):
    matched = [r for r in rows if r["outcome"] == "match"]
    incomplete = [r for r in rows if r["outcome"] == "incomplete"]
    geometry = {}
    if rows and "width_total" in rows[0]:
        n = sum(r["measured"] for r in rows)
        geometry = {
            "max_detected_width": round(max(r["width_max"] for r in rows), 2)
            if n
            else None,
            "mean_detected_width": round(sum(r["width_total"] for r in rows) / n, 2)
            if n
            else None,
            "mean_depth_span": round(sum(r["depth_span_total"] for r in rows) / n, 2)
            if n
            else None,
            "match_by_2s_from_start": sum(r["elapsed_ms"] <= 2000 for r in matched),
        }
    return {
        **geometry,
        "attempts": len(rows),
        "outcomes": dict(Counter(r["outcome"] for r in rows)),
        "usable": sum(r["samples"] > 0 for r in rows),
        "incomplete_no_sample": sum(r["samples"] == 0 for r in incomplete),
        "incomplete_all_depth_short": sum(
            0 < r["measured"] == r["below_depth"] for r in incomplete
        ),
        "frames": sum(r["frames"] for r in rows),
        "measured": sum(r["measured"] for r in rows),
        "below_rgb": sum(r["below_rgb"] for r in rows),
        "below_depth": sum(r["below_depth"] for r in rows),
        "within_2s": sum(r["decision_ms"] <= 2000 for r in matched),
        "match_ms": timings([r["decision_ms"] for r in matched]),
        "match_from_start_ms": timings([r["elapsed_ms"] for r in matched]),
        "match_work_ms": timings([r["work_ms"] for r in matched]),
    }


def aggregate(runs, rows):
    targets = [r for r in rows if r["control"] == "target"]
    controls = {}
    if runs[0]["kind"] in SMALL_KINDS:
        controls = {
            "max_93": summarize([r for r in targets if 0 < r["width_max"] <= 93]),
            "controls_93": {
                c: dict(
                    Counter(
                        r["outcome"]
                        for r in rows
                        if r["control"] == c and r["px"] == 93
                    )
                )
                for c in SMALL_CONTROLS
            },
        }
    return {
        "thermal": {r["batch"]: r["thermal"] for r in runs},
        "all": summarize(targets),
        "by_width": {
            size: {
                label: summarize(
                    [r for r in targets if r["px"] == size and r["mirror"] == flip]
                )
                for label, flip in (("original", False), ("mirrored", True))
            }
            for size in widths(runs[0]["kind"])
        },
        **controls,
        "controls": {
            c: dict(
                Counter(
                    r["outcome"] for r in rows if r["control"] == c and r["px"] == 160
                )
            )
            for c in CONTROLS
        },
    }


def compare(before, after):
    runtime = paired_runtime([*before, *after])
    kind = IOS_KIND if runtime else KIND
    # A fixture name does not prove it was run on a phone or simulator.
    profiles = (IOS_SMALL_KIND,) if runtime else (FHD_KIND, SMALL_KIND)
    if before and before[0]["kind"] in profiles:
        kind = before[0]["kind"]
    a = load_runs(before, "before", kind)
    b = load_runs(after, "after", kind)
    selected = [{key(r) for r in rows if r["outcome"] == "match"} for rows in (a, b)]
    common = selected[0] & selected[1]
    strict = {}
    if kind in SMALL_KINDS:
        # The detector can return a width larger than the rendered target.
        # Keep matched positions with measured support in BOTH versions,
        # including failed attempts, never only successful comparisons.
        def narrow(rows):
            return {
                key(r)
                for r in rows
                if r["control"] == "target" and 0 < r["width_max"] <= 93
            }

        narrow_pairs = narrow(a) & narrow(b)
        strict = {
            "max_93_pairs": {
                label: summarize([r for r in rows if key(r) in narrow_pairs])
                for label, rows in (("before", a), ("after", b))
            }
        }
    return {
        **strict,
        "kind": kind,
        **({"resolution": before[0]["resolution"]} if kind in HD_KINDS else {}),
        **({"runtime": runtime} if runtime else {}),
        "scope": "Fixed image and mathematical depth only. No camera or real identity trials.",
        "before": aggregate(before, a),
        "after": aggregate(after, b),
        "paired": {
            "gained": len(selected[1] - selected[0]),
            "lost": len(selected[0] - selected[1]),
            "before": summarize([r for r in a if key(r) in common]),
            "after": summarize([r for r in b if key(r) in common]),
        },
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--before", type=Path, nargs=2, required=True)
    parser.add_argument("--after", type=Path, nargs=2, required=True)
    args = parser.parse_args()
    try:
        result = compare(
            [json.loads(p.read_text()) for p in args.before],
            [json.loads(p.read_text()) for p in args.after],
        )
        print(json.dumps(result, indent=2, allow_nan=False))
    except (KeyError, ValueError, TypeError, OSError, AttributeError) as error:
        parser.error("연속 입력 시험 파일을 확인하세요. " + type(error).__name__)
