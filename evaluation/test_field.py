"""These fabricated rows exercise aggregation; they are not measurements."""

import json

import pytest
from field import DEPTH, DETAIL, compare, evaluate, roc


def row(
    truth="known", result="correct", ms=450, light="normal", distance=100, pose="front"
):
    return {
        "test": {
            "distance": distance,
            "pose": pose,
            "light": light,
            "truth": truth,
            "subject": 1,
        },
        "result": result,
        "gallery": 2,
        "detected": ms is not None,
        "multiple": False,
        "frames": 8,
        "probes": 3 if ms is not None else 0,
        "decisionMS": ms,
        "elapsedMS": 6000,
    }


def test_rates_and_missing_measurements():
    result = evaluate(
        {
            "variant": "after",
            "genuine": {},
            "impostor": {},
            "rows": [
                row(),
                row(result="wrong", light="dark"),
                row(result="reject", ms=None, distance=200, light="dark", pose="right"),
                row("unknown", "wrong"),
                row("unknown", "reject"),
                row("replay", "wrong"),
            ],
        }
    )
    known = result["truth"]["known"]
    assert (
        known["tar"]["rate"]
        == known["wrong_registered"]["rate"]
        == known["frr"]["rate"]
        == 1 / 3
    )
    assert result["overall"]["unknown_far"]["rate"] == 0.5
    assert result["distance"][200]["detection"]["rate"] == 0
    assert result["light"]["dark"]["tar_drop_pp"] == 100
    assert result["truth"]["replay"]["accepted"]["events"] == 1
    assert result["participant"][1]["wrong_registered"]["events"] == 1
    assert result["pose"]["right"]["decision_ms"] == {"n": 0, "mean": None, "p95": None}
    assert result["pair_comparison"]["eer"] is None
    assert "up" in result["unobserved"]["pose"]
    assert "print" in result["unobserved"]["truth"]
    json.dumps(result, allow_nan=False)


def test_ties_and_timing():
    assert roc({"400": 10}, {"400": 20})["eer"] == 0.5
    assert roc({"500": 2, "480": 1}, {"479": 2, "-10": 2})["eer"] == 0
    assert roc({"401": 1}, {"420": 2})["eer"] == 1
    data = {
        "variant": "before",
        "genuine": {},
        "impostor": {},
        "rows": [row(ms=i * 110) for i in range(1, 21)],
    }
    result = evaluate(data)["overall"]
    assert result["decision_ms"]["p95"] == 2090
    assert result["tar_within_2s"]["events"] == 18
    assert result["unknown_far"]["rate"] is None


@pytest.mark.parametrize(
    "record",
    [
        row(distance=999),
        row("unknown", "correct"),
        row(ms=-10),
        row(ms=None),
        row(pose="invalid"),
        row(light=""),
        row(ms=10000),
        row() | {"probes": 2},
    ],
)
def test_inconsistent_data(record):
    with pytest.raises(ValueError):
        evaluate({"variant": "after", "genuine": {}, "impostor": {}, "rows": [record]})


def test_matched_comparison_and_incomplete_attempts():
    valid = row() | {"firstUsableMS": 57, "firstFaceMS": 12}
    timeout = valid | {"decisionMS": None, "probes": 2, "result": "reject"}
    absent = row("unknown", "reject", None) | {"frames": 0}
    before = {
        "variant": "before",
        "genuine": {},
        "impostor": {},
        "rows": [timeout, absent],
    }
    after = {**before, "variant": "after", "rows": [valid, absent]}
    result = compare(before, after)
    assert result["before"]["overall"]["incomplete"] == 1
    assert result["after"]["overall"]["unknown_far_given_detection"]["rate"] is None
    assert result["after"]["overall"]["first_usable_ms"]["mean"] == 57
    assert result["after_minus_before"]["overall"]["tar"] == 1
    assert result["after_minus_before"]["distance"][100]["correct_ms_p95"] is None
    with pytest.raises(ValueError):
        compare(after, before)
    with pytest.raises(ValueError):
        compare(before, {**after, "rows": [row(distance=200), absent]})
    with pytest.raises(ValueError):
        evaluate({**after, "rows": [valid | {"firstUsableMS": 5900}]})
    json.dumps(result, allow_nan=False)


def test_delivered_frames_and_pixels_by_distance():
    near = row(distance=50)
    far = row(distance=200, result="reject")
    near["capture"] = {
        "videoFPS": 59.8,
        "depthFPS": 29.5,
        "analysisFPS": 9.9,
        "facePixels": 210,
        "eyePixels": 70.2,
        "depthEyePixels": 20.1,
        "videoDrops": 1,
        "depthDrops": 0,
    }
    data = {"variant": "after", "genuine": {}, "impostor": {}, "rows": [near, far]}
    report = evaluate(data)
    assert report["distance"][50]["capture"]["eyePixels"]["mean"] == 70.2
    assert report["distance"][200]["capture"]["videoFPS"]["n"] == 0
    assert report["overall"]["capture"]["depthDrops"] == {"n": 1, "mean": 0, "p95": 0}
    for bad in [
        None,
        {"videoFPS": True},
        {"analysisFPS": float("nan")},
        {"facePixels": -1},
        {"depthDrops": -1},
    ]:
        far["capture"] = bad
        with pytest.raises((TypeError, ValueError)):
            evaluate(data)


def test_camera_checks_use_only_measured_rows_and_respect_frame_count():
    current = row(distance=200, pose="right")
    checks = dict.fromkeys(DETAIL + DEPTH, 0)
    checks.update(recovered=2, unresolved=1, depthReady=3, depthSmall=2)
    current["capture"] = {"checks": checks}
    data = {"variant": "after", "genuine": {}, "impostor": {}, "rows": [row(), current]}
    report = evaluate(data)
    assert report["distance"][100]["checks"]["depthSmall"]["n"] == 0
    assert report["overall"]["checks"]["recovered"]["mean"] == 2
    assert report["pose"]["right"]["checks"]["depthReady"]["mean"] == 3
    for bad in [
        None,
        {"recovered": 1},
        dict(checks, unknown=1),
        dict(checks, depthSmall=-1),
        dict(checks, depthFlat=4),
        dict(checks, conflicts=6),
        dict(checks, recovered=True),
    ]:
        current["capture"] = {"checks": bad}
        with pytest.raises(ValueError):
            evaluate(data)


def test_capture_resolutions_group_actual_rates_without_inventing_sixty_fps():
    portrait = row() | {
        "resolution": [1080, 1920, 360, 640],
        "capture": {"videoFPS": 59.9, "depthFPS": 30, "analysisFPS": 9.8},
    }
    landscape = row() | {"resolution": [1920, 1080, 640, 360]}
    no_surface = row(result="reject", ms=None) | {"resolution": [1080, 1920, 0, 0]}
    no_camera = no_surface | {"frames": 0, "resolution": [0, 0, 0, 0]}
    old = row()
    rows = [portrait, landscape, no_surface, no_camera, old]
    before = {"variant": "before", "genuine": {}, "impostor": {}, "rows": rows}
    report = compare(before, before | {"variant": "after"})
    group = report["before"]["by_resolution"]
    assert group["1920x1080/640x360"]["trials"] == 2
    rates = group["1920x1080/640x360"]["capture"]
    assert rates["videoFPS"] == {"n": 1, "mean": 59.9, "p95": 59.9}
    assert rates["depthFPS"]["mean"] == 30
    assert rates["analysisFPS"]["mean"] == 9.8
    assert group["1920x1080/unknown"]["trials"] == 1
    assert group["unknown/unknown"]["trials"] == 2
    assert group["unknown/unknown"]["no_frames"] == 1
    assert report["same_video_resolution"] is None
    assert report["same_video_depth_pair"] is None
    assert report["before"]["overall"]["trials"] == len(rows)
    json.dumps(report, allow_nan=False)


def test_compare_resolution_by_condition_including_video_only_rows():
    near = row(distance=50) | {"resolution": [1080, 1920, 360, 640]}
    far = row(distance=200) | {"resolution": [720, 1280, 180, 320]}
    before = {"variant": "before", "genuine": {}, "impostor": {}, "rows": [near, far]}
    after = before | {
        "variant": "after",
        "rows": [far, near | {"resolution": [1920, 1080, 640, 360]}],
    }
    report = compare(before, after)
    assert report["same_video_resolution"] is True
    assert report["same_video_depth_pair"] is True

    after["rows"] = [
        near | {"resolution": far["resolution"]},
        far | {"resolution": near["resolution"]},
    ]
    report = compare(before, after)
    assert report["same_video_resolution"] is False
    assert report["same_video_depth_pair"] is False
    assert report["after_minus_before"]["overall"]["tar"] == 0

    after["rows"] = [near, far | {"resolution": [720, 1280, 360, 640]}]
    report = compare(before, after)
    assert report["same_video_resolution"] is True
    assert report["same_video_depth_pair"] is False
    after["rows"] = [
        near,
        row(distance=200, result="reject", ms=None) | {"resolution": [720, 1280, 0, 0]},
    ]
    report = compare(before, after)
    assert report["same_video_resolution"] is True
    assert report["same_video_depth_pair"] is None


@pytest.mark.parametrize(
    "dims",
    [
        None,
        [],
        "1080p",
        [1080, 1920],
        [True, 1920, 360, 640],
        [1080.0, 1920, 360, 640],
        [-1, 1920, 360, 640],
        [1080, 32769, 360, 640],
        [0, 1920, 360, 640],
        [1080, 1920, 0, 640],
        [0, 0, 0, 0],
        [1080, 1920, 0, 0],
    ],
)
def test_invalid_or_inconsistent_measured_sizes(dims):
    with pytest.raises(ValueError):
        evaluate(
            {
                "variant": "after",
                "genuine": {},
                "impostor": {},
                "rows": [row() | {"resolution": dims}],
            }
        )


def test_width_uses_every_detection_and_keeps_timeouts():
    def trial(peak, final, outcome="correct"):
        return row(pose="left", result=outcome) | {
            "firstFaceMS": 200,
            "elapsedMS": 2060,
            "capture": {
                "facePixels": 91,
                "maxFacePixels": peak,
                "decisionMaxFacePixels": final,
            },
        }

    timeout = trial(93, None, "reject") | {"probes": 1, "decisionMS": None}
    rows = [
        trial(93, 93),
        timeout,
        trial(93.1, 90),
        row(result="reject", ms=None),
        row() | {"capture": {"facePixels": 90}},
    ]
    series = {"variant": "after", "genuine": {}, "impostor": {}, "rows": rows}
    result = evaluate(series)
    bins = result["by_max_face_pixels"]
    assert sum(v["trials"] for v in bins.values()) == 5
    assert bins["unknown"]["trials"] == 2
    assert bins["through_96"]["trials"] == 1
    narrow = result["max93_by_pose"]["left"]
    assert narrow == bins["through_93"]
    assert narrow["tar"]["rate"] == 0.5
    assert narrow["tar_within_2s"]["rate"] == 0.5
    assert narrow["tar_from_start_within_2s"]["rate"] == 0
    assert narrow["correct_from_face_ms"]["p95"] == 1860
    with pytest.raises(ValueError):
        compare(
            series | {"variant": "before"},
            series | {"comparison": "five-view-small-v1"},
        )
    for bad in (
        trial(90, 90),
        trial(93, 94),
        trial(93, 90) | {"multiple": True},
        trial(93, 90) | {"resolution": [90, 120, 30, 40]},
        trial(93, 90, "reject") | {"decisionMS": None},
        trial(93, 90, "reject") | {"probes": 1},
        trial(93, float("nan")),
        trial(None, 93),
    ):
        with pytest.raises(ValueError):
            evaluate(series | {"rows": [bad]})
