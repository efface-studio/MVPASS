"""Synthetic score bookkeeping only. None of these cases are accuracy results."""

import csv
import json
import math

import pytest
from metrics import PAIR, TRIAL, eer, identification, rate, summary, verification


def pseudonym(index):
    return f"{index:032x}"


def write(path, header, body):
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(header)
        w.writerows(body)
    return path


def pair(index, split, probe, reference, score):
    return [pseudonym(index), split, pseudonym(probe), pseudonym(reference), score]


def pairs():
    return [
        pair(1, "dev", 1, 1, 0.9),
        pair(2, "dev", 2, 2, 0.7),
        pair(3, "dev", 1, 2, 0.6),
        pair(4, "dev", 2, 1, 0.6),
        pair(5, "test", 3, 3, 0.75),
        pair(6, "test", 4, 4, 0.55),
        pair(7, "test", 3, 4, 0.8),
        pair(8, "test", 4, 3, -0.1),
    ]


def attempt(i, truth, rank, decision, *, gallery=100, scene="normal", faces="1", pad="live"):
    return [
        pseudonym(i),
        pseudonym(i + 500),
        gallery,
        scene,
        truth,
        faces,
        pad,
        rank,
        decision,
        800 + i,
        50,
        30,
        10,
        "",
        20,
        "",
        "nominal",
    ]


def test_dev_only_threshold_and_ties(tmp_path):
    source = write(tmp_path / "scores.csv", PAIR, pairs())
    output, _ = verification(source, 0.5)
    assert output["dev_threshold_float64"] == math.nextafter(0.6, math.inf)
    assert output["dev"]["fmr"]["rate"] == 0 and output["dev"]["fnmr"]["rate"] == 0
    assert output["test"]["fmr"]["rate"] == output["test"]["fnmr"]["rate"] == 0.5
    assert output["test"]["tar"]["rate"] == 0.5
    assert output["test"]["eer_interpolated"] == 0.5
    assert not verification(source, 0)[0]["test_observed_target_met"]
    assert output["deployment_approved"] is False
    assert pseudonym(3) not in json.dumps(output)


def test_curve_empty_and_percentiles():
    assert eer([(0.9, True), (0.2, False)]) == 0
    assert eer([(0.9, False), (0.2, True)]) == 1
    assert eer([(0.1, False), (0.1, True)]) == 0.5
    assert eer([(0.1, True)]) is None
    assert summary([None]) == {"n": 0, "mean": None, "p95": None}
    assert summary(range(1, 21))["p95"] == 19
    assert rate(0, 0)["rate"] is None
    assert rate(0, 1000)["zero_events_upper95_if_independent"] == pytest.approx(1 - 0.05**0.001)


@pytest.mark.parametrize(
    "bad",
    [
        pair(9, "test", 1, 3, 0.8),
        pair(9, "test", 3, 2, 0.8),
        pair(1, "dev", 1, 2, 0.8),
        pair(9, "test", 3, 3, "NaN"),
        pair(9, "dev", 1, 2, 1.01),
        pair(9, "dev", 1, 2, 1),
        pair(9, "trial", 3, 3, 0.7),
        ["record", "dev", "name", "name", "0.8"],
    ],
)
def test_input_rejections(tmp_path, bad):
    source = write(tmp_path / "bad.csv", PAIR, pairs() + [bad])
    with pytest.raises(ValueError):
        verification(source, 0)


def test_search_final_decision_and_pad_are_separate(tmp_path):
    attempts = [
        attempt(1, "known", "correct", "accept"),
        attempt(2, "known", "wrong", "accept"),
        attempt(3, "known", "skip", "reject", faces="0", pad="skip"),
        attempt(4, "known", "skip", "reject", pad="attack"),
        attempt(5, "unknown", "wrong", "accept"),
        attempt(6, "unknown", "none", "reject"),
        attempt(7, "unknown", "wrong", "reject"),
        attempt(8, "print", "wrong", "accept"),
        attempt(9, "print", "skip", "reject", pad="attack"),
        attempt(10, "replay", "skip", "reject", pad="skip", scene="dark"),
        attempt(11, "multiple", "skip", "accept", pad="skip", faces="2+", scene="multiple"),
        attempt(12, "known", "correct", "accept", gallery=1000, scene="face_mask"),
    ]
    output = identification(write(tmp_path / "trials.csv", TRIAL, attempts))
    a = output["100"]["all"]
    assert a["far"]["rate"] == 1 / 3 and a["fpir"]["rate"] == 2 / 3
    assert a["frr"]["rate"] == 0.5 and a["fnir_rank1"]["rate"] == 0.5
    assert a["wrong_member_accepted"]["rate"] == a["tar"]["rate"] == 0.25
    assert a["within_1s_correct"]["rate"] == 0.25
    assert a["detected_one"]["rate"] == 6 / 7 and a["bpcer"]["rate"] == 1 / 6
    assert a["attacks"]["print"]["apcer"]["rate"] == 0.5
    assert a["attacks"]["replay"]["apcer"]["rate"] is None
    assert a["attacks"]["replay"]["no_pad_decision"]["rate"] == 1
    assert a["unsafe_accept"]["events"] == 1 and a["multiple_accepted"]["rate"] == 1
    assert a["performance"]["npu_pct"]["mean"] is None
    assert output["1000"]["all"]["far"]["rate"] is None
    assert output["1000"]["by_condition"]["face_mask"]["attempts"] == 1
    assert pseudonym(501) not in json.dumps(output)


def test_cannot_include_dev_subject_or_extra_columns(tmp_path):
    row = attempt(1, "known", "correct", "accept")
    path = tmp_path / "trial.csv"
    with pytest.raises(ValueError):
        identification(write(path, TRIAL, [row]), {pseudonym(501)})
    with pytest.raises(ValueError):
        identification(write(path, TRIAL + ["photo"], [row + [""]]))
    row[TRIAL.index("latency_ms")] = "inf"
    with pytest.raises(ValueError):
        identification(write(path, TRIAL, [row]))
