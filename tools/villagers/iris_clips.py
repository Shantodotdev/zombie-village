"""Clips only Iris has; run by animate.py inside its own namespace (clip, write, stand, arm, hold, lay, leg, ... come from there)."""
LEAN = 0.50                                                                    # how far along the forearm the basket hangs; the game uses the same number


def basket_arm(fr, off, sway=0.0):
    """Left forearm held level across the waist, the basket's handle over it, the hand closed softly."""
    P = fk(fr, off); s = "l"; sg = SG[s]; S = P["upperarm_l"]; f = fr["spine_02"]; T = S + f @ Vector((-sg * 0.02, -0.235 - 0.01 * sway, -0.285 * HT + 0.008 * sway)); q = frame_q(s, Z + X * -sg * 0.25, X * -sg + Y * 0.15); turn(fr, ["clavicle_l"], R(Y, 2 * sg)); arm(fr, off, s, T, q, X * sg * 0.75 + Y * 0.75 - Z * 0.55); fingers(fr, s, [0.42, 0.48, 0.52, 0.56], 0.4, 1.0)
    return fr


def lantern_arm(fr, off, sway=0.0, up=0.0):
    """Right hand forward at chest height, closed round the ring of a lantern that hangs from it."""
    P = fk(fr, off); S = P["upperarm_r"]; G = S + fr["spine_02"] @ Vector((SR * (0.035 - 0.05 * up), -0.36 - 0.06 * up, (-0.150 + 0.012 * sway + 0.40 * up) * HT)); hold(fr, off, "r", G, X * -SR + Y * -0.25, Y * -0.35 - Z, X * SR * 0.65 - Z * 0.75 + Y * 0.35, 0.86); fingers(fr, "r", 0.84, 0.95, 0.0, 1.0); return fr


def over(frames, f):
    out = []
    for i, (fr, off) in enumerate(frames): fr = {b: q.copy() for b, q in fr.items()}; f(fr, off, i / (len(frames) - 1)); out.append((full(fr), off))
    return out


def carry(t, f, turns=1):
    fr, off = stand.at(t * 3); character(fr); fr, off = sway(fr, off, t, 0.9, 2); turn(fr, HEAD, R(Z, 11 * math.sin(tau * t + 0.7) + 5 * math.sin(tau * 2 * t))); turn(fr, ["head"], R(X, 2.5 * math.sin(tau * 2 * t + 1))); f(fr, off, math.sin(tau * t * 2)); return stand.plant(fr, off)


WALK = [({b: q.copy() for b, q in fr.items()}, off.copy()) for fr, off in WALKED]
write("walk_basket", over(WALK, lambda fr, off, t: basket_arm(fr, off, math.sin(tau * 2 * t)))); write("walk_lantern", over(WALK, lambda fr, off, t: lantern_arm(fr, off, math.sin(tau * 2 * t))))
clip("idle_basket", 6.0, lambda t: carry(t, basket_arm)); clip("idle_lantern", 5.0, lambda t: carry(t, lantern_arm))


def low(t, hips, lean, side=0.0):
    """Down on the right knee, trunk leaning `lean` degrees."""
    fr, off = stand.at(t); br = math.sin(tau * 2 * t); off = Vector((SR * 0.01, 0.10, hips * SC - RH["pelvis"].z + 0.003 * br)); turn(fr, ["pelvis", *UP1], R(X, 8)); turn(fr, UP1, R(X, lean * 0.45)); turn(fr, UP2, R(X, lean * 0.32)); turn(fr, UP3, R(X, lean * 0.23 + 0.8 * br)); turn(fr, UP2, R(Z, side)); turn(fr, HEAD, R(X, -lean * 0.25))
    for s in "lr":
        T, q = stand.foot[s]; q2 = Quaternion(Z, rad(6 * SG[s]))
        if s == "l": leg(fr, off, s, Vector((SG[s] * 0.105, -0.16, RH["foot_l"].z)), q2, FWD + X * SG[s] * 0.15)
        else:                                                                  # knee on the ground, up on the toes behind
            fq = q2 @ R(X, 62); b = RH["ball_r"] - RH["foot_r"]; ball = Vector((SG[s] * 0.10, 0.315 * SC, RH["ball_r"].z)); leg(fr, off, s, ball - fq @ b, fq, FWD * 0.5 - Z + X * SG[s] * 0.10); fr["ball_r"] = q2.copy()
    return fr, off


def pick(t):
    """Chooses a flower, breaks the stem, looks at it, lays it in the basket on her other arm."""
    k = env(t, .02, .20, .34, .46); look = env(t, .40, .52, .62, .72); put = env(t, .64, .76, .82, .94); pluck = env(t, .24, .29, .31, .36); fr, off = low(t, 0.43, 14 + 24 * k - 3 * look, -8 * k * SR + 9 * put * SR); turn(fr, HEAD, R(Z, (14 * put - 6 * k) * SR)); turn(fr, HEAD, R(X, 9 * k + 5 * look + 8 * put)); turn(fr, ["head"], R(Y, 7 * look * SR))
    P = fk(fr, off); rest = Vector((SR * 0.13, -0.27, 0.62)); down = Vector((SR * 0.12, -0.56, 0.155 + 0.05 * pluck)); eye = Vector((SR * 0.05, -0.36, 0.88)); bas = Vector((-SR * 0.09, -0.33, 0.66)); C = rest.lerp(down, k).lerp(eye, look).lerp(bas, put); D = Vector((-SR * 0.25, -0.75 + 0.35 * look, -0.75 * k + 0.35 * look - 0.45 * put - 0.1)); lay(fr, off, "r", C, D, Vector((-SR * 0.85, 0.15, -0.45)), X * SR * 0.8 - Z * 0.5 + Y * 0.3, 0.35 + 0.25 * max(pluck, look, 0.4 * k), 1.5); basket_arm(fr, off, 0); return fr, off


def lay_down(t):
    """Kneels by a grave: arranges the flowers, then stays a while with folded hands."""
    a = env(t, .02, .12, .34, .48); w = math.sin(tau * 5 * t) * a; fr, off = low(t, 0.43, 15 + 21 * a, 0); turn(fr, HEAD, R(X, 17 - 4 * a)); f = 1 - a; P = fk(fr, off)
    for s in "lr":
        sg = SG[s]; g_ = Vector((sg * (0.10 + 0.03 * w * sg), -0.54 - 0.02 * w, 0.17)); fold = Vector((sg * 0.022, -0.265 - 0.012 * (s == "l"), 0.70 + 0.012 * (s == "l"))); lay(fr, off, s, fold.lerp(g_, a), Vector((-sg * (0.55 - 0.35 * a), -0.60 - 0.3 * a, 0.35 - 0.8 * a)), Vector((-sg * (0.8 - 0.3 * a), 0.2, -0.45 - 0.5 * a)), X * sg * 0.85 - Z * 0.5 + Y * 0.35, 0.30, 1.5)
    return fr, off


def bind(t):
    """On the bench, a wreath in her lap: turns it, winds a stem round it."""
    fr, off = sit(t); c = math.sin(tau * 3 * t); turn(fr, UP3, R(X, 6)); turn(fr, HEAD, R(X, 15 + 1.5 * math.sin(tau * t))); turn(fr, HEAD, R(Z, 3 * math.sin(tau * 2 * t))); M = Vector((0, -0.315, SEAT + 0.265)); w = tau * 3 * t
    for s in "lr":
        sg = SG[s]; m = Vector((0.020 * math.cos(w), -0.018 * math.sin(w) - 0.02, 0.030 * math.sin(w) + 0.02)) if s == "r" else Vector((0.004 * c, 0, 0.004 * c)); lay(fr, off, s, M + Vector((sg * 0.095, 0, 0)) + m, Vector((-sg * 0.35, -0.75, 0.10)), Vector((-sg * 0.85, 0.0, -0.35)), X * sg * 0.85 - Z * 0.6 + Y * 0.3, 0.60 if s == "l" else 0.56, 1.0)
    return fr, off


def light(t):
    """Lifts the lantern to a lamp and waits for the wick to take."""
    fr, off = stand.at(t); character(fr); k = env(t, .04, .28, .74, .97); fr, off = sway(fr, off, 0, 0); turn(fr, HEAD, R(X, -17 * k)); turn(fr, UP3, R(X, -4 * k)); turn(fr, UP3, R(Z, 5 * k * SR)); lantern_arm(fr, off, 0.6 * math.sin(tau * 3 * t) * k, k); return stand.plant(fr, off)


clip("pick", 4.6, pick); clip("lay", 7.0, lay_down); clip("bind", 4.0, bind); clip("light", 3.2, light, False)
