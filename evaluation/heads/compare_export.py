"""Write checksummed CSV and offline JSON. Never include images or embeddings."""

import csv
import hashlib
import json
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from compare_proof import document
from observations import check
from tables import save

SHEETS = ("cells", "motion", "security", "registrations")


def encoded(data):
    return json.dumps(
        data, ensure_ascii=True, allow_nan=False, separators=(",", ":")
    ).replace("<", r"\u003c")


def export(folder: Path, report):
    folder.mkdir(mode=0o700, parents=True, exist_ok=False)
    report.rows["fingerprints"] = [
        {"file": name, "sha256": value}
        for name, value in sorted(report.inputs.digests.items())
    ]
    report.rows["versions"] = [
        {
            **c.key,
            "commit": c.commit,
            "motion_commit": (c.motion_commit or c.commit) if c.sessions else None,
            "static": ",".join(c.studies),
            "motion": ",".join(c.sessions),
            "scale_commit": getattr(c, "scale_commit", None),
            "repeats": ",".join(getattr(c, "repeats", ())),
            "direct": int(getattr(c, "direct", False)),
            "independent": ",".join(getattr(c, "independent", ())),
            "mixed": ",".join(getattr(c, "mixed", ())),
            "repeat_scale_mixed": int(getattr(c, "repeat_scale_mixed", False)),
            "repeat_core_mixed": int(getattr(c, "repeat_core_mixed", False)),
            "gallery_revisions": ",".join(getattr(c, "gallery_revisions", ())),
            "enrollment_commit": getattr(c, "enrollment_commit", None),
            "deferred_commit": getattr(c, "deferred_commit", None),
            "continuation_commit": getattr(c, "continuation_commit", None),
            "phone_series": getattr(c, "series", None),
            "phone_order": getattr(c, "order", None),
            "phone_build": getattr(c, "build", None),
            "phone_runner": getattr(c, "runner", None),
        }
        for c in [*report.inputs.candidates, *report.inputs.phones]
    ]
    with (folder / "verification.md").open("x", encoding="utf-8") as record:
        record.write(document(report.rows, report.inputs.digests))
    with tempfile.TemporaryDirectory() as scratch:
        with ZipFile(folder / "evidence.zip", "x", compression=ZIP_DEFLATED) as archive:
            for name, rows in sorted(report.rows.items()):
                if not rows:
                    continue
                target = folder if name in SHEETS else Path(scratch)
                save(target, name, rows)
                file = target / (name + ".csv")
                with file.open("r", encoding="utf-8-sig", newline="") as src:
                    check(
                        sum(1 for _ in csv.DictReader(src)) == len(rows),
                        "CSV row count",
                    )
                archive.write(file, file.name)
        with ZipFile(folder / "evidence.zip") as archive:
            check(archive.testzip() is None, "evidence archive")
            check(
                set(archive.namelist())
                == {k + ".csv" for k, v in report.rows.items() if v},
                "missing CSV",
            )
    bundle = encoded(report.web())
    with (folder / "data.js").open("x", encoding="ascii") as f:
        f.write("window.comparisonData=" + bundle + ";\n")
    check(json.loads(bundle) == report.web(), "data serialization mismatch")


def manifest(folder: Path):
    paths = sorted(folder.iterdir())
    with (folder / "sha256.txt").open("x", encoding="utf-8") as f:
        for path in paths:
            check(not path.is_symlink() and path.is_file(), "unexpected output")
            with path.open("rb") as stream:
                digest = hashlib.file_digest(stream, "sha256")
            f.write(f"{digest.hexdigest()}  {path.name}\n")
