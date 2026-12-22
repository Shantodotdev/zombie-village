"""Builds the player's footsteps: python3 steps.py <fantozzi flac dir> <tinyworlds dir> <dirt dir> <out dir>
(<dirt dir> holds single steps cut from Freesound 353799 as step_dirt1.ogg to step_dirt6.ogg)

Each step is one even mix: the body's weight (a soft low thump), the sole on the ground (a clean
recording, always from the same set so that no step falls out of line) and the grass or grit it moves.
Running steps are heavier and stir up more, instead of being walking steps played faster.
"""
import glob, os, subprocess, sys
import numpy as np

SR = 44100
rng = np.random.default_rng(11)
SOLE, TINY, DIRT, OUT = sys.argv[1:5]


def read(f):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", f, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    a = np.frombuffer(raw, np.float32).astype(float)
    on = np.flatnonzero(np.abs(a) > 0.04 * np.abs(a).max())[0]
    return a[max(0, on - 120):]


def tilt(a, lo, hi, slope=2):
    """Band limits with soft shoulders."""
    F, f = np.fft.rfft(a, len(a) + 4096), np.fft.rfftfreq(len(a) + 4096, 1 / SR)
    g = 1 / np.sqrt(1 + (lo / np.maximum(f, 1)) ** (2 * slope)) / np.sqrt(1 + (f / hi) ** (2 * slope))
    return np.fft.irfft(F * g)[: len(a)]


def rate(a, r):
    return np.interp(np.arange(0, len(a) - 1, r), np.arange(len(a)), a)


def shape(a, attack, hold, fall):
    t = np.arange(len(a)) / SR
    return a * np.minimum(1, t / attack) ** 1.5 * np.exp(-np.maximum(0, t - hold) / fall)


def rms(a):
    k = int(0.18 * SR)
    return np.sqrt(np.mean(a[:k] ** 2)) + 1e-9


def calm(a, k=3.2):
    """Round off single clicks that stick out of the texture."""
    lim = k * rms(a)
    return np.where(np.abs(a) > lim, np.sign(a) * (lim + (1 - np.exp(-(np.abs(a) - lim) / lim)) * lim * 0.6), a)


def put(out, a, at, gain):
    i = int(at * SR)
    n = min(len(a), len(out) - i)
    out[i : i + n] += a[:n] * gain


def thump(f0, f1, fall):
    t = np.arange(int(0.22 * SR)) / SR
    f = f1 + (f0 - f1) * np.exp(-t / 0.03)
    a = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.minimum(1, t / 0.006) * np.exp(-t / fall)
    return a + 0.5 * shape(tilt(rng.normal(size=len(t)), 40, 190), 0.005, 0.0, fall) * 3


soles = [read(f) for f in sorted(glob.glob(SOLE + "/*Sand*"))]
dirts = [read(f"{DIRT}/step_dirt{i}.ogg") for i in (1, 2, 4, 5, 6)]
leaves = [read(f"{TINY}/leaves0{i}.ogg") for i in (1, 2)]
gravel = read(f"{TINY}/gravel.ogg")


def swish(length):
    """Blades brushing past the shin."""
    n = int(length * SR)
    t = np.linspace(0, 1, n)
    a = tilt(rng.normal(size=n), 1400, 5200, 1) * np.sin(np.pi * t**0.7) ** 2
    knots = np.arange(0, n + 300, 300)
    grain = np.interp(np.arange(n), knots, rng.uniform(0.25, 1.0, len(knots)))
    return a * grain


def step(kind, run, i):
    out = np.zeros(int((0.42 if run else 0.5) * SR))
    r = rng.uniform(0.93, 1.05) * (0.9 if run else 1)
    if kind == "grass":
        a = shape(calm(tilt(rate(soles[i % len(soles)], r * 0.8), 170, 2700, 1)), 0.007, 0.12, 0.07)
        b = shape(calm(tilt(rate(soles[(i * 5 + 2) % len(soles)], r * 0.88), 300, 2600, 1)), 0.02, 0.05, 0.06)
        l = shape(calm(tilt(rate(leaves[i % 2], rng.uniform(0.75, 0.95)), 500, 4200, 1)), 0.03, 0.1, 0.08)
        # the turf itself, dull under the blades
        e = shape(calm(tilt(rate(dirts[(i * 3) % len(dirts)], r * 0.9), 110, 850, 1)), 0.008, 0.1, 0.06)
        s = swish(0.3 if run else 0.36)
        put(out, e / rms(e), 0, 0.75)
        put(out, a / rms(a), 0, 1.0)
        put(out, b / rms(b), 0.05 if run else rng.uniform(0.1, 0.13), 0.3 if run else 0.42)
        put(out, l / rms(l), 0.02, 0.6 if run else 0.4)
        put(out, s / rms(s), 0.0, 0.55 if run else 0.32)
    else:
        a = shape(calm(tilt(rate(dirts[i % len(dirts)], r), 90, 4200, 1)), 0.006, 0.16, 0.08)
        off = int(rng.uniform(0.05, 0.3) * SR)
        g = shape(calm(tilt(rate(gravel[off:], rng.uniform(0.85, 1.05)), 700, 5200, 1)), 0.015, 0.06, 0.07)
        put(out, a / rms(a), 0, 1.0)
        put(out, g / rms(g), 0.03, 0.55 if run else 0.32)
    t = thump(92 if run else 80, 52 if run else 56, 0.055 if run else 0.04)
    put(out, t / rms(t), 0, 0.95 if run else 0.5)
    out = tilt(out, 38, 9000, 1)
    out *= 0.12 / rms(out)
    pk = np.abs(out).max()
    if pk > 0.7:
        out = np.tanh(out / 0.7) * 0.7
        out *= 0.12 / rms(out)
    k = int(0.05 * SR)
    out[-k:] *= np.linspace(1, 0, k) ** 2
    return out


os.makedirs(OUT, exist_ok=True)
for kind in ("grass", "dirt"):
    for run in (False, True):
        for i in range(8):
            a = step(kind, run, i).astype(np.float32)
            name = f"{OUT}/{'run' if run else 'step'}_{kind}{i + 1}.ogg"
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "-", "-c:a", "libvorbis", "-q:a", "5", name], input=a.tobytes(), check=True)
