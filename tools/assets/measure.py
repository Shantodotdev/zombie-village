"""blender -b --python measure.py  -> work/trunk_radius.json (trunk radius near the ground for trees; canopy radius)."""
import bpy, os, json, numpy as np
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
res = {}
for tid in ("island_tree_01", "island_tree_02", "island_tree_03", "tree_small_02"):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=os.path.join(ROOT, "public/assets/models", f"{tid}.glb"))
    pts = []
    for o in bpy.context.scene.objects:
        if o.type != "MESH":
            continue
        for v in o.data.vertices:
            w = o.matrix_world @ v.co
            pts.append((w.x, -w.y, w.z))  # glTF x, z, y(up)
    p = np.array(pts)
    low = p[(p[:, 2] > 0.15) & (p[:, 2] < 0.7)]
    # trunk radius: robust (80th percentile of distance from low-vertex centroid)
    c = low[:, :2].mean(0)
    d = np.linalg.norm(low[:, :2] - c, axis=1)
    res[tid] = dict(xcentre=round(float((p[:, 0].min() + p[:, 0].max()) / 2), 3), trunk=round(float(np.percentile(d, 85)), 3), canopy=round(float(np.percentile(np.linalg.norm(p[:, :2], axis=1), 97)), 3))
print("TRUNK", json.dumps(res))
json.dump(res, open(os.path.join(ROOT, "tools/assets/work/trunk_radius.json"), "w"))
