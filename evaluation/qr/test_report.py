import pytest
from report import summarize

CASES = {"plain-132-0": True, "soft-84-0": True, "two-240-0": False}
ROWS = [
    ["plain-132-0", "1920", "read", "500"],
    ["soft-84-0", "1920", "none", "1000"],
    ["two-240-0", "1920", "none", "4500"],
]


def test_counts_include_misses_and_rejections():
    result = summarize(CASES, ROWS, ("1920",))["1920"]
    assert result["read"] == [1, 2]
    assert result["withheld"] == [1, 1]
    assert result["scene"]["soft"] == [0, 1]
    assert result["width_at_1080p"]["132"] == [1, 1]
    assert result["mean_ms"] == 2
    assert result["p95_ms"] == 4.5


def test_wrong_selection_is_not_a_rejection_or_a_correct_read():
    rows = [[key, size, "wrong", elapsed] for key, size, _, elapsed in ROWS]
    result = summarize(CASES, rows, ("1920",))["1920"]
    assert result["read"] == [0, 2]
    assert result["wrong_on_valid"] == 2
    assert result["withheld"] == [0, 1]


@pytest.mark.parametrize(
    "rows",
    [
        ROWS[:-1],
        [*ROWS, ROWS[0]],
        [*ROWS[:2], ["two-240-0", "1920", "read", "100"]],
        [*ROWS[:2], ["two-240-0", "1920", "none", "-1"]],
        [*ROWS[:2], ["two-240-0", "1280", "none", "1"]],
        [*ROWS[:2], ["other", "1920", "none", "1"]],
    ],
)
def test_incomplete_and_corrupt_replays_fail(rows):
    with pytest.raises(ValueError):
        summarize(CASES, rows, ("1920",))
