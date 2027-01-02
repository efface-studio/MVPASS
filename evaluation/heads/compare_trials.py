"""Fixed-gallery evidence checks for the six-camera before/after report."""

from dataclasses import dataclass

from camera import CAMERAS
from decision import Query
from evidence import Evidence
from measures import Trial, trials
from observations import check, unique
from registries import validate_orders

# Labels are used after decisions, never to generate or choose a prediction.
GROUPS = {"member": "AC", "unseen": "EF", "held": "BD"}
NOVEL = {"holdout": "MN", "blind": "OP"}
STAGES = {"core": 20, "holdout": 5, "blind": 5}
ENROLLMENT = {"A": "A", "B": "A", "C": "AC", "D": "AC"}


def group(subject):
    if subject in "".join(NOVEL.values()):
        return "novel"
    return next(k for k, labels in GROUPS.items() if subject in labels)


def cohorts(study):
    if study in NOVEL:
        return {**GROUPS, "novel": NOVEL[study]}
    check(study == "core", "unknown primary study")
    return GROUPS


def verdict(q: Query):
    """One mutually exclusive result per visit, including incomplete samples."""
    check(q.ids == "AC", "wrong primary roster")
    member = group(q.visit.subject) == "member"
    if q.reason == "match":
        check(q.winner in ("A", "C"), "missing winning identity")
        return "correct" if q.winner == q.visit.subject else "wrong_identity"
    check(q.winner == "-", "unconfirmed winner")
    if q.reason == "unknown":
        return "rejected_member" if member else "correct"
    check(q.reason in ("ambiguous", "changed", "incomplete"), "unexpected status")
    return q.reason


@dataclass(frozen=True)
class Snapshot:
    comparisons: dict[tuple[str, str], Trial]
    registrations: list[dict]


def registration_rows(e):
    """Validate evidence independently of the trial's registration order."""
    enrollment = []
    for key, (source, roster, status) in e.registrations.items():
        v = e.plan[key]
        check(
            source == f"{e.plan[key].profile}-{e.plan[key].mm}", "registration source"
        )
        extracted = sum(
            e.frames[key[0], f"{key[1]}_{i:04}"].extracted for i in range(5)
        )
        check(
            (extracted < 5) == (status == "incomplete"), "reference evidence mismatch"
        )
        enrollment.append(
            {
                "camera": v.profile,
                "distance_mm": v.mm,
                "subject": v.subject,
                "extracted": extracted,
                "status": status,
                "roster": roster,
            }
        )
    for f in e.frames.values():
        if f.extracted:
            check(
                f.faces > 0 and f.width > 0 and f.phase == "ok" and f.pad is not None,
                "incomplete frame evidence",
            )
    return enrollment


def verify_primary(e):
    """Registration and extraction evidence may not disappear in either run."""
    check(e.study in STAGES and set(e.cameras) == set(CAMERAS), "camera coverage")
    validate_orders(e)
    check(
        len(e.registrations) == len(CAMERAS) * 2 * len(ENROLLMENT), "registration count"
    )
    enrollment = registration_rows(e)
    for record in enrollment:
        if record["distance_mm"] == 650:
            check(
                record["roster"] == ENROLLMENT[record["subject"]],
                "0.65m registration changed",
            )
    rows = {}
    for t in trials(e, prefix=""):
        q = t.query
        check(q.source == f"{q.visit.profile}-650", "wrong reference")
        check(
            len(t.frames) == 3
            and len(q.scores) == (0 if q.reason == "incomplete" else 2),
            "invalid decision evidence",
        )
        check(
            all(f.extracted for f in t.frames) == (q.reason != "incomplete"),
            "incomplete decision",
        )
        verdict(q)
        unique(rows, (q.visit.profile, t.key), t)
    size = 6 if e.study == "core" else 8
    check(len(rows) == size * STAGES[e.study] * len(CAMERAS), "visit count")
    return Snapshot(rows, enrollment)


@dataclass(frozen=True)
class Comparison:
    engine: str
    study: str
    before: Trial
    after: Trial

    def __post_init__(self):
        check(
            self.before.visit == self.after.visit and self.before.key == self.after.key,
            "visit mismatch",
        )
        check(
            self.before.query.source == self.after.query.source, "registration mismatch"
        )

    @property
    def cohort(self):
        return group(self.before.visit.subject)


def read_run(path, study):
    # Only keep the frozen primary comparisons after checking every row.
    return verify_primary(Evidence(path, study, tuple(CAMERAS)))


def compare(engine, study, baseline, candidate):
    a = baseline.comparisons
    b = candidate.comparisons
    check(a.keys() == b.keys(), "paired visits missing")
    return [Comparison(engine, study, a[k], b[k]) for k in a]
