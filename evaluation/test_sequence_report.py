import pytest
from sequence_report import (
    FHD_KIND,
    HD_KINDS,
    IOS_KIND,
    IOS_SMALL_KIND,
    KIND,
    SMALL_KIND,
    compare,
    expected,
)


def sample(variant, kind=KIND):
    batches = []
    for batch in ("even", "odd"):
        rows = []
        for control, size, position, mirror in sorted(expected(batch, kind)):
            timed = control not in ("flat", "missing") and size >= (
                108 if variant == "after" else 160
            )
            outcome = (
                {"absent": "unknown", "tie": "ambiguous"}.get(control, "match")
                if timed
                else "incomplete"
            )
            frames = 5 if timed else 20
            rows.append(
                {
                    "control": control,
                    "px": size,
                    "position": position,
                    "mirror": mirror,
                    "frames": frames,
                    "measured": frames,
                    **(
                        {
                            "width_total": frames * size,
                            "width_max": size,
                            "depth_span_total": frames * 9.4,
                        }
                        if kind in (SMALL_KIND, IOS_SMALL_KIND)
                        else {}
                    ),
                    "below_rgb": 0,
                    "below_depth": frames if not timed and control == "target" else 0,
                    "elapsed_ms": 425 if timed else 1950,
                    "work_ms": 72,
                    "outcome": outcome,
                    "samples": 3 if timed else 0,
                    "first_detected_ms": 0,
                    **({"first_usable_ms": 5, "decision_ms": 420} if timed else {}),
                }
            )
        batches.append(
            {
                "kind": kind,
                **({"resolution": [1080, 1920, 360, 640]} if kind in HD_KINDS else {}),
                "batch": batch,
                "variant": variant,
                "thermal": [0, 0],
                "rows": rows,
            }
        )
    return batches


def test_corresponding_positions_only_and_timeouts_stay_in_denominators():
    previous, current = sample("before"), sample("after")
    metrics = compare(previous, current[::-1])
    assert (
        metrics["before"]["all"]["attempts"]
        == metrics["after"]["all"]["attempts"]
        == 180
    )
    assert metrics["after"]["all"]["incomplete_all_depth_short"] == 60
    assert metrics["after"]["all"]["within_2s"] == 120
    assert metrics["after"]["controls"]["tie"] == {"ambiguous": 4}
    assert metrics["after"]["controls"]["missing"] == {"incomplete": 4}
    assert metrics["paired"]["gained"] == 60 and metrics["paired"]["lost"] == 0
    assert metrics["paired"]["after"]["match_ms"] == {"n": 60, "mean": 420, "p95": 420}
    size = metrics["after"]["by_width"][92]["original"]
    assert size["attempts"] == 30 and size["match_ms"]["p95"] is None


@pytest.mark.parametrize(
    "change",
    [
        {"decision_ms": 1},
        {"decision_ms": 100, "first_usable_ms": 325},
        {"elapsed_ms": float("nan")},
        {"samples": 2},
        {"frames": 2},
        {"outcome": "incomplete"},
        {"mirror": 1},
    ],
)
def test_inconsistent_rows_rejected(change):
    after = sample("after")
    row = next(r for r in after[0]["rows"] if r["outcome"] == "match")
    row.update(change)
    with pytest.raises(ValueError):
        compare(sample("before"), after)


def test_unsafe_control_or_missing_workload_rejected():
    a, b = sample("before"), sample("after")
    for runs in ([a[0], a[0]], a[::-1][:1], b):
        with pytest.raises(ValueError):
            compare(runs, b)
    flat = next(r for r in b[0]["rows"] if r["control"] == "flat")
    flat.update(samples=1, first_usable_ms=11)
    with pytest.raises(ValueError):
        compare(a, b)
    b = sample("after")
    next(r for r in b[0]["rows"] if r["control"] == "absent")["outcome"] = "match"
    with pytest.raises(ValueError):
        compare(a, b)
    b = sample("after")
    b[1]["rows"][1] = b[1]["rows"][0]
    with pytest.raises(ValueError):
        compare(a, b)


def test_ios_and_mac_sequence_results_are_separate():
    a, b = sample("before"), sample("after")
    sim = {"platform": "ios-simulator", "os": "27.3.0", "model": "simulator"}
    phone = {"platform": "ios-device", "os": "27.3.0", "model": "iPhone18,1"}
    for r in a + b:
        r["kind"] = IOS_KIND
    with pytest.raises(ValueError):
        compare(a, b)
    for r in a + b:
        r["runtime"] = sim
    assert compare(a, b)["runtime"] == sim
    a[0]["runtime"] = phone
    with pytest.raises(ValueError):
        compare(a, b)
    for r in a + b:
        r["runtime"] = phone
    combined = compare(a, b)
    assert combined["runtime"] == phone and combined["kind"] == IOS_KIND
    b[1]["kind"] = KIND
    with pytest.raises(ValueError):
        compare(a, b)


def test_fhd_profile_requires_complete_132px_series_and_distinct_dimensions():
    a, b = sample("before", FHD_KIND), sample("after", FHD_KIND)
    stats = compare(a, b)
    assert stats["kind"] == FHD_KIND
    assert stats["resolution"] == [1080, 1920, 360, 640]
    assert stats["after"]["all"]["attempts"] == 240
    assert stats["before"]["by_width"][132]["mirrored"]["attempts"] == 30
    with pytest.raises(ValueError):
        compare(sample("before"), b)
    with pytest.raises(ValueError):
        compare(a, sample("after"))
    b[0]["rows"] = [r for r in b[0]["rows"] if r["px"] != 132]
    with pytest.raises(ValueError):
        compare(a, b)


def test_small_face_requires_all_widths_and_native_depth_controls():
    a, b = sample("before", SMALL_KIND), sample("after", SMALL_KIND)
    stats = compare(a, b)
    assert stats["after"]["all"]["attempts"] == 420
    assert stats["max_93_pairs"]["before"]["attempts"] == 240
    assert stats["after"]["max_93"]["max_detected_width"] == 93
    assert stats["before"]["by_width"][93]["mirrored"]["mean_depth_span"] == 9.4
    assert stats["after"]["controls_93"]["tilt"] == {"incomplete": 4}
    control = next(r for r in b[0]["rows"] if r["control"] == "cylinder")
    control.update(samples=1, first_usable_ms=100)
    with pytest.raises(ValueError):
        compare(a, b)
    b = sample("after", SMALL_KIND)
    b[0]["rows"][0]["width_total"] = float("inf")
    with pytest.raises(ValueError):
        compare(a, b)
    b = sample("after", SMALL_KIND)
    b[0]["rows"] = [r for r in b[0]["rows"] if r["px"] != 93]
    with pytest.raises(ValueError):
        compare(a, b)


def test_mislabeled_dimensions_and_device_runs_rejected():
    a, b = sample("before", FHD_KIND), sample("after", FHD_KIND)
    b[1].pop("resolution")
    with pytest.raises(ValueError):
        compare(a, b)
    for invalid in (
        [1440, 1920, 480, 640],
        [1080.0, 1920, 360, 640],
        [1080, 1920, 480, 640],
    ):
        b[1]["resolution"] = invalid
        with pytest.raises(ValueError):
            compare(a, b)
    b[1]["resolution"] = a[1]["resolution"]
    for r in a + b:
        r["runtime"] = {"platform": "ios-device", "os": "27.3.0", "model": "iPhone18,1"}
    with pytest.raises(ValueError):
        compare(a, b)
    a, b = sample("before"), sample("after")
    b[1]["resolution"] = [1080, 1920, 360, 640]
    with pytest.raises(ValueError):
        compare(a, b)
    b[1]["resolution"] = [1440, 1920, 480, 640]
    assert compare(a, b)["kind"] == KIND


def test_ios_small_fixture_requires_the_same_device_and_all_controls():
    a, b = sample("before", IOS_SMALL_KIND), sample("after", IOS_SMALL_KIND)
    with pytest.raises(ValueError):
        compare(a, b)
    phone = {"platform": "ios-device", "os": "27.3.0", "model": "iPhone18,1"}
    for run in a + b:
        run["runtime"] = phone
    report = compare(a, b)
    assert report["kind"] == IOS_SMALL_KIND and report["runtime"] == phone
    assert report["after"]["by_width"][93]["original"]["attempts"] == 30
    a[1]["runtime"] = {
        "platform": "ios-simulator",
        "os": "27.3.0",
        "model": "simulator",
    }
    with pytest.raises(ValueError):
        compare(a, b)
    a[1]["runtime"] = phone
    b[1]["rows"] = [r for r in b[1]["rows"] if r["control"] != "cylinder"]
    with pytest.raises(ValueError):
        compare(a, b)


def test_small_pairs_require_every_measured_width_at_most_93_in_both_runs():
    a, b = sample("before", SMALL_KIND), sample("after", SMALL_KIND)
    over = next(r for r in b[0]["rows"] if r["control"] == "target" and r["px"] == 93)
    over["width_max"] = 93.001
    report = compare(a, b)
    assert report["before"]["max_93"]["attempts"] == 240
    assert report["after"]["max_93"]["attempts"] == 239
    assert report["max_93_pairs"]["before"]["attempts"] == 239
    assert report["max_93_pairs"]["after"]["attempts"] == 239
    over["width_max"] = 92.99
    with pytest.raises(ValueError):
        compare(a, b)
