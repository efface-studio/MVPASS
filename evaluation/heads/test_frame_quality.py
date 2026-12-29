"""Small geometric controls; no production model, object storage or camera."""

import unittest
from dataclasses import replace

import numpy as np

from camera import CAMERAS
from frame_quality import project, summary
from render import Pose
from scene import Placement


class ProjectionTests(unittest.TestCase):
    def test_probe_counts_include_clipped_inputs_at_93px_boundary(self):
        rows = [
            {
                "camera": camera,
                "task": task,
                "inside": inside,
                "face_band_px": width,
                "eyes_px": 30.0,
                "luma_p95_p05": 40.0,
                "clipped_fraction": 0.1,
                "edge_rms": 2.0,
            }
            for camera in CAMERAS
            for width, inside, task in (
                (120, 1, "reference"),
                (92.99, 0, "probe"),
                (93, 1, "probe"),
            )
        ]
        for part in summary(rows):
            self.assertEqual(
                (part["inside"], part["under_93"], part["probes"]), (1, 1, 2)
            )
            self.assertEqual(part["max_face_px"], 93)
        with self.assertRaises(ValueError):
            list(summary(rows[3:]))

    def test_known_eye_separation_and_inverse_distance(self):
        a = np.array([[-0.032, 0.0, 0.0], [0.032, 0.0, 0.0]], dtype=np.float32)
        d = np.zeros_like(a)
        p = Placement("A", 1.0, Pose())
        for camera in CAMERAS.values():
            near = project(camera, p, (a, d, d, d))
            far = project(camera, replace(p, distance=2.0), (a, d, d, d))
            self.assertAlmostEqual(
                float(np.ptp(near[:, 0])), 0.064 * camera.focal, places=3
            )
            self.assertAlmostEqual(
                float(np.ptp(far[:, 0])) * 2, 0.064 * camera.focal, places=3
            )
            self.assertAlmostEqual(
                float(near[:, 1].mean()), 0.46 * camera.height, places=3
            )

    def test_rotation_and_offset(self):
        a = np.array([[-0.032, 0.0, 0.0], [0.032, 0.0, 0.0]], dtype=np.float32)
        d = np.zeros_like(a)
        cam = CAMERAS["fhd"]
        p = Placement("A", 1.0, Pose(yaw=35), x=0.05)
        eyes = project(cam, p, (a, d, d, d))
        self.assertLess(np.ptp(eyes[:, 0]), 0.064 * cam.focal)
        self.assertGreater(eyes[:, 0].mean(), cam.width / 2)
