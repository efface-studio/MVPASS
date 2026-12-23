"""Compare paired fixture-only runs without accepting any participant records."""

import argparse
import json
import math
import re
from collections import Counter
from pathlib import Path

from metrics import summary

WIDTHS = [55, 75, 92, 108, 132, 160, 260]
POSITIONS = {
    (width, i, mirror)
    for width in WIDTHS
    for i in range(30)
    for mirror in (True, False)
}


def paired_runtime(runs):
    """Signed build targets label their hardware class, never a device ID.

    Original RGB reports have no runtime tag. They remain readable together
    but cannot be mixed with the new iOS files or attributed to a device.
    """
    if all("runtime" not in r for r in runs):
        return None
    runtime = runs[0].get("runtime")
    if (
        not isinstance(runtime, dict)
        or set(runtime) != {"platform", "os", "model"}
        or not all(isinstance(s, str) for s in runtime.values())
        or not re.fullmatch(r"[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}", runtime["os"])
        or any(r.get("runtime") != runtime for r in runs)
    ):
        raise ValueError("비교할 실행 환경과 기기의 모델·OS 버전을 확인하세요.")
    valid = (
        runtime["platform"] == "ios-device"
        and re.fullmatch(r"i(?:Phone|Pad)[0-9]{1,3},[0-9]{1,3}", runtime["model"])
    ) or (runtime["platform"] == "ios-simulator" and runtime["model"] == "simulator")
    if not valid:
        raise ValueError("알 수 없는 기기 정보입니다.")
    return runtime


def timings(series):
    if not all(type(v) in (float, int) and math.isfinite(v) and v >= 0 for v in series):
        raise ValueError("잘못된 성능 측정값입니다.")
    return {
        k: round(v, 5) if isinstance(v, float) else v
        for k, v in summary(series).items()
    }


def counts(rows):
    return {
        "frames": len(rows),
        "single_face": sum(r["faces"] == 1 for r in rows),
        "usable": sum("embed" in r for r in rows),
    }


def aggregate(runs, variant):
    if not runs:
        raise ValueError("실행 결과가 없습니다.")
    rows = []
    for run in runs:
        part = run["rows"]
        if (
            run["variant"] != variant
            or len(part) != len(POSITIONS)
            or {(r["px"], r["n"], r["mirror"]) for r in part} != POSITIONS
        ):
            raise ValueError("같은 버전, 얼굴 폭, 이동 위치와 반전 조건을 확인하세요.")
        if (
            len(run["embed"]) != 100
            or len(run["search"]) != 35
            or len(run["thermal"]) != 2
        ):
            raise ValueError("측정 횟수가 부족합니다.")
        for row in part:
            if (
                type(row["mirror"]) is not bool
                or type(row["faces"]) is not int
                or row["faces"] < 0
            ):
                raise ValueError("검출 건수를 확인하세요.")
            if ("embed" in row) != (row.get("stage") == "usable") or (
                "embed" in row and (row["faces"] != 1 or "reason" in row)
            ):
                raise ValueError("추출 결과를 확인하세요.")
        rows.extend(part)
    kept = [r for r in rows if "embed" in r]
    reasons = Counter(
        r.get("reason", "no_single_face") for r in rows if "embed" not in r
    )
    if not set(reasons) <= {
        "no_single_face",
        "landmarks",
        "closer",
        "farther",
        "light",
        "blur",
        "center",
    }:
        raise ValueError("알 수 없는 탈락 사유입니다.")
    return {
        "runs": len(runs),
        "thermal": [r["thermal"] for r in runs],
        "all": counts(rows),
        "excluded": dict(reasons),
        "width_px": {
            width: {
                label: counts(
                    [r for r in rows if r["px"] == width and r["mirror"] == mirrored]
                )
                for label, mirrored in (("original", False), ("mirrored", True))
            }
            for width in WIDTHS
        },
        "times_ms": {
            "model_load": timings([r["load"] for r in runs]),
            "single_detection_all": timings([r["detect"] for r in rows]),
            "through_embedding_if_usable": timings([r["total"] for r in kept]),
            "embedding_if_usable": timings([r["embed"] for r in kept]),
            "embedding_fixed_input": timings([t for r in runs for t in r["embed"]]),
            "search_32_mean_of_20": timings([t for r in runs for t in r["search"]]),
        },
    }


def compare(before, after):
    if len(before) != len(after):
        raise ValueError("변경 전후 실행 횟수가 다릅니다.")
    return {
        "kind": "fixture_rgb_only",
        "runtime": paired_runtime([*before, *after]),
        "before": aggregate(before, "before"),
        "after": aggregate(after, "after"),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--before", type=Path, nargs="+", required=True)
    parser.add_argument("--after", type=Path, nargs="+", required=True)
    args = parser.parse_args()
    try:
        report = compare(
            [json.loads(p.read_text()) for p in args.before],
            [json.loads(p.read_text()) for p in args.after],
        )
        print(json.dumps(report, indent=2, allow_nan=False))
    except (KeyError, ValueError, TypeError, OSError, AttributeError) as error:
        parser.error("예시 이미지 측정 파일을 확인하세요. " + type(error).__name__)
