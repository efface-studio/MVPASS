"""A second instruction for the same 5.4 s enrollment exercise."""

import math
from dataclasses import replace

from motion import sweep


def elapsed_arc(t):
    """One revolution, with 200 ms of continuous acceleration at each end."""
    span = 3.2
    ramp = 0.2
    extent = span - ramp
    u = max(0.0, min(span, t - 1.6))

    def entrance(x):
        return 0.5 * (x - ramp * math.sin(math.pi * x / ramp) / math.pi)

    if u < ramp:
        return entrance(u) / extent
    if u > span - ramp:
        return 1 - entrance(span - u) / extent
    return (u - ramp * 0.5) / extent


def guided_pose(t):
    """Front, gentle turn, full oval, return. No input from a recognition result."""
    original = sweep(t)
    if t <= 1 or t >= 5.4:
        return original
    reach = min(1.0, (t - 1) / 0.6, (5.4 - t) / 0.6)
    scale = 0.5 * (1 - math.cos(math.pi * reach))
    angle = math.tau * elapsed_arc(t)
    # Preserve the small nod, translation, roll, blink and smile of the
    # recorded control trajectory. Only the requested oval changes.
    return replace(
        original,
        yaw=23 * scale * math.cos(angle) + 0.6 * math.sin(3 * t),
        pitch=16 * scale * math.sin(angle) + 0.4 * math.cos(4 * t),
    )
