import held
import pytest

CASES = {"near": True, "warp-far": True, "two": False}


def sequence(near="1100", warp="0101"):
    for width in ("1280", "1920"):
        for key, bits in zip(CASES, (near, warp, "0000"), strict=True):
            pending = False
            for n, bit in enumerate(bits):
                match = pending and bit == "1"
                yield [
                    f"{key}-{n}",
                    width,
                    "read" if bit == "1" else "none",
                    str(1000 * (n + 1)),
                    "read" if match else "none",
                ]
                pending = bit == "1" and not match


def test_paired_recovery_does_not_count_nonconsecutive_or_repeated_hits_twice():
    result = held.compare(CASES, sequence(), sequence("1111", "0011"))
    for size in ("1280", "1920"):
        size_result = result[size]
        assert size_result["ordinary"]["after_first_at"] == {"2": 1, "3": 0, "4": 0}
        assert size_result["warped"] == {
            "trials": 1,
            "before": 0,
            "after": 1,
            "lost": 0,
            "later": 0,
            "after_first_at": {"2": 0, "3": 0, "4": 1},
        }
        assert size_result["rejected"] == 1
        assert size_result["after_frame"] == {
            "n": 12,
            "mean_ms": 2.5,
            "p95_ms": 4.0,
            "max_ms": 4.0,
        }


def test_report_keeps_losses_and_delays_separate():
    size = held.compare(CASES, sequence("1100", "0110"), sequence("0011", "0101"))[
        "1280"
    ]
    assert size["ordinary"]["later"] == 1
    assert size["ordinary"]["lost"] == 0
    assert size["warped"]["later"] == 0
    assert size["warped"]["lost"] == 1


@pytest.mark.parametrize(
    "n,column,value",
    [
        (0, 0, "two-0"),
        (0, 1, "1920"),
        (0, 2, "wrong"),
        (0, 3, "-1"),
        (0, 4, "read"),
        (1, 4, "none"),
        (8, 2, "read"),
        (11, 4, "read"),
    ],
)
def test_rejects_inconsistent_confirmation_and_unknown_frames(n, column, value):
    rows = list(sequence())
    rows[n][column] = value
    with pytest.raises(ValueError):
        held.compare(CASES, sequence(), iter(rows))


@pytest.mark.parametrize("length", [23, 25])
def test_rejects_missing_or_extra_frames(length):
    rows = list(sequence())
    rows.append(rows[0])
    with pytest.raises(ValueError):
        held.compare(CASES, iter(rows[:length]), sequence())


def test_workload_requires_distinct_keys_and_separate_warp_group(tmp_path):
    path = tmp_path / "cases.tsv"
    names = [f"plain-{i}" for i in range(180)] + [f"warp-{i}" for i in range(30)]
    rows = [f"{k}\tfixture" for k in names] + [f"invalid-{i}\t-" for i in range(30)]
    path.write_text("\n".join(rows), encoding="ascii")
    assert len(held.read_cases(path)) == 240
    for wrong in (rows[0], "plain-more\tfixture", "warp-29\t-"):
        rows[209] = wrong
        path.write_text("\n".join(rows), encoding="ascii")
        with pytest.raises(ValueError):
            held.read_cases(path)
