"""Voices of the bent ones, made from sounds the game already has (all CC0) and a synthetic throat.

    python3 tools/sound/weird.py      # writes croak, shriek, bones and slap into public/assets/sounds
"""
import subprocess
from pathlib import Path
import numpy as np

R = 44100
DIR = Path(__file__).resolve().parents[2] / "public/assets/sounds"
rng = np.random.default_rng(7)


def load(name):
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(DIR / f"{name}.ogg"), "-ac", "1", "-ar", str(R), "-f", "f32le", "-"],
        capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).astype(float)


def save(name, x, peak=0.89):
    x = x - x.mean()
    n = min(len(x) // 4, int(0.02 * R))
    x[-n:] *= np.linspace(1, 0, n)
    x[: R // 1000] *= np.linspace(0, 1, R // 1000)
    x = np.tanh(x / np.abs(x).max() * 1.15)
    x = x / np.abs(x).max() * peak
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(R), "-ac", "1", "-i", "-", "-c:a", "libvorbis", "-q:a", "4",
         str(DIR / f"{name}.ogg")], input=x.astype(np.float32).tobytes(), check=True)
    print(name, f"{len(x) / R:.2f}s rms {np.sqrt((x**2).mean()):.3f}")


def speed(x, k):
    """Faster and higher, or slower and lower; `k` may change along the way."""
    k = np.broadcast_to(k, (len(x),)) if np.ndim(k) == 0 else k
    at = np.cumsum(k)
    at = at[at < len(x) - 1]
    return np.interp(at, np.arange(len(x)), x)


def put(out, x, t, gain=1.0):
    i = int(t * R)
    x = x[: max(0, len(out) - i)]
    out[i : i + len(x)] += x * gain


def band(x, lo, hi):
    f = np.fft.rfft(x)
    w = np.fft.rfftfreq(len(x), 1 / R)
    f *= 1 / (1 + (lo / np.maximum(w, 1)) ** 4) / (1 + (w / hi) ** 4)
    return np.fft.irfft(f, len(x))


def throat(formants, ms=26):
    """What one click of the vocal cords sounds like through a throat."""
    t = np.arange(int(R * ms / 1000)) / R
    return sum(a * np.exp(-np.pi * bw * t) * np.sin(2 * np.pi * f * t) for f, bw, a in formants)


def croak(seconds, f0, f1, wide):
    """The death rattle: single clicks, so slow that one hears each."""
    n = int(seconds * R)
    out = np.zeros(n + R // 5)
    t = 0.02
    while t < seconds - 0.05:
        k = t / seconds
        f = f0 + (f1 - f0) * k + 5 * np.sin(k * 9)
        open_ = 1 + wide * np.sin(np.pi * k)  # the mouth opens and closes
        h = throat([(560 * open_, 90, 1), (1130 * open_, 120, 0.8), (2380, 190, 0.5), (3350, 260, 0.3), (190, 60, 0.6)])
        e = min(1, t / 0.12) * min(1, (seconds - t) / 0.35) * (0.7 + 0.3 * rng.random())
        put(out, h, t, e)
        if rng.random() < 0.3:
            put(out, h, t + 0.006 + 0.004 * rng.random(), e * 0.5)
        t += (1 / f) * (1 + (rng.random() - 0.5) * 0.35)
    air = band(rng.normal(size=len(out)), 700, 3800)
    env = np.interp(np.arange(len(out)) / R, [0, 0.1, seconds * 0.7, seconds], [0, 0.05, 0.035, 0])
    return out + air * env


for i, (s, a, b, w) in enumerate([(1.7, 34, 19, 0.25), (1.2, 26, 41, 0.4), (2.2, 22, 15, 0.15), (0.9, 45, 24, 0.5), (1.5, 18, 30, 0.35)]):
    save(f"croak{i + 1}", croak(s, a, b, w))

cracks = [load(f"wood_crack{i}") for i in (1, 2, 3, 4)]
for i in range(4):
    out = np.zeros(int((0.55 + 0.15 * i) * R))
    t = 0.0
    while t < len(out) / R - 0.12:
        c = speed(cracks[rng.integers(4)], 1.7 + rng.random() * 1.3)
        c = band(c[: int(0.09 * R)], 350, 9000) * np.exp(-np.arange(min(len(c), int(0.09 * R))) / (0.018 * R))
        put(out, c / np.abs(c).max(), t, 0.4 + 0.6 * rng.random())
        t += 0.03 + rng.random() ** 2 * 0.22
    save(f"bones{i + 1}", out)

for i, (name, k) in enumerate([("cry_woman1", 0.8), ("cry_woman3", 0.72), ("cry_woman4", 0.86)]):
    v = load(name)
    v = v / np.abs(v).max()
    bend = k * (1 + 0.1 * np.sin(np.linspace(0, 26, len(v))) + np.linspace(0.12, -0.18, len(v)))
    low = speed(v, bend)
    high = speed(v, bend * 1.52)
    out = np.zeros(len(low) + int(0.45 * R))
    swell = low[: int(0.4 * R)][::-1] * np.linspace(0, 1, int(0.4 * R)) ** 2
    put(out, swell, 0, 0.6)
    put(out, low, 0.4)
    put(out, high, 0.4, 0.55)
    tt = np.arange(len(out)) / R
    out = out * (0.72 + 0.28 * np.sign(np.sin(2 * np.pi * 31 * tt)))  # torn to pieces by the throat
    rattle = croak(len(out) / R - 0.2, 60, 30, 0.4)[: len(out)]
    put(out, rattle / np.abs(rattle).max(), 0, 0.3)
    save(f"shriek{i + 1}", band(out, 180, 7500))

for i in range(5):
    s = speed(load(f"step_dirt{i + 1}"), 1.22 + 0.1 * rng.random())[: int(0.17 * R)]
    out = np.zeros(int(0.19 * R))
    put(out, s / np.abs(s).max(), 0.004)
    skin = band(rng.normal(size=int(0.03 * R)), 500, 2600) * np.exp(-np.arange(int(0.03 * R)) / (0.006 * R))
    put(out, skin / np.abs(skin).max(), 0, 0.8)  # a bare palm
    for _ in range(3):  # nails
        c = np.exp(-np.arange(400) / 60) * np.sin(np.arange(400) * 2 * np.pi * (3200 + 1800 * rng.random()) / R)
        put(out, c, 0.012 + 0.03 * rng.random(), 0.22)
    save(f"slap{i + 1}", out, 0.8)
