"""Run with Blender 4.5 in a fresh background process: blender -b --factory-startup -P tools/bake-street.py"""
import hashlib
import json
import struct
from pathlib import Path

import bpy
import numpy as np

root = Path(__file__).resolve().parents[1] / "improvements-test"
assets = json.loads((root / "assets/manifest.json").read_text())["assets"]
course = json.loads((root / "trackzones/street.json").read_text())
road, = [e for e in course["entities"] if e.get("modelURL", "").endswith("/streetrtrack.fbx")]
source = root / assets[road["modelURL"]]["path"]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=str(source), use_image_search=False, use_anim=False)
points, faces = [], []
for obj in sorted(bpy.context.scene.objects, key=lambda o: o.name):
    if obj.type != "MESH":
        continue
    mesh = obj.data
    mesh.calc_loop_triangles()
    offset = len(points)
    for vertex in mesh.vertices:
        x, y, z = obj.matrix_world @ vertex.co
        points.append((x, z, -y))  # Blender Z up to DarkRide Y up
    reverse = obj.matrix_world.to_3x3().determinant() < 0
    for triangle in mesh.loop_triangles:
        ids = [offset + i for i in triangle.vertices]
        faces.append(ids[::-1] if reverse else ids)

p, remap = np.unique(np.asarray(points, dtype="<f4"), axis=0, return_inverse=True)
lo, hi = p.min(0), p.max(0)
print("Bounds", lo, hi, "size", hi-lo, "triangles", len(faces))
assert np.isfinite(p).all() and np.all(hi > lo)
unit = ((p-lo)/(hi-lo)).astype("<f4")
tri = remap.reshape(-1)[np.asarray(faces)].astype("<u4")
a, b, c = unit[tri].transpose(1,0,2)
tri = tri[np.any(np.cross(b-a,c-a) != 0, axis=1)]
assert 0 < len(tri) <= 200000 and len(unit) <= 3*len(tri)
header = struct.pack("<4s4I13f", b"DRCM", 1, 1, len(unit), len(tri), 0,
                     *lo, *hi, *unit.min(0), *unit.max(0))
data = header + unit.tobytes() + tri.tobytes()
assert len(data) == 72+12*(len(unit)+len(tri)) <= 8388608
out = root / "assets" / (hashlib.sha256(data).hexdigest()+".collision")
out.write_bytes(data)
print(out.name, len(unit), len(tri), len(data))
