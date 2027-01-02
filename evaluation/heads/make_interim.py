"""Create a separate, visibly provisional copy of a checked first-to-third report."""

import argparse
import hashlib
import shutil
import tempfile
from html import escape
from pathlib import Path
from string import Template

from compare_export import manifest
from development_snapshot import snapshot
from make_comparison import CODE, load_manifest
from observations import check

SETS = {
    "core": "기본 여섯 조건",
    "holdout": "1차",
    "blind": "2차",
    "third": "3차",
    "scale": "등록 인원·순서",
    "stress": "추가 난도",
    "extended": "확장 명단",
    "bands": "거리 변화",
}


def labels(row):
    return row["engine"] + " · " + SETS[row["study"]]


def display_table(name, rows, columns):
    heads = ["검사", *columns]
    header = "".join(f'<th scope="col">{v}</th>' for v in heads)
    body = []
    for row in rows:
        cols = []
        for label, key in columns.items():
            value = row[key] if isinstance(key, str) else key(row)
            text = f"{value:,}" if isinstance(value, int) else escape(value)
            if key == "false_selection" and value:
                text = f'<b class="bad">{text}</b>'
            cols.append(f'<td data-name="{label}">{text}</td>')
        body.append(
            f'<tr><th scope="row">{escape(labels(row))}</th>{"".join(cols)}</tr>'
        )
    return f'<div class="scroll"><table><caption>{name}</caption><thead><tr>{header}</tr></thead><tbody>{"".join(body)}</tbody></table></div>'


def present(rows, errors):
    affected = [row for row in rows if row["blocked"]]
    check(
        len(affected) == 1
        and affected[0]["study"] == "scale"
        and affected[0]["engine"] == "Android 4C",
        "check new evidence separately",
    )
    unsafe = affected[0]
    check(
        unsafe["blocked"] == unsafe["false_selection"] == sum(errors.values()),
        "unreported case",
    )
    examples = ", ".join(
        f"{escape(a)} → {escape(b)} {n:,}건" for (_, _, a, b), n in errors.most_common()
    )
    intro = f"안경을 쓴 가상 인물의 촬영 기록 {unsafe['wrong_visits']}건을 여러 명단과 대조했어요. Android 4C가 다른 사람을 선택한 경우는 {examples}이에요."
    first = display_table(
        "등록 인원과 순서를 바꿨을 때 · 명단 밖 방문",
        [r for r in rows if r["study"] == "scale"],
        {
            "대조 횟수": "nonmembers",
            "오선택": "false_selection",
            "명시적 거부": "explicit_unknown",
            "보류": "outside_pending",
            "표본 부족": "outside_missing",
        },
    )
    more = display_table(
        "공개 자료의 정적 비교 · 단위 건",
        rows,
        {
            "전체 대조": "total",
            "본인 일치": lambda r: f"{r['correct']:,} / {r['members']:,}",
            "미등록 거부": lambda r: f"{r['explicit_unknown']:,} / {r['nonmembers']:,}",
            "미등록 오선택": "false_selection",
            "본인 오선택": "wrong_identity",
            "등거리 선택": "tie_selection",
        },
    )
    page = Template((CODE / "interim.html").read_text(encoding="utf-8"))
    return page.substitute(
        outside=unsafe["false_selection"], incident=intro, main=first, extra=more
    )


def copy_report(source, stage):
    records = list(load_manifest(source / "study-plan.json"))
    check(
        all(c.version in {"v1", "v2", "v3", "locked"} for c in records), "interim scope"
    )
    hashes = (source / "sha256.txt").read_text(encoding="utf-8").splitlines()
    for line in hashes:
        digest, name = line.split("  ")
        check(Path(name).name == name and name not in {".", ".."}, "bad report entry")
        src = source / name
        check(src.is_file() and not src.is_symlink(), "invalid report file")
        with src.open("rb") as f:
            check(
                hashlib.file_digest(f, "sha256").hexdigest() == digest, "report changed"
            )
        shutil.copyfile(src, stage / name)
    data = (stage / "data.js").read_text(encoding="ascii")
    check(
        all(
            token in data
            for token in ('"baseline-first"', '"candidate-first"', '"iphone-replay"')
        ),
        "missing iPhone evidence",
    )
    check(
        (stage / "development.md").read_bytes()
        == (CODE.parents[1] / "docs/results/heads-448-development.md").read_bytes(),
        "stale history",
    )


def build(source, root, viewer):
    dest = viewer / "comparison-preview"
    if dest.exists() or dest.is_symlink():
        raise FileExistsError(dest)
    with tempfile.TemporaryDirectory(dir=viewer) as work:
        stage = Path(work) / "preview"
        stage.mkdir()
        copy_report(source, stage)
        content = present(*snapshot(root, stage))
        page = stage / "index.html"
        html = page.read_text(encoding="utf-8")
        replacements = {
            "<title>카메라 대조 결과": "<title>개발 중간 결과",
            '<link rel="stylesheet" href="comparison.css">': '<link rel="stylesheet" href="comparison.css">\n  <link rel="stylesheet" href="interim.css">',
            '<main class="wrap">': '<main class="wrap">\n' + content,
            "<h1>카메라 대조 결과</h1>": '<h2 id="prior">1~3차 카메라 비교</h2>',
        }
        for marker, body in replacements.items():
            check(html.count(marker) == 1, "unexpected comparison markup")
            html = html.replace(marker, body)
        page.write_text(html, encoding="utf-8")
        shutil.copyfile(CODE / "interim.css", stage / "interim.css")
        manifest(stage)
        stage.rename(dest)
    return dest / "index.html"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "source", type=Path, help="complete #448 comparison for versions 1-3"
    )
    parser.add_argument("root", type=Path, help="#448 raw evidence root")
    parser.add_argument("viewer", type=Path, help="#444 archive viewer")
    options = parser.parse_args()
    print(build(options.source, options.root, options.viewer))
