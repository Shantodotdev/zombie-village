#!/bin/bash
# The possessed woman from nothing: tools/possessed/make.sh <work dir>   (about 10 minutes; needs Blender with MPFB, python3 with numpy and Pillow, node)
set -e
W=$(realpath -m "$1"); T=$(dirname "$(realpath "$0")"); OUT=$T/../../public/assets/zombies/human; B="${BLENDER:-blender} -b --python-exit-code 1 --python"; mkdir -p "$W/out"
$B "$T/base.py" -- "$W"                                    # a starved body with long limbs, and its skeleton
$B "$T/sculpt.py" -- "$W"                                  # ribs, spine, joints, tendons, the torn mouth
$B "$T/bake.py" -- "$W" 2048                               # the light mesh, teeth, eyes, nails, maps
python3 "$T/paint.py" "$W" "$W/out"                        # skin
$B "$T/export.py" -- "$W/low.blend" "$W/body.glb"
node "$T/poses.mjs" "$W/body.glb" "$W/poses.json"          # how the game will bend her (src/features/zombies/weird.ts)
$B "$T/joints.py" -- "$W"                                  # hips and shoulders that hold together when bent like that
$B "$T/gown.py" -- "$W" 2048                               # the gown, hung in both poses
python3 "$T/paint_gown.py" "$W" "$W/out"
python3 "$T/strands.py" "$W/out"
$B "$T/hair.py" -- "$W"                                    # the hair, fallen in both poses
$B "$T/export.py" -- "$W/all.blend" "$OUT/possessed.glb"
cp "$W"/out/* "$OUT/"
