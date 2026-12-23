"""Summarize the two synthetic depth suites. No RGB or identity accuracy data."""

import argparse
import json
import math
from collections import Counter, defaultdict
from pathlib import Path

SHAPES = ("plane", "cylinder", "spike", "frozen", "missing", "oval")
SPANS = {"default": (8.8, 9.3, 9.8), "alternate": (8.7, 9.1, 9.6)}
NOISE = (0, 1, 2, 4, 8)
COUNTS = {"attempts", "frames", "ready", "extracted", "completed"}


def summarize(series, variant):
    expected = {
        f"{shape}/{span}/{mm}"
        for shape in SHAPES
        for span in SPANS[variant]
        for mm in NOISE
    }
    if set(series) != expected:
        raise ValueError("작은 얼굴 시험의 모양, 눈 사이 간격, 잡음 조건을 확인하세요.")
    by_shape = defaultdict(Counter)
    by_noise = defaultdict(Counter)
    for key, row in series.items():
        shape, _, noise = key.split("/")
        if (
            set(row) != COUNTS
            or any(type(v) is not int or v < 0 for v in row.values())
            or row["attempts"] != 240
            or not 240 <= row["frames"] <= 12 * 240
            or row["completed"] > 240
            or not 3 * row["completed"]
            <= row["extracted"]
            <= row["ready"]
            <= row["frames"]
        ):
            raise ValueError(
                f"{key}의 시도, 프레임, 특징 추출과 완료 건수를 확인하세요."
            )
        if shape != "oval" and row["ready"]:
            raise ValueError(f"{key} 대조군에서 깊이 조건을 통과했습니다.")
        by_shape[shape].update(row)
        if shape == "oval":
            by_noise[noise].update(row)
    return {"by_shape": by_shape, "oval_by_noise_mm": by_noise}


def grid(data):
    if (
        data["source"] != "simulated_depth_only"
        or data["plane_frames"] != 37800
        or any(
            type(data[k]) is not int or data[k] != 0
            for k in ("confirmed", "immediate", "weak")
        )
    ):
        raise ValueError("평면 대조군을 확인하세요.")
    expected = {
        (distance, yaw) for distance in (0.5, 1, 1.5, 2) for yaw in (-30, 0, 30)
    }
    for row in data["rows"]:
        pair = row["range"], row["yaw"]
        if (
            pair not in expected
            or type(row["attempts"]) is not int
            or row["attempts"] != 60
            or type(row["passed"]) is not int
            or not 0 <= row["passed"] <= row["attempts"]
            or not math.isfinite(row["eyes_px"])
            or row["eyes_px"] <= 0
        ):
            raise ValueError("거리별 시험의 각도와 시도 횟수를 확인하세요.")
        expected.remove(pair)
    if expected:
        raise ValueError("거리별 시험에서 누락된 조건이 있습니다.")
    return data


def compare(directory: Path):
    result = {
        "comparison": "small-depth-200",
        "source": "synthetic_depth_not_a_device_or_identity_trial",
    }
    for side in ("before", "after"):
        result[side] = {
            "grid": grid(json.loads((directory / f"grid-{side}.json").read_text())),
            "narrow": {
                variant: summarize(
                    json.loads((directory / f"narrow-{side}{suffix}.json").read_text()),
                    variant,
                )
                for variant, suffix in (("default", ""), ("alternate", "-alt"))
            },
        }
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    print(
        json.dumps(
            compare(parser.parse_args().directory),
            indent=2,
            sort_keys=True,
            allow_nan=False,
        )
    )
