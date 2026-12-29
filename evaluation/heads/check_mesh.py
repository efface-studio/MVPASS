"""Explicit offline checks after staging the CC0 inputs."""

import unittest

import numpy as np

from mesh import SUBJECTS, head, shape


class MeshTests(unittest.TestCase):
    def test_six_independent_adults(self):
        profiles = set()
        for label, subject in SUBJECTS.items():
            with self.subTest(label=label):
                points, origin, scale = shape(subject)
                eyes = (
                    points[0, 14598:14742].reshape(2, 72, 3).mean(axis=1) - origin
                ) * scale
                self.assertAlmostEqual(
                    np.linalg.norm(eyes[0] - eyes[1]) * 1000, subject.ipd_mm
                )
                # Unique 3D geometry even before fitting hair or adding materials.
                profiles.add(np.round((points[0, :100] - origin) * scale, 5).tobytes())
                parts = head(label)
                self.assertEqual(
                    [m.role for m in parts],
                    ["skin", "eyes", "teeth", "brows", "lashes", "hair"],
                )
                for mesh in parts:
                    self.assertGreaterEqual(int(mesh.faces.min()), 0)
                    self.assertLess(int(mesh.faces.max()), len(mesh.xyz))
                    self.assertEqual(mesh.uv.shape, (*mesh.faces.shape, 2))
                    self.assertTrue(np.isfinite(mesh.uv).all())
                    for coords in [mesh.xyz, mesh.blink, mesh.smile, mesh.jaw]:
                        self.assertTrue(np.isfinite(coords).all())
                        self.assertEqual(coords.shape, mesh.xyz.shape)
                skin = parts[0]
                self.assertGreater(skin.xyz[:, 1].min(), -0.151)
                self.assertLess(skin.xyz[:, 1].max(), 0.15)
                for movement in [skin.smile, skin.blink, skin.jaw]:
                    self.assertGreater(np.abs(movement).max(), 0.001)
        self.assertEqual(len(profiles), 6)


if __name__ == "__main__":
    unittest.main()
