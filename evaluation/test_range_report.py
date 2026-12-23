"""Small fabricated inputs for validation. No participants or device data."""

import json

import pytest
from range_report import (
    FLOW,
    FRAMES,
    NATIVE,
    NATIVE_CASES,
    RANGE,
    RGB,
    ablation,
    frames,
    native_detail,
    report,
    sequences,
)


def dump(path, header, lines):
    path.write_text("\n".join([header, *lines, ""]), encoding="utf-8")
    return path


def test_fixed_cohort_and_repeat_detection(tmp_path):
    shots = [
        f"{w},{w * 16 // 9},{p},{i},1,closer,12.6"
        for w in FRAMES
        for p in FRAMES[w]
        for i in range(2)
    ]
    path = dump(tmp_path / "old.csv", RGB, shots)
    result = frames(path, 2, reference=True)["1080/50-60"]
    assert result["n"] == 6 and result["single"] == 6 and result["usable"] == 0
    assert result["usable_ms"]["p95"] is None
    for invalid in [
        shots[1:],
        [*shots, shots[0]],
        [shots[0].replace("12.6", "NaN")],
        ["1,2"],
    ]:
        with pytest.raises(ValueError):
            frames(dump(path, RGB, invalid), 2, reference=True)


def test_rejected_controls(tmp_path):
    path = tmp_path / "controls.csv"

    def row(p, scene, usable=False):
        n, reason = (2, "multiple") if scene == 4 else (0, "absent")
        if usable:
            n, reason = (1, "usable")
        return (
            f"1080,1920,{p},0,{n},{reason},10,{scene},0,0,0,0,0,0,0,0,0,{int(usable)}"
        )

    data = [row(p, scene) for p in (55, 132) for scene in range(1, 10)]
    assert frames(dump(path, RANGE, data), 1, controls=True)["two/55"]["rejected"] == {
        "multiple": 1
    }
    for scene in range(3, 9):
        bad = data.copy()
        bad[scene - 1] = row(55, scene, usable=True)
        with pytest.raises(ValueError):
            frames(dump(path, RANGE, bad), 1, controls=True)


def test_sequence_time_and_hold(tmp_path):
    path = tmp_path / "stream.csv"
    cohort = [
        f"{p},0,0,{f},25,23,3,0,passive_risk,1,400,390,310,0.1"
        for p in (50, 55, 60, 92, 132)
        for f in (0, 1)
    ]
    controls = [
        f"55,0,{i},0,25,23,3,0,{reason},0,400,390,310,0.1"
        for i, reason in enumerate(("duplicate", "unknown", "ambiguous", "multiple"), 1)
    ]
    lines = cohort + controls
    result = sequences(dump(path, FLOW, lines), 1)
    assert result["spaced/50-60"]["candidate"] == 3
    assert result["spaced/50-60"]["candidate_ms"]["p95"] == 390
    assert result["missing"]["candidate_ms"]["n"] == 0
    invalid = [
        [*lines, lines[-1]],
        lines[1:],
        [lines[0].replace("25,23", "23,24"), *lines[1:]],
        [lines[0].replace(",3,0,", ",2,0,"), *lines[1:]],
        [lines[0].replace("passive_risk", "accepted"), *lines[1:]],
        [lines[0].replace(",400,", ",2001,"), *lines[1:]],
        [lines[0].replace(",390,", ",455,"), *lines[1:]],
        [
            *cohort,
            controls[0].replace("duplicate,0", "independent_pad_required,1"),
            *controls[1:],
        ],
    ]
    for data in invalid:
        with pytest.raises(ValueError):
            sequences(dump(path, FLOW, data), 1)
    with pytest.raises(ValueError):
        report(None, [], 1)


def test_ios_export_keeps_simulator_separate(tmp_path):
    runtime = {"model": "simulator", "os": "26.0.1", "platform": "ios-simulator"}

    def write(test, schema, records):
        data = {
            "scope": "range-172-demo-only",
            "runtime": runtime,
            "test": test,
            "csv": "\n".join([schema, *records, ""]),
        }
        path = tmp_path / f"fixture-range-{test}.json"
        path.write_text(json.dumps(data))
        return path, data

    shots = [
        f"{w},{w * 16 // 9},{p},{i},0,absent,11.1"
        for w in FRAMES
        for p in FRAMES[w]
        for i in range(60)
    ]
    write("reference", RGB, shots)
    write("frames", RANGE, [s + ",0,0,0,0,0,0,0,0,0,0,0" for s in shots])
    write(
        "controls",
        RANGE,
        [
            f"1080,1920,{p},{i},{'2,multiple' if s == 4 else '0,absent'},10,{s},0,0,0,0,0,0,0,0,0,0"
            for p in (55, 132)
            for s in range(1, 10)
            for i in range(60)
        ],
    )
    with pytest.raises(ValueError):
        report(None, [], 30, ios_export=tmp_path)
    path, data = write(
        "stream",
        FLOW,
        [
            f"{p},{i},0,{f},24,23,3,0,passive_risk,1,390,385,341,0.2"
            for p in (50, 55, 60, 92, 132)
            for i in range(30)
            for f in (0, 1)
        ]
        + [
            f"{132 if i % 2 else 55},{i},{s},0,24,23,3,0,unknown,0,390,385,341,0.2"
            for i in range(30)
            for s in range(1, 5)
        ],
    )
    result = report(None, [], 30, ios_export=tmp_path)
    assert result["runtime"] == runtime and list(result["runs"]) == ["ios_simulator"]
    assert result["apple_reference"]["1080/50-60"]["n"] == 180
    assert result["runs"]["ios_simulator"]["sequences"]["spaced/50-60"]["n"] == 90
    with pytest.raises(ValueError):
        report(path, [], 30, ios_export=tmp_path)
    for change in (
        {"scope": "not-fixture"},
        {"test": "frames"},
        {"csv": None},
        {"other": 1},
        {"runtime": {**runtime, "os": "26.1.0"}},
        {"runtime": {**runtime, "model": "iPhone18,1", "platform": "ios-device"}},
    ):
        path.write_text(json.dumps({**data, **change}))
        with pytest.raises(ValueError):
            report(None, [], 30, ios_export=tmp_path)


def test_landmark_comparison_retains_negative_controls(tmp_path):
    header = "px,sample,scene,overview,refined"
    data = [f"{p},0,0,geometry,usable" for p in (50, 55, 60, 92, 132)] + [
        f"{p},0,{s},usable,focus" for p in (55, 132) for s in (3, 4, 8)
    ]
    path = tmp_path / "ablation.csv"
    compared = ablation(dump(path, header, data), 1)
    assert compared["standard/50-60"] == {"n": 3, "overview": 0, "refined": 3}
    assert compared["blur/55"] == {"n": 1, "overview": 1, "refined": 0}
    for bad in (data[1:], data + [data[0]], data[:-1] + ["132,0,8,usable,usable"]):
        with pytest.raises(ValueError):
            ablation(dump(path, header, bad), 1)


def test_native_detail_compares_same_input_and_rejects_invalid_rows(tmp_path):
    path = tmp_path / "detail.csv"
    records = [
        f"{w},{w * 16 // 9},{p},0,1,{reason},12.0,{scene},{mode},{stage}"
        for mode, reason, stage in [
            ("base", "landmarks", "primary"),
            ("detail", "usable", "recovered"),
        ]
        for w, p, scene in NATIVE_CASES
    ]
    result = native_detail(dump(path, NATIVE, records[::-1]), 1)
    assert result["pairs"] == len(NATIVE_CASES)
    assert result["changed"] == {"landmarks -> usable": len(NATIVE_CASES)}
    assert result["cases"]["1080/92/walk"]["base"]["usable"] == 0
    assert result["cases"]["720/92/standard"]["detail"]["usable"] == 1
    for bad in [
        records[:-1],
        records + records[:1],
        [records[0].replace("primary", "recovered"), *records[1:]],
        [records[0].replace("landmarks", "multiple"), *records[1:]],
        [records[0].replace("12.0", "nan"), *records[1:]],
    ]:
        with pytest.raises(ValueError):
            native_detail(dump(path, NATIVE, bad), 1)
