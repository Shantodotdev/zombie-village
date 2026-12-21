#!/bin/bash
# usage: sheet.sh OUT.png COLS W H ELEV AZIM id1 id2 ...   (ids = model file stems in public/assets/models)
cd "$(dirname "$0")/../.."
OUT=$1; COLS=$2; W=$3; H=$4; EL=$5; AZ=$6; shift 6
M=public/assets/models; P=tools/assets/previews; mkdir -p $P
args=(); files=()
for id in "$@"; do args+=("$M/$id.glb::$P/$id.png"); files+=("$P/$id.png"); done
_ZO_DOCTOR=0 blender -b --factory-startup --python tools/assets/render_batch.py -- $W $H $EL $AZ "${args[@]}" 2>&1 | grep -E "Error|Trace"
python3 tools/assets/montage.py "$OUT" $COLS "${files[@]}" 2>&1 | grep -iE "error|Trace"
echo sheet-done
