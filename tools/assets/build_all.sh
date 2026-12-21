#!/bin/bash
# Rebuilds every processed model (one Blender process at a time). Usage: tools/assets/build_all.sh
cd "$(dirname "$0")/../.."
export _ZO_DOCTOR=0
B="blender -b --factory-startup --python"
$B tools/assets/proc_tree.py -- island_tree_01 island_tree_02 island_tree_03 tree_small_02
$B tools/assets/proc_solid.py -- all
$B tools/assets/proc_plants.py -- all
$B tools/assets/model_weapons.py
$B tools/assets/billboards.py -- island_tree_01 island_tree_02 island_tree_03 tree_small_02
python3 tools/assets/proc_cow.py
echo BUILD_ALL_DONE
