"""Explicit candidate manifests. Never silently substitute or drop a failed run."""

import hashlib
import re
from dataclasses import dataclass
from pathlib import Path

from camera import CAMERAS
from campaign import SESSIONS
from compare_order import confirm_input
from compare_phone import device_runs
from compare_rosters import FRESH
from compare_trials import NOVEL
from fixtures import verified_inputs
from mixed_tracks import DEVELOPMENT
from observations import STUDIES, check
from scale import SENSORS
from verify import verify

PLATFORMS = {"ap": "apple", "an": "android"}
EXTRA = (*NOVEL, *FRESH)
CHECKS = ("core", *EXTRA, "extended", "stress", "bands")


@dataclass(frozen=True)
class Candidate:
    platform: str
    version: str
    commit: str
    studies: tuple[str, ...]
    sessions: tuple[str, ...] = ()
    motion_commit: str | None = None
    partial: bool = False
    scale_commit: str | None = None
    repeats: tuple[str, ...] = ()
    direct: bool = False
    independent: tuple[str, ...] = ()
    mixed: tuple[str, ...] = ()
    repeat_scale_mixed: bool = False
    gallery_revisions: tuple[str, ...] = ()
    enrollment_commit: str | None = None
    deferred_commit: str | None = None
    continuation_commit: str | None = None
    repeat_core_mixed: bool = False

    def __post_init__(self):
        check(self.platform in PLATFORMS, "platform")
        check(type(self.partial) is bool, "partial flag")
        if self.enrollment_commit is not None:
            check(
                self.platform == "ap"
                and "ap-laps" in self.sessions
                and isinstance(self.enrollment_commit, str)
                and re.fullmatch(r"[0-9a-f]{40}", self.enrollment_commit),
                "requires Apple first-sweep registration revision",
            )
        if self.deferred_commit is not None:
            check(
                self.enrollment_commit
                and isinstance(self.deferred_commit, str)
                and self.deferred_commit != self.enrollment_commit
                and re.fullmatch(r"[0-9a-f]{40}", self.deferred_commit),
                "requires distinct deferred registration revision",
            )
        if self.continuation_commit is not None:
            check(
                self.enrollment_commit
                and self.version == "v4"
                and isinstance(self.continuation_commit, str)
                and self.continuation_commit
                not in (self.enrollment_commit, self.deferred_commit)
                and re.fullmatch(r"[0-9a-f]{40}", self.continuation_commit),
                "requires fourth series and separate continuation generator",
            )
        if self.gallery_revisions:
            check(
                self.platform == "ap"
                and {"ap-pairs", "ap-laps"} <= set(self.sessions)
                and len(self.gallery_revisions) == 2
                and all(
                    isinstance(v, str) and re.fullmatch(r"[0-9a-f]{40}", v)
                    for v in self.gallery_revisions
                ),
                "requires Apple tracking and gallery revisions",
            )
        check(
            len(self.independent) == len(set(self.independent))
            and set(self.independent) <= set(self.studies) & set(EXTRA),
            "not a new independent test set",
        )
        check(
            type(self.direct) is bool and (not self.direct or self.version != "locked"),
            "direct control flag",
        )
        if self.mixed:
            declared = set(self.studies)
            if self.scale_commit:
                declared.add("scale")
            check(
                self.direct
                and len(set(self.mixed)) == len(self.mixed)
                and set(self.mixed) <= declared & set(DEVELOPMENT)
                and not set(self.mixed) & set(self.independent),
                "mixed controls require a matching development study",
            )
        repeatable = set(self.studies) & set(FRESH)
        if self.direct and "core" in self.studies:
            repeatable.add("core")
        if self.scale_commit:
            repeatable.add("scale")
        check(
            len(self.repeats) == len(set(self.repeats))
            and set(self.repeats) <= repeatable,
            "repeat must have a matching trial and a registered order",
        )
        check(
            type(self.repeat_scale_mixed) is bool
            and (
                not self.repeat_scale_mixed
                or "scale" in set(self.repeats) & set(self.mixed)
            ),
            "mixed repeat requires a first mixture and repeated scaling visit",
        )
        check(
            type(self.repeat_core_mixed) is bool
            and (
                not self.repeat_core_mixed
                or "core" in set(self.repeats) & set(self.mixed)
            ),
            "mixed repeat requires original mixtures and repeat core visits",
        )
        if self.scale_commit is not None:
            check(
                self.version != "locked"
                and re.fullmatch(r"[0-9a-f]{7,40}", self.scale_commit),
                "scale revision",
            )
        check(
            self.version == "locked" or re.fullmatch(r"v[1-9][0-9]*", self.version),
            "candidate id",
        )
        check(re.fullmatch(r"[0-9a-f]{7,40}", self.commit), "revision")
        if self.motion_commit is not None:
            check(
                self.sessions and re.fullmatch(r"[0-9a-f]{7,40}", self.motion_commit),
                "motion revision",
            )
        if self.version == "locked":
            check(
                self.platform == "ap"
                and not self.partial
                and not self.studies
                and self.sessions == ("ap-pairs",),
                "expected the frozen enrollment-only ablation",
            )
            return
        check(
            len(self.studies) == len(set(self.studies))
            and set(self.studies) <= set(CHECKS)
            and (
                ("core" not in self.studies and bool(set(self.studies) & set(NOVEL)))
                if self.partial
                else "core" in self.studies
            ),
            "invalid static study list",
        )
        check(
            len(self.sessions) == len(set(self.sessions))
            and all(
                s in SESSIONS and s.startswith(self.platform + "-")
                for s in self.sessions
            ),
            "invalid dynamic study list",
        )

    def folder(self, root):
        base = root / PLATFORMS[self.platform]
        return base if self.version == "v1" else base / self.version

    @property
    def key(self):
        return {"engine": self.platform, "version": self.version}


def verify_release_order(candidates):
    """Don't relabel a platform's earlier development data as independent.

    Cross-platform locking is documented separately for each release.
    """
    seen = set()
    for c in candidates:
        check(
            not any((c.platform, s) in seen for s in c.independent),
            "reused study marked independent",
        )
        seen.update((c.platform, s) for s in c.studies)


class Inputs:
    def __init__(
        self, original: Path, root: Path, candidates, phones=(), phone_builds=()
    ):
        self.original = original
        self.root = root
        self.candidates = list(candidates)
        verify_release_order(self.candidates)
        keys = {(c.platform, c.version) for c in self.candidates}
        check(
            keys and len(keys) == len(self.candidates), "duplicate or missing candidate"
        )
        check(
            ("ap", "locked") not in keys
            or any(p == "ap" and v != "locked" for p, v in keys),
            "missing paired candidate",
        )
        self.digests = verified_inputs(original / "inputs")
        self.phones = device_runs(phones, self.digests, phone_builds)
        for study in EXTRA:
            if any(study in c.studies for c in self.candidates):
                self.verify_extra(study)
        if any(c.scale_commit for c in self.candidates):
            for sensor in SENSORS:
                folder = self.root / "scale" / f"scale-{sensor}"
                self.digests[folder.name] = verify(folder)

    def verify_extra(self, study):
        for camera in CAMERAS:
            folder = self.root / study / f"{study}-{camera}"
            self.digests[folder.name] = verify(folder)
            if study in FRESH:
                continue
            core = self.original / "inputs" / f"core-{camera}"
            for i in range(8):
                for j in range(5):
                    name = f"{i:05}_{j:04}.jpg"
                    check(
                        (folder / name).read_bytes() == (core / name).read_bytes(),
                        "source enrollment JPEG changed",
                    )
        confirm_input(study, self.digests)

    def source(self, platform, key, candidate=None, *, repeat=False, direct=False):
        check(
            not direct
            or (
                candidate is not None
                and candidate.direct
                and (
                    key in candidate.studies
                    or (key == "scale" and candidate.scale_commit)
                )
            ),
            "unplanned direct control",
        )
        check(
            not repeat or (candidate is not None and key in candidate.repeats),
            "unplanned repeat",
        )
        if candidate is None:
            if key in EXTRA:
                path = self.root / PLATFORMS[platform] / f"{platform}-{key}-before.tsv"
            else:
                path = self.original / "out" / f"{platform}-{key}.tsv"
            version = "original"
        else:
            check(candidate.platform == platform, "platform mismatch")
            version = candidate.version
            if version == "locked":
                check(key == "pairs", "unexpected diagnostic run")
                path = self.root / "apple/provisional/locked-pairs.tsv"
            else:
                path = candidate.folder(self.root) / f"{platform}-{key}.tsv"
        if repeat:
            version += "/repeat"
            path = path.parent / "repeat" / path.name
        if direct:
            path = path.with_name(path.stem + "-direct.tsv")
        with path.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        if repeat:
            first = self.digests[f"{candidate.version}/{path.name}"]
            check(digest != first, "duplicate repeat log including frame times")
        self.digests[f"{version}/{path.name}"] = digest
        return path

    def mixed_log(self, candidate, study, *, direct, repeat=False):
        check(study in candidate.mixed, "undeclared mixed set")
        suffix = "" if study == "third" else "-" + study
        base = candidate.folder(self.root)
        version = candidate.version
        if repeat:
            check(
                (study == "scale" and candidate.repeat_scale_mixed)
                or (study == "core" and candidate.repeat_core_mixed),
                "undeclared mixed repeat",
            )
            base /= "repeat"
            version += "/repeat"
        name = (
            candidate.platform
            + "-mixed"
            + suffix
            + ("-direct" if direct else "")
            + ".tsv"
        )
        options = [p for p in (base / name, base / (name + ".gz")) if p.is_file()]
        check(len(options) == 1, f"expected one file for {name}")
        path = options[0]
        with path.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        if repeat:
            first = self.digests.get(f"{candidate.version}/{path.name}")
            check(first and first != digest, "missing or copied mixed pass")
        self.digests[f"{version}/{path.name}"] = digest
        return path

    def static(self, platform):
        studies = set(STUDIES) - {"smoke"}
        for c in self.candidates:
            if c.platform == platform:
                studies.update(c.studies)
        for study in CHECKS:
            if study in studies:
                yield study, self.source(platform, study)

    def dynamic(self, platform, candidate=None):
        sessions = SESSIONS if candidate is None else candidate.sessions
        for session in sessions:
            engine, key = session.split("-", 1)
            if engine == platform:
                yield session, self.source(engine, key, candidate)
