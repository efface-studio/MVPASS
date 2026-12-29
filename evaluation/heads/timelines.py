"""Input clocks, not end-to-end hardware latency. Preserve unfinished sessions."""

from collections import Counter, defaultdict

from metrics import summary

from measures import outcomes


def attempts(c):
    for name, clips in c.motion.items():
        groups = defaultdict(list)
        for clip in clips:
            if clip.visit.mode == "enroll":
                groups[clip.visit.mm].append(clip)
        for mm, items in groups.items():
            counts = Counter(item.result for item in items)
            times = [item.elapsed for item in items if item.result == "registered"]
            clock = summary(times)
            yield {
                "run": name,
                "enrollment_mm": mm,
                "attempts": len(items),
                "registered": len(times),
                "within_5s": sum(t <= 5000 for t in times),
                "registered_ids": "".join(
                    i.visit.subject for i in items if i.result == "registered"
                ),
                "already_enrolled": counts["enrolled"],
                "unfinished": counts["unfinished"],
                "similar": counts["similar"],
                "inconsistent": counts["inconsistent"],
                "presentation": counts["presentation"],
                "success_mean_input_ms": clock["mean"],
                "success_p95_input_ms": clock["p95"],
            }


def visits(c):
    for name, clips in c.motion.items():
        groups = defaultdict(list)
        for clip in clips:
            if clip.visit.mode == "scan":
                # In paired mode each independently recorded template has
                # the same visitor sequences. These are correlated exposures.
                source = "paired" if name == "ap-pairs" else clip.source
                groups[source, None].append(clip)
                groups[source, clip.visit.mm].append(clip)
        for (source, mm), items in groups.items():
            times = summary(i.elapsed for i in items if i.query().outcome == "correct")
            costs = summary(s.cpu_ms for i in items for s in i.history)
            yield {
                "run": name,
                "gallery_source": source,
                "mm": mm,
                "trials": len(items),
                **outcomes([i.query() for i in items]),
                "correct_mean_input_ms": times["mean"],
                "correct_p95_input_ms": times["p95"],
                "frame_count": costs["n"],
                "mean_frame_ms": costs["mean"],
                "p95_frame_ms": costs["p95"],
            }
