"""
Strands of the possessed woman's hair: long, black, wet, stuck together in locks.
  python3 tools/possessed/strands.py <out dir>     -> possessed_hair_diff.webp (colour, coverage), _nor.jpg, _arm.jpg
"""
import os, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.join(HERE, "..", "villagers"))

COL = dict(mass=(.004, .246), lock=(.254, .446), lock2=(.454, .626), thin=(.634, .756), sparse=(.764, .906), wisp=(.914, .996))   # columns of the atlas; roots at the top


def main(out):
    from PIL import Image
    import iris_strands as S
    S.DARK, S.MID, S.LIGHT = (np.float32(c) for c in ((7, 6, 7), (22, 19, 21), (52, 46, 48)))
    cv = S.Canvas(); cv.c[:] = S.DARK; r = np.random.default_rng(12); v = (0, 1)
    cv.strands(COL["mass"], r, 620, "a", v); cv.strands(COL["lock"], r, 300, "lock", v); cv.strands(COL["lock"], r, 60, "b", v); cv.strands(COL["lock2"], r, 210, "lock", v)
    cv.strands(COL["thin"], r, 95, "lock", v); cv.strands(COL["sparse"], r, 62, "sparse", v); cv.strands(COL["wisp"], r, 15, "wisp", v)
    d, n = cv.finish(.7); f = f"{out}/possessed_hair_diff.webp"; Image.fromarray(d).save(f, quality=82, exact=True, method=5); Image.fromarray(n).save(f"{out}/possessed_hair_nor.jpg", quality=80)
    h, w = d.shape[:2]; y = np.linspace(0, 1, h)[:, None]; lum = d[..., :3].mean(2) / 52; arm = np.stack([np.clip(.45 + .55 * y + 0 * lum, 0, 1), np.clip(.62 - .16 * lum, 0, 1), np.zeros((h, w))], 2)
    Image.fromarray((arm * 255).astype(np.uint8)).save(f"{out}/possessed_hair_arm.jpg", quality=80); print("STRANDS", os.path.getsize(f) // 1024, "KB")


if __name__ == "__main__": main(sys.argv[1])
