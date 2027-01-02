"""Read exported glTF objects independently of the writer and check every subject."""

import json
import struct
import unittest
from io import BytesIO

import numpy as np
from PIL import Image

from assets import HERE
from mesh import SUBJECTS
from render import model


class PackedModelTests(unittest.TestCase):
    def load(self, label):
        data = (HERE / "deliver" / "models" / f"{label}.glb").read_bytes()
        self.assertEqual(struct.unpack_from("<4sII", data), (b"glTF", 2, len(data)))
        size, kind = struct.unpack_from("<I4s", data, 12)
        self.assertEqual(kind, b"JSON")
        self.assertEqual(size % 4, 0)
        doc = json.loads(data[20 : 20 + size])
        length, kind = struct.unpack_from("<I4s", data, 20 + size)
        self.assertEqual(kind, b"BIN\0")
        self.assertEqual(length + 28 + size, len(data))
        self.assertEqual(length % 4, 0)
        self.assertNotIn("uri", doc["buffers"][0])
        self.doc = doc
        self.blob = memoryview(data)[28 + size :]

    def view(self, index):
        v = self.doc["bufferViews"][index]
        offset = v["byteOffset"]
        self.assertEqual(offset % 4, 0)
        region = self.blob[offset : offset + v["byteLength"]]
        self.assertEqual(len(region), v["byteLength"])
        return region

    def values(self, index):
        a = self.doc["accessors"][index]
        dtype = {5126: "<f4", 5123: "<u2"}[a["componentType"]]
        dims = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}[a["type"]]
        x = np.frombuffer(self.view(a["bufferView"]), dtype=dtype)
        self.assertEqual(x.size, dims * a["count"])
        self.assertTrue(np.isfinite(x).all())
        return x.reshape(-1, dims)

    def test_projection_attributes(self):
        for label in SUBJECTS:
            with self.subTest(label=label):
                self.load(label)
                (mesh,) = self.doc["meshes"]
                self.assertEqual(
                    mesh["extras"]["targetNames"], ["blink", "smile", "jaw"]
                )
                self.assertEqual(mesh["weights"], [0, 0, 0])
                for orig, part in zip(model(label)[0], mesh["primitives"], strict=True):
                    self.assertEqual(
                        self.doc["materials"][part["material"]]["name"], orig.role
                    )
                    elements = self.values(part["indices"]).reshape(-1, 3)
                    attrs = part["attributes"]
                    xyz = self.values(attrs["POSITION"])
                    self.assertLess(elements.max(), len(xyz))
                    self.assertGreaterEqual(xyz[:, 1].min(), -0.28001)
                    normals = self.values(attrs["NORMAL"])
                    np.testing.assert_allclose(
                        np.linalg.norm(normals, axis=1), 1, atol=2e-6
                    )
                    # The face in the model must be the same face that was projected.
                    if orig.role == "skin":
                        np.testing.assert_array_equal(
                            xyz[elements], orig.xyz[orig.faces]
                        )
                        np.testing.assert_array_equal(
                            self.values(attrs["TEXCOORD_0"])[elements], orig.uv
                        )
                    poses = (orig.blink, orig.smile, orig.jaw)
                    for target, delta in zip(part["targets"], poses, strict=True):
                        if orig.role == "skin":
                            np.testing.assert_array_equal(
                                self.values(target["POSITION"])[elements],
                                delta[orig.faces],
                            )
                        moved = normals + self.values(target["NORMAL"])
                        np.testing.assert_allclose(
                            np.linalg.norm(moved, axis=1), 1, atol=2e-6
                        )

    def test_only_head_region_exported(self):
        for label in SUBJECTS:
            with self.subTest(label=label):
                self.load(label)
                (image,) = (i for i in self.doc["images"] if i["name"] == "skin")
                with Image.open(BytesIO(self.view(image["bufferView"]))) as stream:
                    atlas = np.asarray(stream)
                visible = atlas[:, :, 3] != 0
                self.assertLess(visible.mean(), 0.7)
                self.assertFalse(atlas[~visible].any())
                skin = model(label)[0][0]
                y, x = atlas.shape[:2]
                u, v = np.rint(skin.uv.reshape(-1, 2) * [x, y] - 0.5).astype(int).T
                np.testing.assert_array_equal(atlas[v, u], skin.texture[v, u])


if __name__ == "__main__":
    unittest.main()
