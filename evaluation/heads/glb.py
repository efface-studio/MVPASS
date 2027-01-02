"""Write one self-contained, metre-scale glTF 2.0 bust for each synthetic identity."""

import argparse
import json
import struct
from pathlib import Path

import numpy as np

from assets import HERE
from mesh import SUBJECTS
from packing import geometry, material_image
from render import model

EXPRESSIONS = ("blink", "smile", "jaw")
ARRAY = 34962
INDEX = 34963


def chunk(tag, data, pad):
    padded = data + pad * (-len(data) % 4)
    return struct.pack("<I4s", len(padded), tag) + padded


class Bust:
    def __init__(self, label):
        self.storage = bytearray()
        self.primitives = []
        self.doc = {
            "asset": {
                "version": "2.0",
                "generator": "MovePass synthetic camera evaluation",
            },
            "scene": 0,
            "scenes": [{"nodes": [0]}],
            "nodes": [{"name": "Model " + label, "mesh": 0}],
            "meshes": [
                {
                    "name": "Head " + label,
                    "primitives": self.primitives,
                    "weights": [0.0] * len(EXPRESSIONS),
                    "extras": {"targetNames": EXPRESSIONS},
                }
            ],
            "bufferViews": [],
            "accessors": [],
            "images": [],
            "textures": [],
            "samplers": [{"wrapS": 33071, "wrapT": 33071}],
            "materials": [],
        }

    def view(self, data, target=None):
        self.storage.extend(b"\0" * (-len(self.storage) % 4))
        view = {"buffer": 0, "byteOffset": len(self.storage), "byteLength": len(data)}
        if target is not None:
            view["target"] = target
        self.storage.extend(data)
        self.doc["bufferViews"].append(view)
        return len(self.doc["bufferViews"]) - 1

    def attribute(self, values, *, position=False, index=False):
        if index:
            data = values.reshape(-1, 1).astype("<u2", copy=False)
        else:
            data = values.astype("<f4", copy=False)
        if not len(data) or not np.isfinite(data).all():
            raise ValueError("missing or invalid mesh attribute")
        entry = {
            "bufferView": self.view(data.tobytes(), INDEX if index else ARRAY),
            "componentType": 5123 if index else 5126,
            "type": {1: "SCALAR", 2: "VEC2", 3: "VEC3"}[data.shape[1]],
            "count": len(data),
        }
        if position:
            entry["min"] = data.min(axis=0).tolist()
            entry["max"] = data.max(axis=0).tolist()
        self.doc["accessors"].append(entry)
        return len(self.doc["accessors"]) - 1

    def material(self, mesh):
        slot = len(self.doc["materials"])
        self.doc["images"].append(
            {
                "name": mesh.role,
                "bufferView": self.view(material_image(mesh)),
                "mimeType": "image/png",
            }
        )
        self.doc["textures"].append({"sampler": 0, "source": slot})
        mat = {
            "name": mesh.role,
            "doubleSided": True,
            "pbrMetallicRoughness": {
                "baseColorTexture": {"index": slot},
                "metallicFactor": 0,
                "roughnessFactor": {"eyes": 0.32, "teeth": 0.48, "hair": 0.66}.get(
                    mesh.role, 0.84
                ),
            },
        }
        if mesh.role in ("eyes", "lashes", "brows", "hair"):
            mat.update(
                alphaMode="MASK", alphaCutoff=0.06 if mesh.role == "eyes" else 0.33
            )
        self.doc["materials"].append(mat)
        return slot

    def add(self, mesh):
        g = geometry(mesh)
        # All materials are primitives of one mesh. A single expression weight
        # moves eyelids and lashes together and applies the matching normal change.
        self.primitives.append(
            {
                "attributes": {
                    "POSITION": self.attribute(g.positions, position=True),
                    "NORMAL": self.attribute(g.normals),
                    "TEXCOORD_0": self.attribute(g.uv),
                },
                "indices": self.attribute(g.faces, index=True),
                "material": self.material(mesh),
                "targets": [
                    {
                        "POSITION": self.attribute(d, position=True),
                        "NORMAL": self.attribute(n),
                    }
                    for d, n in zip(g.targets, g.normal_deltas, strict=True)
                ],
            }
        )

    def encode(self):
        self.doc["buffers"] = [{"byteLength": len(self.storage)}]
        meta = json.dumps(self.doc, allow_nan=False, separators=(",", ":")).encode()
        body = chunk(b"JSON", meta, b" ") + chunk(b"BIN\0", self.storage, b"\0")
        return struct.pack("<4sII", b"glTF", 2, len(body) + 12) + body


def export(label):
    bust = Bust(label)
    for mesh in model(label)[0]:
        bust.add(mesh)
    return bust.encode()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=HERE / "deliver" / "models")
    parser.add_argument("--labels", default="".join(SUBJECTS))
    args = parser.parse_args()
    if not args.labels or set(args.labels) - SUBJECTS.keys():
        parser.error("unknown model")
    args.output.mkdir(parents=True, exist_ok=True)
    for label in args.labels:
        path = args.output / f"{label}.glb"
        size = path.write_bytes(export(label))
        print(label, size, flush=True)


if __name__ == "__main__":
    main()
