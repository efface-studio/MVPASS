"""Build the offline comparison from checked logs, keeping cohorts disjoint."""

from collections import defaultdict

from camera import CAMERAS
from compare_conditions import diagnose
from compare_direct import comparison
from compare_incidents import breakdown
from compare_mixed import record_tracks
from compare_motion import align, change_rows, panels, record_sessions
from compare_order import record_order
from compare_phone import add_device
from compare_repeat import record_repeat, repeat_study
from compare_rosters import FRESH, fresh, paired_fresh
from compare_safety import audit_stills, motion_counts, read_motion
from compare_scope import enrolled_visitors, gallery_scenes, record_scope
from compare_summary import cells, frame_rows, paired, visit_row
from compare_targets import record as record_targets
from compare_trials import STAGES, cohorts, compare, registration_rows, verify_primary
from compare_visibility import describe
from enrollment_continue import record as record_continuation
from enrollment_light import record as record_enrollment
from enrollment_sequence import record as record_sequence
from evidence import Evidence
from frame_quality import campaign as optical_campaign
from frame_quality import summary as optical_summary
from gallery_totals import record as record_gallery
from mixed_tracks import scenes as mixed_scenes
from observations import check
from optical_overlap import Exposure
from registries import validate_orders
from scale_evidence import ScaleEvidence
from scale_summary import (
    certificates,
    details,
    evidence_frames,
    mutual,
    pairs,
    summaries,
)


def by_condition(items, field):
    groups = defaultdict(list)
    for x in items:
        groups[getattr(x.before.visit, field)].append(x)
    return [{"label": key, **paired(group)} for key, group in groups.items()]


def panel(items):
    camera_stats = list(cells(items))
    sample = items[0]
    cohort_stats = [
        {
            "cohort": group,
            "subjects": subjects,
            **paired([x for x in items if x.cohort == group]),
        }
        for group, subjects in cohorts(sample.study).items()
    ]
    return {
        "study": sample.study,
        "summary": paired(items),
        "cohorts": cohort_stats,
        "matrix": camera_stats,
        "passed": sum(x["after_meets_95"] for x in camera_stats),
        "scenes": by_condition(items, "condition"),
        "distances": by_condition(items, "mm"),
    }


def conditions(items):
    """Paired control and treatment outcomes for each of the same visits."""
    pairs = defaultdict(dict)
    for x in items:
        v = x.before.visit
        pairs[v.profile, v.subject][v.condition] = x
    for (camera, subject), scenes in pairs.items():
        check(
            set(scenes) == {"control", "backlight", "glasses", "dim", "turn"},
            "uncounted control",
        )
        control = scenes["control"]
        for scene, item in scenes.items():
            if scene == "control":
                continue
            if scene != "turn":
                check(
                    item.before.visit.mm == control.before.visit.mm, "changed distance"
                )
            row = {"camera": camera, "subject": subject, "scene": scene}
            for prefix, x in [("control", control), ("exposure", item)]:
                stats = visit_row(x)
                for name in ("visit", "before_verdict", "after_verdict"):
                    row[f"{prefix}_{name}"] = stats[name]
            yield row


def evidence(path, study):
    if study == "scale":
        return ScaleEvidence(path)
    return Evidence(path, study, tuple(CAMERAS) if study in (*STAGES, *FRESH) else None)


def still(path, study, *, raw=None):
    e = raw if raw is not None else evidence(path, study)
    if study in STAGES:
        snapshot = verify_primary(e)
    elif study in FRESH:
        validate_orders(e)
        snapshot = fresh(e)
    else:
        validate_orders(e)
        snapshot = None
    counts, incidents = audit_stills(e)
    return snapshot, counts, incidents


class Report:
    def __init__(self, inputs):
        self.inputs = inputs
        self.entries = []
        self.rows = defaultdict(list)
        self._original_clips = {}
        self._build()
        self._original_clips.clear()

    def append(self, table, key, rows):
        self.rows[table].extend({**key, **row} for row in rows)

    def direct(self, candidate, study, raw, *, repeat=False):
        path = self.inputs.source(
            candidate.platform, study, candidate, repeat=repeat, direct=True
        )
        direct = evidence(path, study)
        scope = {**candidate.key, "study": study, "repeat": int(repeat)}
        comparison(self, scope, direct, raw)
        if study != "core" or study in candidate.repeats:
            record_order(self, scope, direct, direct=True, repeat=repeat)

    def static(self, key, path, study, candidate=None, *, raw=None):
        if raw is None:
            raw = evidence(path, study)
        snapshot, counts, incidents = still(path, study, raw=raw)
        if candidate and study == "core" and study in candidate.repeats:
            record_order(self, {**key, "study": study}, raw)
        if candidate and candidate.direct:
            self.direct(candidate, study, raw)
        if (
            candidate
            and study in candidate.mixed
            and not (study == "core" and candidate.repeat_core_mixed)
        ):
            record_tracks(self, candidate, study, raw)
        self.safety(key, study, counts, incidents)
        scope = {**key, "study": study}
        record_scope(self, scope, raw, counts)
        if study in ("stress", "bands"):
            scenarios, detail, issues = diagnose(raw)
            self.append("scenes", scope, scenarios)
            self.append("scene_detail", scope, detail)
            self.append("failure_phases", scope, issues)
        if snapshot:
            self.append("registrations", scope, snapshot.registrations)
        if study in FRESH:
            record_order(self, scope, raw)
            scenes = list(gallery_scenes(raw))
            check(
                sum(r["total"] for r in scenes if r["scope"] == "primary")
                == len(snapshot.visits)
                and all(
                    sum(row[key] for row in scenes) == value
                    for key, value in counts.items()
                    if key != "rosters"
                ),
                "scene coverage does not match primary or all comparisons",
            )
            self.append("fresh_scenes", scope, scenes)
            visitors = list(enrolled_visitors(raw))
            check(
                sum(r["comparisons"] for r in visitors) == counts["members"]
                and sum(r["primary_visits"] for r in visitors)
                == sum(item["members"] for item in snapshot.cells)
                and all(
                    r["comparisons"]
                    == sum(
                        r[k]
                        for k in ("correct", "rejected", "held", "incomplete", "wrong")
                    )
                    for r in visitors
                ),
                "incomplete cross-gallery member breakdown",
            )
            self.append("fresh_members", scope, visitors)
            self.append("fresh_cells", scope, snapshot.cells)
            self.append("fresh_visits", scope, snapshot.visits)
            self.append("fresh_frames", scope, snapshot.frames)
            self.append("fresh_scores", scope, snapshot.scores)
        return snapshot

    def safety(self, key, study, counts, incidents):
        scope = {**key, "study": study}
        self.append("security", scope, [counts])
        totals, groups = breakdown(incidents)
        self.append("risk", scope, [totals])
        self.append("risk_groups", scope, groups)
        self.append("incidents", {**scope, "type": "static"}, incidents)

    def scale(self, c):
        e = ScaleEvidence(self.inputs.source(c.platform, "scale", c))
        if c.direct or "scale" in c.repeats:
            record_order(self, {**c.key, "study": "scale"}, e)
        if c.direct:
            self.direct(c, "scale", e)
        first = record_tracks(self, c, "scale", e) if "scale" in c.mixed else None
        self.append("registrations", {**c.key, "study": "scale"}, registration_rows(e))
        counts, incidents = audit_stills(e)
        self.safety(c.key, "scale", counts, incidents)
        record_scope(self, {**c.key, "study": "scale"}, e, counts)
        self.scale_tables(c, e)
        if "scale" in c.repeats:
            repeated = ScaleEvidence(
                self.inputs.source(c.platform, "scale", c, repeat=True)
            )
            record_repeat(self, c, "scale", e, repeated)
            self.append(
                "repeat_scale_registrations", c.key, registration_rows(repeated)
            )
            self.scale_tables(c, repeated, prefix="repeat_")
            if c.repeat_scale_mixed:
                check(first is not None, "missing mixed control")
                record_tracks(self, c, "scale", repeated, first=first)

    def scale_tables(self, c, e, *, prefix=""):
        for name, build in (
            ("groups", details),
            ("summary", summaries),
            ("mutual", mutual),
            ("decisions", certificates),
            ("pairs", pairs),
            ("frames", evidence_frames),
        ):
            self.append(f"{prefix}scale_{name}", c.key, build(e))

    def dynamic(self, key, candidate=None):
        for session, path in self.inputs.dynamic(key["engine"], candidate):
            clips = read_motion(path, session)
            counts, incidents = motion_counts(clips)
            scope = {**key, "study": session}
            self.append("motion", scope, [counts])
            record_sessions(self, scope, clips, counts)
            self.append("incidents", {**scope, "type": "motion"}, incidents)
            if candidate is None:
                self._original_clips[session] = clips
            else:
                sample = list(align(self._original_clips[session], clips))
                if key["version"] == "locked":
                    check(
                        sample and all(panel == "shared" for panel, _, _ in sample),
                        "diagnostic enrollment changed",
                    )
                self.append("motion_changes", scope, change_rows(sample))
                self.append("motion_panels", scope, panels(sample))

    def paired(self, candidate, stage, before, after):
        rows = compare(candidate.platform, stage, before, after)
        key = candidate.key
        block = panel(rows)
        self.append("cells", key, block["matrix"])
        self.append("visits", key, map(visit_row, rows))
        self.append("frames", key, frame_rows(rows))
        if stage == "blind":
            self.append("controls", key, conditions(rows))
        return block

    def _build(self):
        originals = {}
        for c in self.inputs.candidates:
            engine = c.platform
            if engine not in originals:
                key = {"engine": engine, "version": "original"}
                originals[engine] = {
                    study: self.static(key, path, study)
                    for study, path in self.inputs.static(engine)
                }
                self.dynamic(key)
            panels = []
            for stage in c.studies:
                path = self.inputs.source(engine, stage, c)
                after = self.static(c.key, path, stage, c)
                if stage in FRESH:
                    self.append(
                        "fresh_changes",
                        {**c.key, "study": stage},
                        paired_fresh(originals[engine][stage], after),
                    )
                elif after:
                    panels.append(
                        self.paired(c, stage, originals[engine][stage], after)
                    )
                if stage in c.repeats:
                    repeat_study(self, c, stage, path, after)
            self.dynamic(c.key, c)
            if c.scale_commit:
                self.scale(c)
            if c.gallery_revisions:
                record_gallery(self, c)
            if c.enrollment_commit:
                record_enrollment(self, c)
            if c.deferred_commit:
                record_sequence(self, c)
            if c.continuation_commit:
                record_continuation(self, c)
            if c.version != "locked":
                self.entries.append(
                    {
                        **c.key,
                        "commit": c.commit,
                        "independent": list(c.independent),
                        "scaleCommit": c.scale_commit,
                        "motionCommit": (c.motion_commit or c.commit)
                        if c.sessions
                        else None,
                        "panels": panels,
                    }
                )
        record_targets(self)
        for replay in self.inputs.phones:
            add_device(self, replay)
        for study in FRESH:
            visits = [v for v in self.rows["fresh_visits"] if v["study"] == study]
            if not visits:
                continue
            exposure = Exposure()
            frames = list(optical_campaign(self.inputs.root, study, exposure=exposure))
            overlap = list(exposure.summary())
            check(
                len(overlap) == len(CAMERAS) * 4
                and all(
                    row["within_pairs"] == 30 and row["between_pairs"] == 135
                    for row in overlap
                ),
                "missing or duplicated exposure pair",
            )
            visibility = list(describe(visits, frames))
            check(
                len(frames) == 1080
                and sum(r["visits"] for r in visibility) == 2 * len(visits),
                "incomplete image quality diagnostics",
            )
            self.append("optical_frames", {"study": study}, frames)
            self.append("optics", {"study": study}, optical_summary(frames))
            self.append("overlap", {"study": study}, overlap)
            self.append("visibility", {"study": study}, visibility)
        actual = sum(
            r["blocked"] for table in ("motion", "security") for r in self.rows[table]
        )
        check(len(self.rows["incidents"]) == actual, "lost unsafe decision")
        check(
            len(self.rows["repeat_summary"])
            == sum(len(c.repeats) for c in self.inputs.candidates)
            and sum(r["blocked"] for r in self.rows["repeat_summary"])
            == len(self.rows["repeat_incidents"]),
            "lost unsafe repeat decision",
        )
        expected = sum(
            len(c.studies) + len(c.repeats) + bool(c.scale_commit)
            for c in self.inputs.candidates
            if c.direct
        )
        check(len(self.rows["direct_summary"]) == expected, "lost direct control")
        check(
            len(self.rows["mixed_summary"])
            == sum(
                len(mixed_scenes(s)) for c in self.inputs.candidates for s in c.mixed
            )
            and sum(r["blocked"] for r in self.rows["mixed_summary"])
            == len(self.rows["mixed_incidents"]),
            "lost mixed control",
        )
        check(
            len(self.rows["repeat_mixed_summary"])
            == sum(
                c.repeat_scale_mixed + c.repeat_core_mixed
                for c in self.inputs.candidates
            )
            and sum(r["blocked"] for r in self.rows["repeat_mixed_summary"])
            == len(self.rows["repeat_mixed_incidents"]),
            "lost mixed repeat",
        )
        if any("fifth" in c.studies for c in self.inputs.candidates):
            from compare_codes import separate
            from fifth_specs import SLOTS
            from identity_split import audit

            # Compare the raw slot IDs first. Publish distinct synthetic names
            # only after all scores, reproducibility and safety checks are final.
            self.rows["identity_split"] = list(audit())
            separate(self.rows, "fifth", SLOTS)

    def web(self):
        return {
            "candidates": self.entries,
            "safety": self.rows["security"],
            "coverage": self.rows["scope_summary"],
            "scenes": self.rows["scenes"],
            "mixed": self.rows["mixed_summary"] + self.rows["repeat_mixed_summary"],
            "dynamic": self.rows["motion"],
            "dynamicDistance": self.rows["motion_distances"],
            "dynamicEnrollment": self.rows["motion_enrollment"],
            "dynamicGalleries": self.rows["motion_galleries"],
            "admission": self.rows["gallery_summary"],
            "phoneProof": self.rows["phone_order"],
            "phoneTiming": self.rows["phone_timing"],
            "phoneExceptions": self.rows["phone_exceptions"],
            "identitySplit": self.rows["identity_split"],
            "light": self.rows["enrollment_light"],
            "lacking": self.rows["enrollment_unfinished"],
            "sequence": self.rows["registration_sequence"],
            "changes": self.rows["registration_change"],
            "continuation": self.rows["registration_continuation"],
            "motionPanels": self.rows["motion_panels"],
            "risk": self.rows["risk"],
            "confusions": self.rows["risk_groups"],
            "fresh": self.rows["fresh_cells"],
            "galleryScenes": self.rows["fresh_scenes"],
            "galleryMembers": self.rows["fresh_members"],
            "developmentTargets": self.rows["target_studies"],
            "developmentRosters": self.rows["target_rosters"],
            "developmentSubsets": self.rows["target_subsets"],
            "repeats": self.rows["repeat_summary"],
            "repeatCells": self.rows["repeat_cells"],
            "repeatCore": self.rows["repeat_core_cells"],
            "direct": self.rows["direct_summary"],
            "orders": self.rows["orders"],
            "optics": self.rows["optics"],
            "visibility": self.rows["visibility"],
            "overlap": self.rows["overlap"],
            "scale": self.rows["scale_summary"],
            "mutual": self.rows["scale_mutual"],
            "repeatScale": self.rows["repeat_scale_summary"],
            "repeatMutual": self.rows["repeat_scale_mutual"],
        }
