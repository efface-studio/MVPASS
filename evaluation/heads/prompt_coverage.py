"""Post-hoc coverage of recorded motion. Never generate a response from a prompt."""

from observations import check

# Output hints are the only shared signal. iOS records an additional phase,
# but the Android instrumented trial leaves that field empty.
INSTRUCTIONS = {
    "고개를 왼쪽으로 돌리고 기다려 주세요": "left",
    "고개를 오른쪽으로 돌리고 기다려 주세요": "right",
    "두 눈을 잠깐 감았다 떠 주세요": "eyes",
    "입을 살짝 벌렸다 닫아 주세요": "mouth",
}
OTHER = {
    "그대로 잠시 멈춰 주세요",
    "눈과 입이 보이도록 해 주세요",
    "눈을 떠 주세요",
    "다시 정면을 바라봐 주세요",
    "입을 다물어 주세요",
    "정면을 바라봐 주세요",
    "정면을 한 번 더 확인할게요",
    "카메라 렌즈를 정면으로 바라봐 주세요",
    "카메라와 눈높이를 맞춰 주세요",
}


def channels(pose):
    # The scheduled arrival trajectory has up to four degrees of yaw sway.
    # This is a description of input, never a threshold used by an app.
    return {
        "left": pose.yaw < -4,
        "right": pose.yaw > 4,
        "eyes": pose.blink > 0,
        "mouth": pose.jaw > 0,
    }


def first_action(hints, poses):
    """An upper bound: even incidental motion later in the video counts."""
    check(len(hints) == len(poses) > 0, "unaligned sequence")
    check(all(h in INSTRUCTIONS or h in OTHER for h in hints), "unclassified prompt")
    index = next((i for i, h in enumerate(hints) if h in INSTRUCTIONS), None)
    if index is None:
        return "none", None, None, None, None
    action = INSTRUCTIONS[hints[index]]
    # Physical front-camera orientation was not measured. Count both signs.
    reflected = {"left": "right", "right": "left"}.get(action, action)
    later = [channels(p) for p in poses[index + 1 :]]
    # Hint i is an output, so frame i cannot respond. The last exposure
    # under that hint is the first one that produces a different output.
    n = next(
        (j + 1 for j, h in enumerate(hints[index + 1 :]) if h != hints[index]),
        len(later),
    )
    return (
        action,
        int(any(x[action] for x in later)),
        int(any(x[reflected] for x in later)),
        int(any(x[action] for x in later[:n])),
        int(any(x[reflected] for x in later[:n])),
    )


def prompt_rows(clips_by_run):
    for run, clips in clips_by_run.items():
        for c in clips:
            check(c.mode == "rgb", "non-rgb recording")
            hints = [step.hint for step in c.history]
            poses = [frame.people[0].pose for frame in c.visit.frames[: len(hints)]]
            action, direct, reflected, active, active_mirror = first_action(
                hints, poses
            )
            yield {
                "run": run,
                "visit": c.visit_id,
                "task": c.visit.mode,
                "profile": c.visit.profile,
                "mm": c.visit.mm,
                "subject": c.visit.subject,
                "first_action": action,
                "present_later": direct,
                "present_later_if_mirrored": reflected,
                "during_first_hint": active,
                "during_first_hint_if_mirrored": active_mirror,
                "result": c.result,
            }


def ranges(clips_by_run):
    for run, clips in clips_by_run.items():
        tasks = {}
        for c in clips:
            values = tuple(f.people[0].pose for f in c.visit.frames)
            check(
                tasks.setdefault(c.visit.mode, values) == values,
                "mixed movement within task",
            )
        for task, poses in sorted(tasks.items()):
            row = {"run": run, "task": task, "frames": len(poses)}
            for channel in ("yaw", "pitch", "roll", "blink", "jaw"):
                values = [getattr(p, channel) for p in poses]
                row[channel + "_min"] = min(values)
                row[channel + "_max"] = max(values)
            yield row
