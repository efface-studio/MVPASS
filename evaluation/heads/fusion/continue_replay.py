"""Continue the same enrollment in the other direction, with new physical frames."""

import argparse
import hashlib
import math
import os
import subprocess
import zlib
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory

from admission_trace import check
from camera import CAMERAS
from motion import repeat_sweep
from range_replay import render_sample, verify, visits
from rate_replay import MODES, prepare_clip


def continuation(clip):
    camera = CAMERAS[clip.profile]
    last = clip.frames[-1]
    check(camera.fps == 30 and len(clip.frames) == 82 and last.ms == 5400, "wrong prefix")
    for n in range(163, 307):
        ms = camera.stamp(n)
        t = ms / 1000
        person = replace(
            last.people[0],
            distance=clip.mm / 1000 + 0.004 * math.cos(t * 3),
            pose=repeat_sweep(t),
            x=0.003 * math.sin(t * 2),
            y=0.003 * math.cos(t * 3),
        )
        yield replace(last, ms=ms, people=(person,))


def extend(clip, key, rate, half):
    """Original 5.4 seconds were already prepared and hash checked."""
    index = rate / "frames.tsv"
    rows = index.read_text(encoding="ascii").splitlines(keepends=True)
    check(len(rows) == 163, "prefix count")
    size = 0
    for i, step in enumerate(continuation(clip), 163):
        tag = f"{key}_{i:04}"
        label = f"admission/continue/v1/{clip.mm}/{clip.subject}/{i}"
        jpeg, grid = render_sample(CAMERAS[clip.profile], step, label)
        for ext, data in ((".jpg", jpeg), (".z", zlib.compress(grid, 1))):
            size += ((len(data) + 4095) // 4096) * 4096
            check(size <= 40 * 1024 * 1024, "temporary extension exceeded 40 MiB")
            (rate / (tag + ext)).write_bytes(data)
        rows.append(f"{tag}\tenroll\tfhd\t{clip.subject}\t{clip.mm}\tcontrol\t{step.ms}\tmesh\n")
    index.write_text("".join(rows), encoding="ascii")
    half.mkdir(mode=0o700)
    sparse = []
    for i, row in enumerate(rows[::2]):
        previous, _, rest = row.partition("\t")
        tag = f"{key}_{i:04}"
        for ext in (".jpg", ".z"):
            (half / (tag + ext)).symlink_to((rate / (previous + ext)).resolve(strict=True))
        sparse.append(f"{tag}\t{rest}")
    (half / "frames.tsv").write_text("".join(sparse), encoding="ascii")
    return signature(half), signature(rate)


def signature(folder):
    result = hashlib.sha256()
    data = (folder / "frames.tsv").read_bytes()
    for row in data.decode("ascii").splitlines():
        tag = row.split("\t", 1)[0]
        result.update((folder / f"{tag}.jpg").read_bytes())
        result.update(zlib.decompress((folder / f"{tag}.z").read_bytes()))
    result.update(data)
    return result.hexdigest()


def prefix(text, key):
    rows = []
    for line in text.splitlines():
        fields = line.split("\t")
        if fields[2][:5] == key:
            data = fields[2:-1] if fields[0] == "T" else fields[2:]
            rows.append([fields[0], *data])
    check(rows and rows[-1][0] == "E", "missing original terminal event")
    return rows


def compare(before, after):
    """Never count an expanded time window if an earlier observation changed."""
    if before[-1][2] == "negative-rgb":
        # A fresh randomized prompt intentionally makes this a separate
        # negative attempt. Preserve the complete random trajectory in the
        # output instead of replaying the old challenge or matching prompts.
        def preparation(rows):
            for i, row in enumerate(rows):
                if row[0] == "T" and row[-2] == "prompt":
                    return rows[:i] + [row[:-1]]
            return rows[:-1]

        check(after[-1][2] == "negative-rgb", "sensor changed")
        expected = preparation(before)
        check(expected == preparation(after)[: len(expected)], "rgb preparation changed")
        return
    if before[-1][4] == "unfinished":
        check(before[:-1] == after[: len(before) - 1], "prefix changed")
    else:
        check(before == after, "already terminal")


def replay(parent, executable, original, report):
    count, _, checksum = verify(parent)
    program = executable.resolve(strict=True)
    version = hashlib.sha256(program.read_bytes()).hexdigest()
    proof = (original / "rate" / "proof.tsv").read_text(encoding="ascii").splitlines()
    check(proof[0].split("\t") == ["input", checksum, version], "input or runner changed")
    check(len(proof) == count + 1, "incomplete input")
    report.mkdir(mode=0o700, parents=True, exist_ok=False)
    for name in ("half", "rate"):
        (report / name).mkdir(mode=0o700)
    with (report / "proof.tsv").open("x", encoding="ascii") as log:
        print(proof[0], file=log)
        for row, clip in zip(proof[1:], visits("control", (1500, 2000)), strict=True):
            key, mm, subject, digest = row.split("\t")
            check((int(mm), subject) == (clip.mm, clip.subject), "schedule")
            with TemporaryDirectory(dir=report) as directory:
                dense = Path(directory) / "rate-laps-fhd"
                half = Path(directory) / "far-laps-fhd"
                check(prepare_clip(clip, key, parent, dense) == digest, "30 Hz prefix changed")
                print(row, *extend(clip, key, dense, half), sep="\t", file=log, flush=True)
                for name, frames, source in [
                    ("half", half, original),
                    ("rate", dense, original / "rate"),
                ]:
                    for mode in MODES:
                        file = f"{mode}.tsv"
                        result = subprocess.run(
                            [program, mode, frames], check=True, capture_output=True, text=True
                        )
                        before = prefix((source / file).read_text(encoding="utf-8"), key)
                        compare(before, prefix(result.stdout, key))
                        with (report / name / file).open("a", encoding="utf-8") as output:
                            output.write(result.stdout)
                    print("complete", name, key, flush=True)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    for path in ("parent", "executable", "original", "report"):
        parser.add_argument(path, type=Path)
    replay(**vars(parser.parse_args()))
