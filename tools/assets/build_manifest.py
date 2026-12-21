"""Writes public/assets/manifest.json and public/assets/CREDITS.md from work/meta_*.json + the table below. Plain python3."""
import json, os, glob
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
W = os.path.join(ROOT, "tools/assets/work")
M = os.path.join(ROOT, "public/assets/models")
PH = "Poly Haven (https://polyhaven.com), CC0 1.0"
CC0 = "CC0-1.0"


def ph(slug):
    return f"https://polyhaven.com/a/{slug}"


# id -> (category, source slug / url, license, extra)
T = {}
for i, (cat, slug) in {
    "island_tree_01": ("tree", "island_tree_01"), "island_tree_02": ("tree", "island_tree_02"), "island_tree_03": ("tree", "island_tree_03"),
    "tree_small_02": ("tree", "tree_small_02"),
    "shrub_01": ("shrub", "shrub_01"), "shrub_02": ("shrub", "shrub_02"), "shrub_03": ("shrub", "shrub_03"), "shrub_04": ("shrub", "shrub_04"),
    "grass_medium_01": ("groundcover", "grass_medium_01"), "grass_medium_01b": ("groundcover", "grass_medium_01"),
    "grass_tall_01": ("groundcover", "grass_medium_01"), "grass_medium_02": ("groundcover", "grass_medium_02"),
    "grass_medium_02b": ("groundcover", "grass_medium_02"), "dandelion_01": ("groundcover", "dandelion_01"),
    "celandine_01": ("groundcover", "celandine_01"), "celandine_01b": ("groundcover", "celandine_01"),
    "nettle_plant": ("groundcover", "nettle_plant"), "nettle_plant_b": ("groundcover", "nettle_plant"),
    "boulder_01": ("rock", "boulder_01"), "rock_moss_01": ("rock", "rock_moss_set_01"), "rock_moss_02": ("rock", "rock_moss_set_01"),
    "rock_moss_03": ("rock", "rock_moss_set_01"), "rock_moss_04": ("rock", "rock_moss_set_01"), "stone_01": ("rock", "stone_01"),
    "tree_stump_01": ("prop", "tree_stump_01"), "dead_tree_trunk": ("prop", "dead_tree_trunk"),
    "wooden_bucket_01": ("prop", "wooden_bucket_01"), "wooden_barrel_01": ("prop", "wooden_barrels_01"),
    "wooden_barrel_02": ("prop", "wooden_barrels_01"), "wooden_crate_01": ("prop", "wooden_crate_01"),
    "wooden_lantern_01": ("prop", "wooden_lantern_01"), "Lantern_01": ("prop", "Lantern_01"), "stone_fire_pit": ("prop", "stone_fire_pit"),
    "wooden_picnic_table": ("prop", "wooden_picnic_table"), "wicker_basket_01": ("prop", "wicker_basket_01"),
    "hatchet": ("weapon", "hatchet"), "fish_knife": ("weapon", "fish_knife"),
}.items():
    T[i] = (cat, ph(slug), PH)

ORIENT = {
    "tree": "Origin at the trunk base centre, y=0 is the ground, +Y up, metres. Leaf/foliage material is alphaMode MASK (alphaCutoff 0.45), double sided. Poly Haven trees are small (3-5 m): scale 1.5-3x for a forest feel if needed.",
    "shrub": "Origin at the plant base, y=0 ground, +Y up, metres. Foliage material MASK + double sided.",
    "groundcover": "Origin at the plant base, y=0 ground, +Y up, metres. One material, alphaMode MASK (cutoff 0.4), double sided. Meant to be instanced.",
    "rock": "Origin at the bottom centre of the bounding box, y=0 is the lowest point (sink it 5-10 cm into the terrain), +Y up, metres.",
    "prop": "Origin at the bottom centre of the bounding box, y=0 is the ground contact, +Y up, metres.",
}
SPECIAL = {
    "bow": dict(category="weapon", license="CC0-1.0 (original work, modelled procedurally in Blender; textures generated procedurally)", source="tools/assets/model_weapons.py (own work)",
                orientation="Upright along +Y, grip centre at the origin (limb tips at y=+-0.733), aim direction -Z (arrow flies toward -Z, archer is on the +Z side). Belly/string side faces +Z. Meshes: 'bow' (wood limbs, leather grip, horn nocks, arrow shelf at x=-0.024,y=+0.086 left of the grip) and 'string' (separate tube mesh, 17 rings along Y from y=+0.72 to -0.72 at z=+0.164, radius 1.3 mm). To animate the draw, move the string vertices toward +Z by d*(1-|y|/0.72) (centre vertex moves most; the limb tips are fixed) or replace it with your own line."),
    "arrow": dict(category="weapon", license="CC0-1.0 (original work, modelled procedurally in Blender; textures generated procedurally)", source="tools/assets/model_weapons.py (own work)",
                  orientation="Along -Z: nock end at the origin (z=0), steel broadhead tip at z=-0.806, shaft radius 4.5 mm, 3 feathers (1 red cock feather + 2 grey-white) between z=-0.04 and -0.165. Total length 0.806 m. Feather material is alphaMode MASK + double sided."),
    "hatchet": dict(orientation="Origin at the bottom centre of the handle (butt end), handle along +Y, head at the top (y~0.2-0.29). Axe head thickness along X, the cutting edge points toward +Z. 0.289 m long. Rotate in your viewmodel rig so the edge faces forward (-Z)."),
    "fish_knife": dict(orientation="Origin at the bottom centre of the handle (butt end), blade pointing +Y, 0.216 m long, flat sides facing +-Z, width 2.9 cm along X, thickness 1.6 cm. It is a small fillet/fish knife; scale ~1.15x for a hunting-knife look."),
}
anim = {}
out = []
trunk = json.load(open(os.path.join(W, "trunk_radius.json")))
metas = {}
for f in glob.glob(os.path.join(W, "meta_*.json")):
    m = json.load(open(f))
    metas.setdefault(m["id"], {})[m["lod"]] = m
order = ["tree", "shrub", "groundcover", "rock", "prop", "weapon", "animal"]
ids = sorted(metas, key=lambda i: (order.index((T.get(i) or (SPECIAL.get(i, {}).get("category"),))[0]), i))
for oid in ids:
    m0 = metas[oid][0]
    e = dict(id=oid, file=f"models/{oid}.glb")
    cat = T[oid][0] if oid in T else SPECIAL[oid]["category"]
    if 1 in metas[oid]:
        e["lod1"] = f"models/{oid}_lod1.glb"
        e["lod1Tris"] = metas[oid][1]["tris"]
    bbf = os.path.join(W, f"billboard_{oid}.json")
    if os.path.exists(bbf):
        b = json.load(open(bbf))
        e["billboard"] = f"models/{oid}_billboard.png"
        e["billboardPx"] = b["px"]
        e["billboardSize"] = b["size_m"]
        e["billboardCenterX"] = trunk[oid]["xcentre"]
    e["category"] = cat
    e["tris"] = m0["tris"]
    e["height"] = m0["height"]
    if oid in ("bow", "arrow"):
        ext = m0["extent_gltf"]
        if oid == "arrow":
            e.pop("height", None)
            e["length"] = round(ext["z"][1] - ext["z"][0], 3)
        else:
            e["height"] = round(ext["y"][1] - ext["y"][0], 3)
            e["depth"] = round(ext["z"][1] - ext["z"][0], 3)
        e["footprintRadius"] = 0.0
    else:
        e["footprintRadius"] = trunk[oid]["trunk"] if oid in trunk else m0["radius"]
    e["footprint"] = [m0["size"][0], m0["size"][1]]  # full extents along X and Z
    if oid in trunk:
        e["canopyRadius"] = trunk[oid]["canopy"]
    e["bytes"] = m0["bytes"]
    sp = SPECIAL.get(oid, {})
    e["orientation"] = sp.get("orientation", ORIENT.get(cat, ""))
    e["license"] = sp.get("license", CC0)
    e["source"] = sp.get("source", T[oid][1] if oid in T else "")
    if oid not in T and "source" not in sp:
        pass
    out.append(e)
# cow (not processed by blender)
cow_glb = os.path.join(M, "cow.glb")
out.append(dict(id="cow", file="models/cow.glb", category="animal", tris=2130, height=1.52, footprintRadius=0.45, footprint=[0.76, 2.65],
                animations=["Idle", "Idle2", "IdleHeadLow", "Eat", "Walk", "Run", "Death", "Headbutt", "Kick"], bytes=os.path.getsize(cow_glb),
                orientation="Skinned mesh (1 skeleton, 29 joints). Faces +Z, feet on y=0, body centred at the origin, scaled to real size (about 1.5 m tall including horns, shoulder about 1.35 m, 2.65 m long). Animation clips are in-place loops: use THREE.AnimationMixer. Stylised flat-colour low-poly (no textures, 7 flat materials).",
                license="CC0-1.0", source="https://poly.pizza/m/26zM1outCr (Quaternius, 'Cow', Animated Animal Pack)"))
for e in out:
    if e["id"] in ("bow", "arrow") and "source" not in e:
        pass
json.dump(out, open(os.path.join(ROOT, "public/assets/manifest.json"), "w"), indent=2)
print("manifest entries", len(out))
# ---- credits
lines = ["# Credits and licences", "", "Everything in `models/` and the extra `textures/` below is CC0 1.0 / public domain; credit is not required, it is given here for transparency.", "",
         "Processed (decimated, re-packed foliage cards, merged, resized) by `tools/assets/`. The originals are untouched in `raw-assets/`.", "",
         "## Poly Haven (CC0 1.0, https://polyhaven.com)", ""]
phs = {}
for e in out:
    if e["source"].startswith("https://polyhaven.com"):
        phs.setdefault(e["source"], []).append(e["id"])
for u, ids_ in sorted(phs.items()):
    lines.append(f"- {u.split('/')[-1]}: {u} -> {', '.join(ids_)}")
lines += ["", "## Quaternius via Poly Pizza (CC0 1.0)", "", "- Cow (Animated Animal Pack): https://poly.pizza/m/26zM1outCr, author Quaternius (https://quaternius.com) -> `models/cow.glb` (rescaled, clips renamed Idle/Idle2/IdleHeadLow/Eat/Walk/Run/Death/Headbutt/Kick)",
          "", "## Own work (CC0 1.0)", "",
          "- `models/bow.glb`, `models/arrow.glb`: modelled in Blender by `tools/assets/model_weapons.py`, with procedural textures from `tools/assets/texgen.py`.",
          "- `textures/plowed_field/{diff,nor,arm}.jpg`, `textures/water_ripples/nor.jpg`: tileable procedural textures from `tools/assets/gen_textures.py` (ambientCG was unreachable from the build machine).",
          "", "## Existing textures (Poly Haven CC0)", "",
          "bark_brown_02, brown_mud_leaves_01, clay_roof_tiles_02, forest_ground_04, leafy_grass, medium_wood etc. were provided with the project (Poly Haven, CC0).", "",
          "## Not used (not on the approved source list)", "",
          "- A more realistic rigged dairy cow (CC0, 24k tris, https://corevault.dev/examples/dairy-cow-rig) exists on corevault.dev, which is not one of the approved sources, so it was NOT downloaded.", ""]
open(os.path.join(ROOT, "public/assets/CREDITS.md"), "w").write("\n".join(lines).replace("medium_wood etc.", "medieval_wood, etc."))
