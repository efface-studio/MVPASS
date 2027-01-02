"""Separate foreground selection from identity choice in groups."""

from camera import CAMERAS
from protocol import ROOM, Exposure, Visit
from render import Pose
from scene import Placement


def groups(profile):
    # Include the case where only a bystander is in the registered set.
    for front, bystander, third in [
        ("J", "E", "K"),
        ("I", "F", "A"),
        ("H", "L", "D"),
        ("E", "J", "H"),
        ("F", "I", "C"),
        ("L", "H", "J"),
    ]:
        for side, direction in [("left", -1), ("right", 1)]:
            for count, distance, category in [
                (2, 1.8, "pair"),
                (2, 1.0, "tie"),
                (3, 1.8, "group"),
            ]:
                frames = []
                for i in range(3):
                    pose = Pose(0.4 * i, -0.6 + 0.3 * i, smile=0.08)
                    people = [
                        Placement(front, 1.0, pose, direction * (0.21 + 0.002 * i)),
                        Placement(
                            bystander,
                            distance,
                            Pose(2, -1),
                            -direction * 0.21 * distance,
                        ),
                    ]
                    if count == 3:
                        people.append(Placement(third, 2.1, Pose(-2, 1), 0, 0.09))
                    camera = CAMERAS[profile]
                    frames.append(
                        Exposure(
                            camera.stamp(i * (camera.fps // 10)), tuple(people), ROOM
                        )
                    )
                # "tie" has no ground-truth primary. Report selections and
                # abstentions separately, never include it in accuracy.
                yield Visit(
                    "probe", profile, front, 1000, f"{category}-{side}", tuple(frames)
                )
