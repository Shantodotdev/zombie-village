import * as THREE from "three";

/**
 * The walk of those that are bent out of shape. Nobody has recorded it, so it is worked out here:
 * hands and feet are given their places on the ground, and arms and legs are fitted to reach them.
 *
 * `spider`: chest down between the shoulders, elbows and knees above the back, the head wrung up.
 * `bridge`: bent over backwards on hands and feet, head first, the face upside down.
 */
export type WeirdClip =
  | "spider"
  | "spiderIdle"
  | "spiderAttack"
  | "bridge"
  | "bridgeIdle"
  | "bridgeAttack";

/** Ground speed (m/s) at which hands and feet do not slide. */
export const WEIRD_PACE = 1.9;

type V3 = [number, number, number];

interface Rest {
  bone: THREE.Object3D;
  /** World rotation and place in the bind pose. */
  q: THREE.Quaternion;
  p: THREE.Vector3;
}

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const V = (a: V3) => new THREE.Vector3(...a);

/** Rotation whose y axis is `dir` and whose x axis is `side` as far as it can be. */
function frame(dir: THREE.Vector3, side: THREE.Vector3): THREE.Quaternion {
  const y = dir.clone().normalize();
  const x = side.clone().addScaledVector(y, -side.dot(y)).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(x, y, x.clone().cross(y)),
  );
}

const SPINE = [
  "pelvis",
  "spine_01",
  "spine_02",
  "spine_03",
  "neck_01",
  "head",
] as const;

const FINGERS = ["index", "middle", "ring", "pinky", "thumb"] as const;

/** One moment of the walk. */
interface Pose {
  /** Middle of the hips. */
  hips: THREE.Vector3;
  /** For each bone of the spine: pitch (90 = flat on the belly), then turn and tilt (degrees). */
  spine: V3[];
  /** Bent backwards. */
  over: boolean;
  /** Left, right. */
  hands: {
    at: THREE.Vector3;
    fingers: THREE.Vector3;
    palm: THREE.Vector3;
    /** 0: up on the tips of the fingers, 1: a claw. */
    claw: number;
  }[];
  /** 0..2π, for what never stops: the fingers. */
  beat: number;
  /** Ball of the foot, and the way the foot points. */
  feet: { at: THREE.Vector3; toes: THREE.Vector3 }[];
  /** Where elbows and knees go, for the left side. */
  elbow: THREE.Vector3;
  knee: THREE.Vector3;
}

class Poser {
  private rest = new Map<string, Rest>();
  private root: THREE.Object3D;
  readonly arm: number;
  readonly leg: number;
  private made = new Map<string, THREE.Quaternion>();
  private at = new Map<string, THREE.Vector3>();

  constructor(source: THREE.Object3D) {
    source.updateMatrixWorld(true);
    source.traverse((o) => {
      if (this.rest.has(o.name)) return;
      this.rest.set(o.name, {
        bone: o,
        q: o.getWorldQuaternion(new THREE.Quaternion()),
        p: o.getWorldPosition(new THREE.Vector3()),
      });
    });
    this.root = this.rest.get("pelvis")!.bone.parent!;
    const d = (a: string, b: string) =>
      this.rest.get(a)!.p.distanceTo(this.rest.get(b)!.p);
    this.arm = d("upperarm_l", "lowerarm_l") + d("lowerarm_l", "hand_l");
    this.leg = d("thigh_l", "calf_l") + d("calf_l", "foot_l");
  }

  private set(name: string, q: THREE.Quaternion): void {
    const { bone } = this.rest.get(name)!;
    this.made.set(name, q);
    if (name === "pelvis") return;
    this.at.set(name, this.child(name, bone));
  }

  /** Where a bone starts, given its parent. */
  private child(name: string, bone = this.rest.get(name)!.bone) {
    const up = bone.parent!.name;
    return bone.position
      .clone()
      .applyQuaternion(this.made.get(up)!)
      .add(this.at.get(up)!);
  }

  /** Bend a limb so that its end comes to `to`; returns nothing, the bones are set. */
  private reach(
    upper: string,
    lower: string,
    end: string,
    to: THREE.Vector3,
    pole: THREE.Vector3,
    straight: THREE.Vector3 | null,
  ): void {
    const R = (n: string) => this.rest.get(n)!;
    const a = R(upper).p.distanceTo(R(lower).p);
    const b = R(lower).p.distanceTo(R(end).p);
    const from = this.child(upper);
    const way = to.clone().sub(from);
    const d = THREE.MathUtils.clamp(
      way.length(),
      Math.abs(a - b) + 0.01,
      (a + b) * 0.995,
    );
    way.normalize();
    const out = pole.clone().addScaledVector(way, -pole.dot(way)).normalize();
    const along = (a * a + d * d - b * b) / (2 * d);
    const joint = from
      .clone()
      .addScaledVector(way, along)
      .addScaledVector(out, Math.sqrt(Math.max(0, a * a - along * along)));
    const tip = from.clone().addScaledVector(way, d);
    const d1 = joint.clone().sub(from).normalize();
    const d2 = tip.sub(joint).normalize();
    const hinge = d1.clone().cross(d2).normalize();
    const r1 = R(lower).p.clone().sub(R(upper).p).normalize();
    const r2 = R(end).p.clone().sub(R(lower).p).normalize();
    const rest = straight ?? r1.clone().cross(r2).normalize();
    const turn = (name: string, now: THREE.Vector3, was: THREE.Vector3) =>
      this.set(
        name,
        frame(now, hinge)
          .multiply(frame(was, rest).invert())
          .multiply(R(name).q),
      );
    turn(upper, d1, r1);
    turn(lower, d2, r2);
  }

  /** Bend the fingers of a hand that has its place. */
  private curl(s: string, claw: number, beat: number): void {
    const rad = THREE.MathUtils.DEG2RAD;
    const palm = Z.clone().applyQuaternion(this.rest.get("hand_" + s)!.q);
    FINGERS.forEach((f, k) => {
      const root = this.rest.get(`${f}_01_${s}`);
      const next = this.rest.get(`${f}_02_${s}`);
      if (!root || !next) return;
      const axis = next.p.clone().sub(root.p).cross(palm).normalize();
      const stir = Math.sin(beat + k * 1.3) * 5;
      const thumb = f === "thumb" ? 0.45 : 1;
      [-24 + claw * 42 + stir, 40 + claw * 8 - stir, 26 + claw * 6].forEach(
        (deg, j) => {
          const name = `${f}_0${j + 1}_${s}`;
          const r = this.rest.get(name);
          if (!r) return;
          const up = r.bone.parent!.name;
          this.set(
            name,
            this.made
              .get(up)!
              .clone()
              .multiply(this.rest.get(up)!.q.clone().invert())
              .multiply(
                new THREE.Quaternion().setFromAxisAngle(
                  axis,
                  deg * thumb * rad,
                ),
              )
              .multiply(r.q),
          );
        },
      );
    });
  }

  /** Local rotations of every bone that is posed, and the place of the hips. */
  pose(p: Pose): { turns: Map<string, THREE.Quaternion>; hips: THREE.Vector3 } {
    this.made.clear();
    this.at.clear();
    const rad = THREE.MathUtils.DEG2RAD;
    const spin = (axis: THREE.Vector3, deg: number) =>
      new THREE.Quaternion().setFromAxisAngle(axis, deg * rad);
    this.at.set("pelvis", p.hips);
    const flip = p.over ? spin(Y, 180) : new THREE.Quaternion();
    SPINE.forEach((name, i) => {
      const [pitch, yaw, roll] = p.spine[i]!;
      const q = spin(Y, yaw)
        .multiply(flip)
        .multiply(spin(X, p.over ? -pitch : pitch))
        // about its own long axis for the trunk, about the way it looks for the head
        .multiply(spin(i > 3 ? Z : Y, roll))
        .multiply(this.rest.get(name)!.q);
      this.set(name, q);
    });
    const chest = this.made
      .get("spine_03")!
      .clone()
      .multiply(this.rest.get("spine_03")!.q.clone().invert());
    for (const [i, s] of (["l", "r"] as const).entries()) {
      const m = i ? -1 : 1;
      const mirror = (v: THREE.Vector3) => new THREE.Vector3(v.x * m, v.y, v.z);
      // shoulders ride up to the ears
      this.set(
        "clavicle_" + s,
        chest
          .clone()
          .multiply(spin(Z, 16 * m))
          .multiply(this.rest.get("clavicle_" + s)!.q),
      );
      const h = p.hands[i]!;
      this.reach(
        "upperarm_" + s,
        "lowerarm_" + s,
        "hand_" + s,
        h.at,
        mirror(p.elbow),
        null,
      );
      {
        // the hand lies along y with the palm towards z
        const y = h.fingers.clone().normalize();
        const z = h.palm.clone().addScaledVector(y, -h.palm.dot(y)).normalize();
        this.set(
          "hand_" + s,
          new THREE.Quaternion().setFromRotationMatrix(
            new THREE.Matrix4().makeBasis(y.clone().cross(z), y, z),
          ),
        );
      }
      this.curl(s, h.claw, p.beat + i * 2);
      const f = p.feet[i]!;
      const rf = this.rest.get("foot_" + s)!;
      const rb = this.rest.get("ball_" + s)!;
      const sole = rb.p.clone().sub(rf.p);
      const toes = f.toes.clone().normalize();
      const ankle = f.at.clone().addScaledVector(toes, -sole.length());
      this.reach(
        "thigh_" + s,
        "calf_" + s,
        "foot_" + s,
        ankle,
        mirror(p.knee),
        X.clone(),
      );
      const side = Y.clone().cross(toes);
      this.set(
        "foot_" + s,
        frame(toes, side)
          .multiply(frame(sole.normalize(), X).invert())
          .multiply(rf.q),
      );
      const flat = toes.clone().setY(0).normalize();
      this.set(
        "ball_" + s,
        frame(flat, side).multiply(frame(Z, X).invert()).multiply(rb.q),
      );
    }
    const turns = new Map<string, THREE.Quaternion>();
    for (const [name, q] of this.made) {
      const up = this.rest.get(name)!.bone.parent!;
      const above = this.made.get(up.name) ?? this.rest.get(up.name)!.q;
      turns.set(name, above.clone().invert().multiply(q));
    }
    return { turns, hips: this.root.worldToLocal(p.hips.clone()) };
  }
}

const smooth = (a: number, b: number, t: number) =>
  THREE.MathUtils.smoothstep(t, a, b);

/** Clips for one body, whatever its proportions. */
export function weirdClips(
  source: THREE.Object3D,
): Record<WeirdClip, THREE.AnimationClip> {
  const poser = new Poser(source);
  const { arm, leg } = poser;
  const DUTY = 0.6;
  const CYCLE = 0.5;
  /** Ground covered by a hand or foot while it stands. */
  const step = WEIRD_PACE * DUTY * CYCLE;

  /** Offset along the way and height of a limb at `t` (0..1) of its stride. */
  const stride = (t: number, lift: number): [number, number] => {
    t = ((t % 1) + 1) % 1;
    if (t < DUTY) return [step * (0.5 - t / DUTY), 0];
    const k = (t - DUTY) / (1 - DUTY);
    // snatched up, then slapped down
    const s = smooth(0, 0.8, k);
    return [
      step * (s - 0.5),
      lift * Math.sin(Math.PI * Math.min(1, k * 1.1)) ** 0.7,
    ];
  };

  /** `go`: 1 walking, 0 crouching still; `t` 0..1; `rear` 0..1 rises to strike. */
  const spider = (t: number, go: number, rear: number): Pose => {
    const w = t * Math.PI * 2;
    const [lh, lhy] = stride(t, 0.13);
    const [rh, rhy] = stride(t + 0.46, 0.13);
    const [lf, lfy] = stride(t + 0.54, 0.1);
    const [rf, rfy] = stride(t + 0.02, 0.1);
    const breath = (1 - go) * Math.sin(w) * 0.012;
    const sway = go * Math.sin(w) * 7;
    const hip = leg * 0.62 + breath;
    const claw = rear * 0.75;
    const hand = (s: number, z: number, y: number) => {
      const planted = new THREE.Vector3(
        s * arm * 0.66,
        0.075 + y * go,
        0.52 * (leg / 0.75) + arm * 0.36 + z * go,
      );
      const struck = new THREE.Vector3(s * 0.2, 0.95, 0.75);
      return {
        at: planted.lerp(struck, rear),
        fingers: new THREE.Vector3(s * 0.45, -0.1 + y * go * 4 + claw * 0.6, 1),
        palm: new THREE.Vector3(0, -1, claw * 0.6),
        claw: rear,
      };
    };
    const foot = (s: number, z: number, y: number) => ({
      at: new THREE.Vector3(s * leg * 0.52, 0.012 + y * go, 0.06 + z * go),
      toes: new THREE.Vector3(s * 0.65, -0.62, 0.75),
    });
    const up = rear * 58;
    return {
      hips: new THREE.Vector3(sway * 0.003, hip - rear * 0.06, 0),
      spine: [
        [97 - up * 0.45, sway, sway * 0.8],
        [102 - up * 0.7, sway * 0.4, 0],
        [103 - up, -sway * 0.2, 0],
        [94 - up, -sway * 0.7, -sway * 0.6],
        [30 - up * 0.3, -sway * 0.4, 12],
        [-56 + up * 0.45, 0, 20],
      ],
      over: false,
      beat: w,
      hands: [hand(1, lh, lhy), hand(-1, rh, rhy)],
      feet: [foot(1, lf, lfy), foot(-1, rf, rfy)],
      elbow: V([0.7, 1.3, -0.45]).lerp(V([1, 0.2, -0.3]), rear),
      knee: V([0.8, 1.25, 0.2]),
    };
  };

  const bridge = (t: number, go: number, rear: number): Pose => {
    const w = t * Math.PI * 2;
    const [lh, lhy] = stride(t, 0.11);
    const [rh, rhy] = stride(t + 0.45, 0.11);
    const [lf, lfy] = stride(t + 0.55, 0.09);
    const [rf, rfy] = stride(t + 0.03, 0.09);
    const breath = (1 - go) * Math.sin(w) * 0.014;
    const sway = go * Math.sin(w) * 6;
    // the left side of the body is on the right of the way it goes
    const hand = (s: number, z: number, y: number, hit: number) => ({
      at: new THREE.Vector3(
        s * arm * 0.52,
        0.075 + y * go,
        leg * 0.86 + z * go,
      ).lerp(new THREE.Vector3(s * 0.12, 0.62, leg * 0.8 + arm * 1.15), hit),
      fingers: new THREE.Vector3(s * 0.85, hit * 0.4, -0.35 + hit * 1.4),
      palm: new THREE.Vector3(0, -1, 0),
      claw: hit,
    });
    const foot = (s: number, z: number, y: number) => ({
      at: new THREE.Vector3(
        s * leg * 0.36,
        0.012 + y * go,
        -leg * 0.62 + z * go,
      ),
      toes: new THREE.Vector3(s * 0.4, -0.42, -0.8),
    });
    return {
      hips: new THREE.Vector3(
        sway * 0.003,
        leg * 0.78 + breath + rear * 0.05,
        -leg * 0.12 + rear * 0.12,
      ),
      spine: [
        [72, sway, sway * 0.7],
        [84, sway * 0.4, 0],
        [100, 0, 0],
        [116, -sway * 0.6, -sway * 0.5],
        [146, 0, 8],
        [176 - rear * 12, 0, 20],
      ],
      over: true,
      beat: w,
      hands: [hand(-1, lh, lhy, 0), hand(1, rh, rhy, rear)],
      feet: [foot(-1, lf, lfy), foot(1, rf, rfy)],
      elbow: V([-0.8, 0.8, 0.5]),
      knee: V([-0.7, 1, -0.25]),
    };
  };

  const bake = (
    name: WeirdClip,
    seconds: number,
    frames: number,
    at: (t: number) => Pose,
  ): THREE.AnimationClip => {
    const times: number[] = [];
    const turns = new Map<string, number[]>();
    const hips: number[] = [];
    const last = new Map<string, THREE.Quaternion>();
    for (let i = 0; i <= frames; i++) {
      times.push((i / frames) * seconds);
      const p = poser.pose(at(i / frames));
      hips.push(p.hips.x, p.hips.y, p.hips.z);
      for (const [bone, q] of p.turns) {
        const before = last.get(bone);
        if (before && before.dot(q) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
        last.set(bone, q);
        let list = turns.get(bone);
        if (!list) turns.set(bone, (list = []));
        list.push(q.x, q.y, q.z, q.w);
      }
    }
    return new THREE.AnimationClip(name, seconds, [
      new THREE.VectorKeyframeTrack("pelvis.position", times, hips),
      ...[...turns].map(
        ([bone, v]) =>
          new THREE.QuaternionKeyframeTrack(bone + ".quaternion", times, v),
      ),
    ]);
  };
  /** Up like a snake, down with both hands. */
  const blow = (t: number) => smooth(0, 0.32, t) * (1 - smooth(0.42, 0.62, t));

  return {
    spider: bake("spider", CYCLE, 20, (t) => spider(t, 1, 0)),
    spiderIdle: bake("spiderIdle", 2.6, 12, (t) => spider(t, 0, 0)),
    spiderAttack: bake("spiderAttack", 0.95, 24, (t) => spider(0, 0, blow(t))),
    bridge: bake("bridge", CYCLE, 20, (t) => bridge(t, 1, 0)),
    bridgeIdle: bake("bridgeIdle", 2.8, 12, (t) => bridge(t, 0, 0)),
    bridgeAttack: bake("bridgeAttack", 0.95, 24, (t) => bridge(0, 0, blow(t))),
  };
}
