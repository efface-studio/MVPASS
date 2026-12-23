"""Offline evaluation of consented, pseudonymous scores and kiosk outcomes.

This tool has no service, image decoder or model. Run one model and hardware
configuration at a time. It prints aggregate measures only, never identifiers.
"""

import argparse
import csv
import json
import math
import re
import statistics
from collections import Counter, defaultdict
from decimal import Decimal
from itertools import groupby
from pathlib import Path

PAIR = ["trial", "split", "probe", "reference", "score"]
TRIAL = [
    "trial",
    "subject",
    "gallery",
    "condition",
    "truth",
    "faces",
    "pad",
    "rank1",
    "decision",
    "latency_ms",
    "detect_ms",
    "inference_ms",
    "search_ms",
    "memory_mb",
    "cpu_pct",
    "npu_pct",
    "thermal",
]
MEASURES = TRIAL[9:-1]
CONDITIONS = {
    "normal",
    "bright",
    "dark",
    "backlit",
    "left",
    "right",
    "up",
    "down",
    "glasses",
    "face_mask",
    "near",
    "far",
    "multiple",
    "other",
}
ATTACKS = {"print", "replay", "mask3d", "other_attack"}


def rows(path, columns):
    with Path(path).open(encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source, strict=True)
        if reader.fieldnames != columns:
            raise ValueError("CSV 머리글을 확인하세요")
        seen = set()
        for line, row in enumerate(reader, 2):
            if None in row or None in row.values() or row["trial"] in seen:
                raise ValueError(f"{line}행의 열 개수 또는 중복 시험 번호를 확인하세요")
            seen.add(row["trial"])
            for field in ("trial", "subject", "probe", "reference"):
                if field in row and not re.fullmatch("[a-f0-9]{32}", row[field]):
                    raise ValueError(f"{line}행의 가명 식별자 형식을 확인하세요")
            yield line, row
        if not seen:
            raise ValueError("기록이 비어 있습니다")


def number(value, lower=0, upper=math.inf):
    try:
        x = float(value)
    except (TypeError, ValueError):
        raise ValueError("수치 항목을 확인하세요") from None
    if not math.isfinite(x) or not lower <= x <= upper:
        raise ValueError("수치 범위를 확인하세요")
    return x


def rate(count, total):
    """An empty denominator is not a perfect score."""
    result = {"events": count, "n": total, "rate": count / total if total else None}
    if total and count == 0:
        # Exact one-sided limit conditional on independent Bernoulli trials.
        result["zero_events_upper95_if_independent"] = -math.expm1(math.log(0.05) / total)
    return result


def summary(values):
    ordered = sorted(v for v in values if v is not None)
    n = len(ordered)
    if not n:
        return {"n": 0, "mean": None, "p95": None}
    return {"n": n, "mean": statistics.fmean(ordered), "p95": ordered[(95 * n + 99) // 100 - 1]}


def eer(samples):
    """Sweep tied scores as one group, then interpolate the adjacent ROC points."""
    positives = sum(same for _, same in samples)
    negatives = len(samples) - positives
    if not positives or not negatives:
        return None
    fp = tp = 0
    old_fmr, old_fnmr = 0.0, 1.0
    for _, group in groupby(sorted(samples, reverse=True), key=lambda item: item[0]):
        for _, same in group:
            tp += int(same)
            fp += int(not same)
        fmr, fnmr = fp / negatives, (positives - tp) / positives
        if fmr >= fnmr:
            fraction = (old_fnmr - old_fmr) / (fmr - old_fmr + old_fnmr - fnmr)
            return old_fmr + fraction * (fmr - old_fmr)
        old_fmr, old_fnmr = fmr, fnmr
    raise ValueError("점수 분포를 확인하세요")


def compare(samples, threshold):
    genuine = [s for s, same in samples if same]
    impostors = [s for s, same in samples if not same]
    if not genuine or not impostors:
        raise ValueError("각 집합에 본인과 타인 쌍이 모두 필요합니다")
    return {
        "fmr": rate(sum(s >= threshold for s in impostors), len(impostors)),
        "fnmr": rate(sum(s < threshold for s in genuine), len(genuine)),
        "tar": rate(sum(s >= threshold for s in genuine), len(genuine)),
        "eer_interpolated": eer(samples),
    }


def verification(path, target_fmr):
    # Cosine comparisons use >=. Reject the entire first excluded tie, without
    # looking at test scores. Never publish a threshold to the kiosk.
    target = number(target_fmr, 0, 1)
    if target >= 1:
        raise ValueError("목표 FMR은 1 미만이어야 합니다")
    scores = {"dev": [], "test": []}
    subjects = {name: set() for name in scores}
    for line, r in rows(path, PAIR):
        group = r["split"]
        if group not in scores:
            raise ValueError(f"{line}행의 분할을 확인하세요")
        subjects[group].update([r["probe"], r["reference"]])
        scores[group].append((number(r["score"], -1, 1), r["probe"] == r["reference"]))
    if subjects["dev"] & subjects["test"]:
        raise ValueError("보정과 검증 집합의 참여자가 겹칩니다")
    wrong = sorted([s for s, same in scores["dev"] if not same], reverse=True)
    if not wrong:
        raise ValueError("보정 집합의 타인 비교가 필요합니다")
    allowed = int(Decimal(str(target)) * len(wrong))
    threshold = math.nextafter(wrong[allowed], math.inf)
    if threshold > 1:
        raise ValueError("코사인 범위 안에서 목표를 충족하는 기준이 없습니다")
    dev = compare(scores["dev"], threshold)
    test = compare(scores["test"], threshold)
    return {
        "target_fmr": target,
        "dev_threshold_float64": threshold,
        "sample_counts": {k: len(v) for k, v in subjects.items()},
        "dev": dev,
        "test": test,
        "test_observed_target_met": test["fmr"]["rate"] <= target,
        "deployment_approved": False,
    }, subjects["dev"]


def check_trial(r):
    if not re.fullmatch(r"[1-9]\d{0,8}", r["gallery"]):
        raise ValueError("등록 인원")
    if r["condition"] not in CONDITIONS or r["truth"] not in ATTACKS | {
        "known",
        "unknown",
        "multiple",
    }:
        raise ValueError("촬영 조건 또는 정답")
    if r["faces"] not in {"0", "1", "2+"} or r["pad"] not in {"live", "attack", "skip"}:
        raise ValueError("얼굴 검출 또는 위조 판정")
    if r["rank1"] not in {"correct", "wrong", "none", "skip"} or r["decision"] not in {
        "accept",
        "reject",
    }:
        raise ValueError("검색 결과 또는 최종 판정")
    if r["truth"] != "known" and r["rank1"] == "correct":
        raise ValueError("정답 후보")
    if r["thermal"] not in {"", "nominal", "fair", "serious", "critical"}:
        raise ValueError("발열 단계")
    for key in MEASURES:
        r[key] = number(r[key], upper=100 if key.endswith("_pct") else 1e9) if r[key] else None
    if r["latency_ms"] is None:
        raise ValueError("전체 지연 시간")
    if any((r[key] or 0) > r["latency_ms"] for key in ("detect_ms", "inference_ms", "search_ms")):
        raise ValueError("단계별 지연 시간")
    return r


def measure(samples):
    def portion(subset, predicate):
        return rate(sum(predicate(r) for r in subset), len(subset))

    known = [r for r in samples if r["truth"] == "known"]
    strangers = [r for r in samples if r["truth"] == "unknown"]
    real = known + strangers
    bona_fide = [r for r in real if r["pad"] != "skip"]
    searched = [r for r in known if r["rank1"] != "skip"]
    nonmates = [r for r in strangers if r["rank1"] != "skip"]
    multiple = [r for r in samples if r["truth"] == "multiple"]
    attacks = {}
    for name in sorted(ATTACKS):
        group = [r for r in samples if r["truth"] == name]
        if group:
            attacks[name] = {
                "apcer": portion(
                    [r for r in group if r["pad"] != "skip"], lambda r: r["pad"] == "live"
                ),
                "no_pad_decision": portion(group, lambda r: r["pad"] == "skip"),
                "attack_accepted": portion(group, lambda r: r["decision"] == "accept"),
            }
    return {
        "attempts": len(samples),
        "subjects": len({r["subject"] for r in samples}),
        "detected_one": portion(real, lambda r: r["faces"] == "1"),
        "bpcer": portion(bona_fide, lambda r: r["pad"] == "attack"),
        "no_pad_decision": portion(real, lambda r: r["pad"] == "skip"),
        "attacks": attacks,
        "fpir": portion(nonmates, lambda r: r["rank1"] == "wrong"),
        "fnir_rank1": portion(searched, lambda r: r["rank1"] != "correct"),
        "far": portion(strangers, lambda r: r["decision"] == "accept"),
        "frr": portion(known, lambda r: r["decision"] == "reject"),
        "wrong_member_accepted": portion(
            known, lambda r: r["decision"] == "accept" and r["rank1"] != "correct"
        ),
        "tar": portion(known, lambda r: r["decision"] == "accept" and r["rank1"] == "correct"),
        "within_1s_correct": portion(
            known,
            lambda r: (
                r["decision"] == "accept" and r["rank1"] == "correct" and r["latency_ms"] <= 1000
            ),
        ),
        "multiple_accepted": portion(multiple, lambda r: r["decision"] == "accept"),
        # Retain unsafe outcomes in the denominators, even if an earlier
        # pipeline stage was skipped. Never discard a failed security test.
        "unsafe_accept": portion(
            samples,
            lambda r: (
                r["decision"] == "accept"
                and (
                    r["faces"] != "1"
                    or r["pad"] != "live"
                    or r["rank1"] not in {"correct", "wrong"}
                )
            ),
        ),
        "performance": {key: summary(r[key] for r in samples) for key in MEASURES},
        "thermal": dict(Counter(r["thermal"] for r in samples if r["thermal"])),
    }


def identification(path, exclude=()):
    by_size = defaultdict(list)
    for line, r in rows(path, TRIAL):
        if r["subject"] in exclude:
            raise ValueError("보정 참여자를 최종 검증에 포함할 수 없습니다")
        try:
            trial = check_trial(r)
        except ValueError as error:
            raise ValueError(f"{line}행의 {error} 확인 필요") from None
        by_size[trial["gallery"]].append(trial)
    output = {}
    for key, samples in by_size.items():
        by_condition = defaultdict(list)
        for s in samples:
            by_condition[s["condition"]].append(s)
        output[key] = {
            "all": measure(samples),
            "by_condition": {k: measure(v) for k, v in by_condition.items()},
        }
    return output


def main():
    parser = argparse.ArgumentParser(description="얼굴 평가용 가명 시험 기록의 오프라인 집계")
    parser.add_argument("--pairs", type=Path)
    parser.add_argument("--target-fmr", type=float)
    parser.add_argument("--trials", type=Path)
    args = parser.parse_args()
    if bool(args.pairs) != (args.target_fmr is not None) or not (args.pairs or args.trials):
        parser.error("--pairs와 --target-fmr을 함께 지정하거나 --trials를 지정하세요")
    results = {}
    excluded = set()
    try:
        if args.pairs:
            results["verification"], excluded = verification(args.pairs, args.target_fmr)
        if args.trials:
            results["identification"] = identification(args.trials, excluded)
        print(json.dumps(results, indent=2, ensure_ascii=False, allow_nan=False))
    except (ValueError, OSError, csv.Error) as error:
        parser.error(
            str(error)
            if isinstance(error, ValueError) and not isinstance(error, UnicodeError)
            else "원본 파일 형식 또는 접근 권한을 확인하세요"
        )


if __name__ == "__main__":
    main()
