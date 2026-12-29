"""Template, admission and scan denominators belong to separate comparisons."""

from collections import Counter

from gallery_review import ARMS, METHODS, NOT_CONFIRMED, SIZE, read, validate


def series(rows, arm, method, cohort):
    result = Counter()
    for (source, m, c), counts in rows.items():
        if (source.split("-")[0], m, c) == (arm, method, cohort):
            result.update(counts)
    return result


def pending(counts):
    return counts.total() - sum(
        counts[x] for x in ("correct", "wrong", "rejected", "missed")
    )


def summarize(tables):
    groups, duplicates, scans, reasons = validate(tables)
    for arm in ARMS:
        sizes = [len(ids) for src, ids in groups.items() if src.startswith(arm + "-")]
        repeated = series(duplicates, arm, "control", "same-clip")
        alternate = series(duplicates, arm, "control", "other-distance")
        outside = series(duplicates, arm, "control", "not-in-gallery")
        common = {
            "arm": arm,
            "sources": len(sizes),
            "attempted": len(sizes) * SIZE,
            "admitted": sum(sizes),
            "same": repeated.total(),
            "same_correct": repeated["correct"],
            "alternate": alternate.total(),
            "alternate_correct": alternate["correct"],
            "duplicate_wrong": repeated["wrong"]
            + alternate["wrong"]
            + outside["wrong"],
            "duplicate_outside": outside.total(),
            "duplicate_outside_rejected": outside["rejected"],
            "duplicate_pending": pending(repeated)
            + pending(alternate)
            + pending(outside),
            **{k.replace("-", "_"): reasons[arm, "member"][k] for k in NOT_CONFIRMED},
        }
        for method in METHODS:
            own = series(scans, arm, method, "member")
            external = series(scans, arm, method, "external")
            held = series(scans, arm, method, "held")
            yield {
                **common,
                "method": method,
                "members": own.total(),
                "correct": own["correct"],
                "missed": own["missed"],
                "member_pending": pending(own),
                "member_wrong": own["wrong"],
                **{
                    k: v
                    for prefix, rows in [("external", external), ("held", held)]
                    for k, v in [
                        (prefix, rows.total()),
                        (prefix + "_rejected", rows["rejected"]),
                        (prefix + "_wrong", rows["wrong"]),
                        (prefix + "_pending", pending(rows)),
                    ]
                },
                "wrong": own["wrong"] + external["wrong"] + held["wrong"],
            }


def record(report, candidate):
    subdir = "admission/gallery"
    tables, digests = read(candidate.folder(report.inputs.root) / subdir)
    for name, value in digests.items():
        report.inputs.digests[
            f"{candidate.platform}/{candidate.version}/{subdir}/{name}"
        ] = value
    key = {
        **candidate.key,
        "gallery_commit": candidate.gallery_revisions[0],
        "causes_commit": candidate.gallery_revisions[1],
    }
    report.append("gallery_summary", key, list(summarize(tables)))
    for table, rows in tables.items():
        report.append("gallery_" + table, key, rows)
