"""Post-hoc target check for the eight disclosed development sets only."""

from collections import defaultdict

from observations import check

DISCLOSED = (
    "core",
    "holdout",
    "blind",
    "third",
    "extended",
    "stress",
    "bands",
    "scale",
)
COUNTS = (
    "total",
    "members",
    "correct",
    "nonmembers",
    "explicit_unknown",
    "ties",
    "blocked",
    "tie_selection",
)


def reaches(hits, total):
    """99.8% = 499/500 exactly. Never pass on rounded display values."""
    check(0 <= hits <= total, "invalid target counts")
    return int(hits * 500 >= total * 499) if total else None


def aggregate(rows):
    counts = {k: sum(row[k] for row in rows) for k in COUNTS}
    n = counts["members"] + counts["nonmembers"]
    hits = counts["correct"] + counts["explicit_unknown"]
    check(counts["total"] == n + counts["ties"], "unclassified decision")
    check(
        0 <= counts["tie_selection"] <= min(counts["ties"], counts["blocked"]),
        "invalid tie",
    )
    member = reaches(counts["correct"], counts["members"])
    outside = reaches(counts["explicit_unknown"], counts["nonmembers"])
    return {
        **counts,
        "eligible": n,
        "hits": hits,
        "met_total": reaches(hits, n),
        "met_member": member,
        "met_outside": outside,
        "met_both": member * outside
        if member is not None and outside is not None
        else None,
    }


def study_rows(engine, security, detail):
    """Repeated visits count once per source. Ties remain in the safety count."""
    key = {"engine": engine, "version": "v4"}

    def selected(row):
        return (
            row["engine"] == engine
            and row["version"] == "v4"
            and row["study"] in DISCLOSED
            and not row.get("repeat")
        )

    summary = [r for r in security if selected(r)]
    check(
        len(summary) == len(DISCLOSED)
        and {r["study"] for r in summary} == set(DISCLOSED),
        "eight unique development sets required",
    )
    reports = []
    sources = []
    for study in DISCLOSED:
        title = {**key, "study": study}
        grouped = defaultdict(list)
        for r in detail:
            if selected(r) and r["study"] == study:
                grouped[r["source"]].append(r)
        (row,) = (r for r in summary if r["study"] == study)
        check(len(grouped) == row["rosters"], "incomplete roster list")
        measured = []
        for source, records in sorted(grouped.items()):
            names = {r["roster"] for r in records}
            methods = {r["method"] for r in records}
            check(
                len(names) == len(methods) == 1
                and len({r["camera"] for r in records}) == len(records),
                "ambiguous gallery source",
            )
            measured.append(
                {
                    **title,
                    "source": source,
                    "method": methods.pop(),
                    "roster": names.pop(),
                    **aggregate(records),
                }
            )
        totals = aggregate([row])
        check(aggregate(measured) == totals, "roster sums disagree with safety table")
        sources.extend(measured)
        reports.append({**title, "rosters": len(grouped), **totals})
    return reports, sources


def subsets(rows):
    """Report all trials first. Selected rows can only describe those subsets."""
    for field in ("all", "met_total", "met_both"):
        part = [r for r in rows if field == "all" or r[field] == 1]
        yield {
            "subset": field,
            "selected_after_scoring": int(field != "all"),
            "available": len(rows),
            "included": len(part),
            **aggregate(part),
        }


def record(report):
    developed = []
    for c in report.inputs.candidates:
        if (
            c.version != "v4"
            or not c.scale_commit
            or not set(DISCLOSED[:-1]).issubset(c.studies)
        ):
            continue
        check(
            not set(c.independent) & set(DISCLOSED),
            "development data marked as independent",
        )
        scores, sources = study_rows(
            c.platform, report.rows["security"], report.rows["scope_detail"]
        )
        report.append("target_studies", {}, scores)
        report.append("target_rosters", {}, sources)
        report.append("target_subsets", {"engine": c.platform}, subsets(scores))
        developed.extend(scores)
    if {x["engine"] for x in developed} == {"ap", "an"}:
        check(len(developed) == 2 * len(DISCLOSED), "duplicate target engine")
        report.append("target_subsets", {"engine": "combined"}, subsets(developed))
