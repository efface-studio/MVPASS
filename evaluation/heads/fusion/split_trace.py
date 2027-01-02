"""Split paired synthetic study output without silently dropping comparison rows."""

import argparse
import os
import re
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory


def split(source, destination, study, *, audit=False):
    if not re.fullmatch("[a-z][a-z0-9]*", study):
        raise ValueError("invalid experiment name")
    if destination.exists():
        raise FileExistsError(destination)
    suffix = "" if study == "third" else "-" + study
    destination.parent.mkdir(parents=True, exist_ok=True)
    with (
        TemporaryDirectory(dir=destination.parent) as work,
        ExitStack() as resources,
    ):

        def file(stem):
            return resources.enter_context((Path(work) / f"{stem}.tsv").open("xb"))

        candidate = file(f"ap-{study}")
        direct = file(f"ap-{study}-direct")
        if audit:
            x = file(f"ap-mixed{suffix}")
            y = file(f"ap-mixed{suffix}-direct")
            order = file(f"order-{study}")
        pending = None
        queries = tracks = frames = 0
        ended = False
        with source.open("rb") as raw:
            for line in raw:
                if ended or not line.endswith(b"\n"):
                    raise ValueError("post-terminal or partial row")
                fields = line[:-1].split(b"\t")
                kind = fields[0]
                if pending is not None:
                    previous, columns = pending
                    if (
                        kind == b"Q"
                        and previous == b"D"
                        and len(fields) == 8
                        and fields[1:5] == columns
                    ):
                        candidate.write(line)
                        queries += 1
                    elif (
                        kind == b"Y"
                        and previous == b"X"
                        and len(fields) == 9
                        and fields[1:7] == columns
                    ):
                        y.write(b"X" + line[1:])
                        tracks += 1
                    else:
                        raise ValueError("unpaired comparisons")
                    pending = None
                elif kind == b"D" and len(fields) == 8:
                    direct.write(b"Q" + line[1:])
                    pending = kind, fields[1:5]
                elif audit and kind == b"X" and len(fields) == 9:
                    x.write(line)
                    pending = kind, fields[1:7]
                elif audit and kind == b"Z" and len(fields) == 4:
                    checks, replacements, expected = map(int, fields[1:])
                    if not (checks > 0 and replacements > 0 and expected == tracks >= replacements):
                        raise ValueError("mixed or reversed order counts")
                    order.write(line)
                    ended = True
                elif kind in {b"F", b"R", b"I", b"P", b"G", b"O"}:
                    frames += int(kind == b"F")
                    candidate.write(line)
                    direct.write(line)
                else:
                    raise ValueError("unknown study record")
        if not frames or not queries or pending or ended != audit:
            raise ValueError("missing comparison evidence")
        resources.close()
        # Expose a complete set only after validating every matched row.
        Path(work).rename(destination)
    return frames, queries, tracks


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    parser.add_argument("study")
    parser.add_argument("--audit", action="store_true")
    args = parser.parse_args()
    print(split(args.source, args.destination, args.study, audit=args.audit))
