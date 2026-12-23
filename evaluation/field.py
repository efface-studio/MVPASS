"""Aggregate anonymous iPhone field measurements. Local input and output only."""

import argparse
import json
import math
from collections import Counter, defaultdict
from pathlib import Path

from metrics import rate, summary

LABELS = {
    "truth": {"known", "unknown", "print", "display", "replay", "multiple"},
    "distance": {50, 100, 150, 200},
    "pose": {"front", "left", "right", "up", "down", "walk"},
    "light": {
        "normal",
        "bright",
        "dark",
        "backlit",
        "shadow",
        "outdoor",
        "glasses",
        "expression",
    },
}


CAPTURE = (
    "videoFPS",
    "depthFPS",
    "analysisFPS",
    "facePixels",
    "maxFacePixels",
    "decisionMaxFacePixels",
    "eyePixels",
    "depthEyePixels",
)


DETAIL = ("recovered", "unresolved", "conflicts")
DEPTH = (
    "depthSmall",
    "depthSparse",
    "depthFlat",
    "depthFormat",
    "depthWaiting",
    "depthUncertain",
    "depthReady",
)


def resolution(row):
    """Last observed video and depth sizes, normalized for device rotation."""
    if "resolution" not in row:  # Legacy exports do not imply a camera mode.
        return None, None
    dims = row["resolution"]
    if (
        not isinstance(dims, list)
        or len(dims) != 4
        or any(type(v) is not int or not 0 <= v <= 32768 for v in dims)
    ):
        raise ValueError("영상과 깊이의 해상도를 확인하세요.")
    w, h, dw, dh = dims
    if (
        bool(w) != bool(h)
        or bool(dw) != bool(dh)
        or bool(w) != bool(row["frames"])
        or (dw and not w)
        or (row["probes"] and not dw)
    ):
        raise ValueError("영상·깊이 해상도와 관측 횟수가 일치하지 않습니다.")
    if h > w:
        w, h, dw, dh = h, w, dh, dw
    return (f"{w}x{h}" if w else None, f"{dw}x{dh}" if dw else None)


def check(row):
    capture = row.get("capture", {})
    if not isinstance(capture, dict):
        raise TypeError("영상 측정값을 확인하세요.")
    for name in CAPTURE:
        n = capture.get(name)
        if n is not None and (
            type(n) not in (float, int) or not 0 < n <= 32768 or not math.isfinite(n)
        ):
            raise ValueError("영상 측정값을 확인하세요.")
    for name in ("videoDrops", "depthDrops"):
        n = capture.get(name, 0)
        if type(n) is not int or n < 0:
            raise ValueError("누락 프레임 수를 확인하세요.")
    test = row["test"]
    if any(test[key] not in options for key, options in LABELS.items()):
        raise ValueError("지원하지 않는 현장 조건입니다.")
    if not (
        type(row["gallery"]) is int
        and 1 <= row["gallery"] <= 32
        and type(test["subject"]) is int
        and 1 <= test["subject"] <= row["gallery"]
    ):
        raise ValueError("참여자 번호와 등록 인원을 확인하세요.")
    if row["result"] not in {"reject", "wrong", "correct"} or (
        row["result"] == "correct" and test["truth"] != "known"
    ):
        raise ValueError("예상 대상과 실제 판정이 일치하지 않습니다.")
    for name in (
        "decisionMS",
        "elapsedMS",
        "firstFaceMS",
        "firstUsableMS",
        "observedCM",
        "frames",
        "probes",
    ):
        n = row.get(name)
        if n is not None and (type(n) is not int or n < 0):
            raise ValueError("측정값이 올바르지 않습니다.")
    for key in ("firstFaceMS", "firstUsableMS"):
        if row.get(key) is not None and (
            row.get("elapsedMS") is None or row[key] > row["elapsedMS"]
        ):
            raise ValueError("프레임 시각을 확인하세요.")
    if row.get("firstUsableMS") is not None and (
        not row.get("probes")
        or row["firstUsableMS"] < (row.get("firstFaceMS") or 0)
        or row["firstUsableMS"] + (row.get("decisionMS") or 0) > row["elapsedMS"]
    ):
        raise ValueError("인증 가능 프레임 시각을 확인하세요.")
    if row.get("decisionMS") is not None and (
        row.get("elapsedMS") is None or row["decisionMS"] > row["elapsedMS"]
    ):
        raise ValueError("측정 시각 순서를 확인하세요.")
    if (
        row.get("frames") is None
        or row.get("probes") is None
        or row["probes"] > row["frames"]
        or type(row["detected"]) is not bool
        or type(row["multiple"]) is not bool
    ):
        raise ValueError("프레임 수와 검출 결과를 확인하세요.")
    peak = capture.get("maxFacePixels")
    median = capture.get("facePixels")
    probes = capture.get("decisionMaxFacePixels")
    if peak is not None and (
        not row["detected"]
        or row["multiple"]
        or median is None
        or median > peak
        or ("resolution" in row and peak > row["resolution"][0])
    ):
        raise ValueError("관측한 최대 얼굴 폭을 확인하세요.")
    if probes is not None and (
        peak is None
        or probes > peak
        or row.get("decisionMS") is None
        or row["probes"] < 3
    ):
        raise ValueError("최종 판정에 사용한 얼굴 폭을 확인하세요.")
    if "checks" in capture:
        checks = capture["checks"]
        if (
            not isinstance(checks, dict)
            or set(checks) != set(DETAIL + DEPTH)
            or any(type(n) is not int or n < 0 for n in checks.values())
            or sum(checks[k] for k in DETAIL) > row["frames"]
            or sum(checks[k] for k in DEPTH) > row["frames"]
        ):
            raise ValueError("재검출 및 깊이 검사 수를 확인하세요.")
    if (row["detected"] and row["frames"] == 0) or (
        not row["detected"] and (row["multiple"] or row["probes"])
    ):
        raise ValueError("검출 정보가 누락되었습니다.")
    if row["result"] != "reject" and (
        not row["detected"] or row["probes"] < 3 or row.get("decisionMS") is None
    ):
        raise ValueError("승인에 필요한 측정 정보가 없습니다.")


def roc(genuine, impostor):
    """Each score is floored to 1/1000 on device. Move whole ties together."""
    bins = defaultdict(lambda: [0, 0])
    for group, records in enumerate((genuine, impostor)):
        if not isinstance(records, dict):
            raise TypeError("점수 구간을 확인하세요.")
        for key, count in records.items():
            value = int(key)
            if (
                str(value) != key
                or not -1000 <= value <= 1000
                or type(count) is not int
                or count <= 0
            ):
                raise ValueError("점수 구간과 건수를 확인하세요.")
            bins[value][group] += count
    pos, neg = sum(genuine.values()), sum(impostor.values())
    report = {"genuine": pos, "impostor": neg, "eer": None, "roc": []}
    if not pos or not neg:
        return report
    prev_x, prev_y = 0.0, 0.0
    curve = report["roc"]
    curve.append([None, 0, 0])
    tp = fp = 0
    for key, (p, n) in sorted(bins.items(), reverse=True):
        tp += p
        fp += n
        x, y = fp / neg, tp / pos
        curve.append([key / 1000, x, y])
        if report["eer"] is None and x + y >= 1:
            portion = (1 - prev_x - prev_y) / ((x - prev_x) + (y - prev_y))
            report["eer"] = prev_x + portion * (x - prev_x)
        prev_x, prev_y = x, y
    return report


def metrics(rows):
    known = [r for r in rows if r["test"]["truth"] == "known"]
    unknown = [r for r in rows if r["test"]["truth"] == "unknown"]
    correct = [r for r in known if r["result"] == "correct"]
    live = known + unknown
    # Preserve failures in every accuracy denominator. Duration samples
    # are only available for completed comparisons with a recorded start.
    from_face = [
        r["elapsedMS"] - r["firstFaceMS"]
        for r in correct
        if r.get("firstFaceMS") is not None
    ]
    return {
        "trials": len(rows),
        "no_frames": sum(r["frames"] == 0 for r in rows),
        "incomplete": sum(
            r["probes"] > 0 and r.get("decisionMS") is None for r in rows
        ),
        "multiple_seen": sum(r["multiple"] for r in rows),
        "detection": rate(sum(r["detected"] for r in rows), len(rows)),
        "usable_live": rate(sum(r["probes"] > 0 for r in live), len(live)),
        "tar": rate(len(correct), len(known)),
        "frr": rate(sum(r["result"] == "reject" for r in known), len(known)),
        "wrong_registered": rate(
            sum(r["result"] == "wrong" for r in known), len(known)
        ),
        "unknown_far": rate(
            sum(r["result"] != "reject" for r in unknown), len(unknown)
        ),
        # Distinguish a missing camera or undetected input from a rejection
        # during identification. Hardware failure must not improve security.
        "unknown_far_given_detection": rate(
            sum(r["result"] == "wrong" for r in unknown),
            sum(r["detected"] for r in unknown),
        ),
        "accepted": rate(sum(r["result"] != "reject" for r in rows), len(rows)),
        "accepted_given_detection": rate(
            sum(r["result"] != "reject" for r in rows), sum(r["detected"] for r in rows)
        ),
        "decision_ms": summary(r.get("decisionMS") for r in rows),
        "correct_ms": summary(r.get("decisionMS") for r in correct),
        "tar_within_2s": rate(
            sum(r["decisionMS"] <= 2000 for r in correct), len(known)
        ),
        "correct_from_face_ms": summary(from_face),
        "tar_from_start_within_2s": rate(
            sum(r["elapsedMS"] <= 2000 for r in correct), len(known)
        ),
        "first_face_ms": summary(r.get("firstFaceMS") for r in rows),
        "first_usable_ms": summary(r.get("firstUsableMS") for r in rows),
        "camera_to_result_ms": summary(r.get("elapsedMS") for r in rows),
        "observed_cm": summary(r.get("observedCM") for r in rows),
        "capture": {
            key: summary(r.get("capture", {}).get(key) for r in rows)
            for key in (*CAPTURE, "videoDrops", "depthDrops")
        },
        "checks": {
            key: summary(r.get("capture", {}).get("checks", {}).get(key) for r in rows)
            for key in DETAIL + DEPTH
        },
    }


def width_group(row):
    # One bin per attempt, independent of whether it was accepted. A median
    # or the final probes alone would hide people moving closer for a retry.
    width = row.get("capture", {}).get("maxFacePixels")
    if width is None:
        return "unknown"
    for limit in (93, 96, 108, 132):
        if width <= limit:
            return f"through_{limit}"
    return "above_132"


def evaluate(data):
    variant = data["variant"]
    if variant not in ("before", "after"):
        raise ValueError("비교 버전을 확인하세요.")
    comparison = data.get("comparison", "legacy")
    if comparison not in ("legacy", "five-view-small-v1"):
        raise ValueError("비교 시험 종류를 확인하세요.")
    groups = {
        key: defaultdict(list)
        for key in (
            *LABELS,
            "participant",
            "condition",
            "by_resolution",
            "by_max_face_pixels",
            "max93_by_pose",
        )
    }
    rows = data["rows"]
    if len({r["gallery"] for r in rows}) > 1:
        raise ValueError("같은 명단으로 측정한 파일만 사용하세요.")
    for r in rows:
        video, depth = resolution(r)
        check(r)
        band = width_group(r)
        groups["by_max_face_pixels"][band].append(r)
        groups["by_resolution"][f"{video or 'unknown'}/{depth or 'unknown'}"].append(r)
        t = r["test"]
        groups["truth"][t["truth"]].append(r)
        if t["truth"] == "known":
            for field in ("pose", "distance", "light"):
                groups[field][t[field]].append(r)
            groups["participant"][t["subject"]].append(r)
            if band == "through_93":
                groups["max93_by_pose"][t["pose"]].append(r)
            key = f"{t['distance']}cm/{t['pose']}/{t['light']}"
            groups["condition"][key].append(r)
    overall = metrics(rows)
    tables = {
        field: {k: metrics(group) for k, group in values.items()}
        for field, values in groups.items()
    }
    light = tables["light"]
    if "normal" in light:
        ref = light["normal"]["tar"]["rate"]
        for record in light.values():
            tar = record["tar"]["rate"]
            record["tar_drop_pp"] = (ref - tar) * 100
            record["tar_relative_drop"] = 1 - tar / ref if ref else None
    return {
        "variant": variant,
        "comparison": comparison,
        "overall": overall,
        "gallery": rows[0]["gallery"] if rows else None,
        **tables,
        "unobserved": {
            key: sorted(options - set(tables[key])) for key, options in LABELS.items()
        },
        "pair_comparison": roc(data["genuine"], data["impostor"]),
    }


def compare(before, after):
    """Only compare series with identical declared participant and condition counts."""
    a, b = evaluate(before), evaluate(after)
    if a["variant"] != "before" or b["variant"] != "after":
        raise ValueError("변경 전과 변경 후 파일 순서를 확인하세요.")

    if a["comparison"] != b["comparison"]:
        raise ValueError("시험 버전의 등록 방향과 비교 기준이 다릅니다.")

    def condition(row):
        return (row["gallery"], *(row["test"][k] for k in (*LABELS, "subject")))

    def breakdown(data):
        return Counter(condition(r) for r in data["rows"])

    def same_resolution(include_depth):
        # Same global counts can hide a change at just one distance or pose.
        def counts(rows):
            observed = Counter()
            for r in rows:
                sizes = resolution(r)[: 2 if include_depth else 1]
                if None in sizes:
                    return None
                observed[(condition(r), sizes)] += 1
            return observed

        left, right = counts(before["rows"]), counts(after["rows"])
        return None if left is None or right is None else left == right

    if not before["rows"] or breakdown(before) != breakdown(after):
        raise ValueError("비교할 시험 조건과 참여자별 횟수가 다릅니다.")

    def change(left, right):
        return None if left is None or right is None else right - left

    def delta(left, right):
        values = {
            metric: change(left[metric]["rate"], right[metric]["rate"])
            for metric in (
                "detection",
                "tar",
                "frr",
                "wrong_registered",
                "unknown_far",
                "tar_within_2s",
                "tar_from_start_within_2s",
                "accepted",
            )
        }
        for metric in ("mean", "p95"):
            values["correct_ms_" + metric] = change(
                left["correct_ms"][metric], right["correct_ms"][metric]
            )
        return values

    return {
        "before": a,
        "after": b,
        "same_video_resolution": same_resolution(include_depth=False),
        "same_video_depth_pair": same_resolution(include_depth=True),
        "after_minus_before": {
            "overall": delta(a["overall"], b["overall"]),
            **{
                group: {key: delta(val, b[group][key]) for key, val in a[group].items()}
                for group in (*LABELS, "condition", "participant")
            },
        },
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("file", type=Path)
    parser.add_argument("--after", type=Path, help="같은 조건의 변경 후 시험 파일")
    args = parser.parse_args()
    try:
        first = json.loads(args.file.read_text())
        report = (
            compare(first, json.loads(args.after.read_text()))
            if args.after
            else evaluate(first)
        )
        print(json.dumps(report, indent=2, allow_nan=False))
    except (KeyError, ValueError, TypeError, OSError, AttributeError) as error:
        parser.error("현장 시험 내보내기 형식을 확인하세요. " + type(error).__name__)
