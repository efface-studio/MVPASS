import motion
import pytest


def replay(windows=False):
    for scene, index in motion.trials():
        for frame in range(motion.FRAMES):
            key = f"{scene}-{index}-{frame}"
            method = "1920" if windows else motion.mode(index, frame)
            yield [key, method, "none", "2000", "none"]


def test_retry_phase_varies_with_arrival():
    for index in range(3):
        assert [n for n in range(12) if motion.mode(index, n) == "retry"] == list(
            range(index, 12, 3)
        )


@pytest.mark.parametrize("windows", [False, True])
def test_only_first_exact_read_counts_and_misses_stay_in_denominator(windows):
    rows = list(replay(windows))
    for index in (1, 3, 12 + 3, 24 + 7, 36 + 11):
        rows[index - 1][2] = rows[index][2] = rows[index][4] = "read"
    rows[48][2] = "read"
    rows[-1][2] = "wrong"
    result = motion.summarize(iter(rows), windows=windows)
    assert result["all"] == {
        "trials": 144,
        "by_frame": {"1": 0, "4": 2, "8": 3, "12": 4},
        "last_first_read_frame": 12,
        "missed": 140,
    }
    assert result["without_confirmation"]["all"]["missed"] == 139
    assert result["without_confirmation"]["withheld_frames"]["invalid"] == 143
    assert result["scene"]["approach"]["missed"] == 20
    assert result["scene"]["focus"]["last_first_read_frame"] is None
    assert result["withheld_frames"] == {"two": 144, "mixed": 144, "invalid": 144}


@pytest.mark.parametrize("bad", ["order", "mode", "truncated", "extra", "timing"])
def test_invalid_sequences_fail(bad):
    rows = list(replay())
    if bad == "order":
        rows[0], rows[1] = rows[1], rows[0]
    if bad == "mode":
        rows[1][1] = "retry"
    if bad == "truncated":
        rows.pop()
    if bad == "extra":
        rows.append(rows[0])
    if bad == "timing":
        rows[0][3] = "-42"
    with pytest.raises(ValueError):
        motion.summarize(iter(rows))


@pytest.mark.parametrize("index, value", [(5, "wrong"), (-1, "read"), (-145, "wrong")])
def test_unsafe_selection_anywhere_fails_even_after_a_match(index, value):
    rows = list(replay())
    rows[0][2] = rows[1][2] = rows[1][4] = "read"
    rows[index][4] = value
    with pytest.raises(ValueError, match="unexpected selection"):
        motion.summarize(iter(rows))


@pytest.mark.parametrize("first", [0, 1, 12])
def test_cannot_confirm_without_a_matching_previous_frame_in_this_visit(first):
    rows = list(replay())
    rows[11][2] = "read"
    rows[first][2] = rows[first][4] = "read"
    with pytest.raises(ValueError, match="consecutive"):
        motion.summarize(iter(rows))


def test_windows_hd_does_not_mix_with_fhd_replay():
    rows = list(replay(windows=True))
    for row in rows:
        row[1] = "1280"
    summary = motion.summarize(iter(rows), windows=True, width=1280)
    assert summary["all"]["missed"] == 144
    rows[-1][1] = "1920"
    with pytest.raises(ValueError):
        motion.summarize(iter(rows), windows=True, width=1280)


def test_windows_comparison_finds_regressions_even_with_equal_totals():
    before, after = list(replay(windows=True)), list(replay(windows=True))
    for rows, ends in ((before, [1, 15, 25, 37]), (after, [3, 13, 25, 49])):
        for end in ends:
            rows[end - 1][2] = rows[end][2] = rows[end][4] = "read"
    delta = motion.compare_trials(iter(before), iter(after), 1920, windows=True)
    assert {
        key: delta[key] for key in ("gained", "lost", "earlier", "same", "later")
    } == {"gained": 1, "lost": 1, "earlier": 1, "same": 1, "later": 1}


def test_mobile_hd_checks_both_size_and_retry_schedule():
    rows = list(replay())
    for row in rows:
        row[1] = "1280-" + row[1]
    delta = motion.compare_trials(iter(rows), iter(rows), 1280, windows=False)
    assert delta["after"]["all"]["missed"] == 144
    assert delta["lost"] == 0 and delta["gained"] == 0
    with pytest.raises(ValueError):
        motion.summarize(iter(rows))
    rows[0][1] = "1280-raw"
    with pytest.raises(ValueError):
        motion.summarize(iter(rows), width=1280)
