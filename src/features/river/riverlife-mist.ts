import * as THREE from "three";
import type { GameContext } from "../../core/types";
import { getGround } from "../ground/ground";
import { GROUND_GLSL } from "../ground/glsl";
import { RIVER_LINE } from "../ground/river-shape";

/**
 * Low mist on the river from dusk to dawn. A ribbon of a few thin sheets, one above the other,
 * each as dense as the slice of air it stands for: the eye looks through more of it towards the
 * distance, as in real ground mist. It thins to nothing where the bank rises through a sheet and
 * close to the camera, so no edge shows.
 */

const SHEETS = [0.08, 0.17, 0.27, 0.38, 0.5, 0.63, 0.78, 0.95, 1.15, 1.38];
const COLS = 6;
/** How far it spills over the banks, in metres. */
const SPILL = 6;

export function createMist(ctx: GameContext) {
  const ground = getGround();
  const pos: number[] = [];
  const flow: number[] = [];
  const idx: number[] = [];
  let row = 0;
  for (let i = 0; i < RIVER_LINE.length; i += 3) {
    const s = RIVER_LINE[i];
    if (Math.abs(s.x) > 170) continue;
    for (let c = 0; c <= COLS; c++) {
      const off = ((c / COLS) * 2 - 1) * (s.half + SPILL);
      pos.push(s.x - s.dz * off, ground.waterY, s.z + s.dx * off);
      flow.push(s.along, off, s.half);
      if (row && c) {
        const b = row * (COLS + 1) + c;
        const a = b - COLS - 1;
        idx.push(a - 1, b - 1, a, a, b - 1, b);
      }
    }
    row++;
  }
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("aFlow", new THREE.Float32BufferAttribute(flow, 3));
  geo.setIndex(idx);
  geo.instanceCount = SHEETS.length;
  const sheet = new Float32Array(SHEETS.length * 2);
  SHEETS.forEach((y, k) => {
    const lo = k ? (SHEETS[k - 1] + y) / 2 : 0;
    const hi = k < SHEETS.length - 1 ? (SHEETS[k + 1] + y) / 2 : y + 0.2;
    sheet.set([y, hi - lo], k * 2);
  });
  geo.setAttribute("aSheet", new THREE.InstancedBufferAttribute(sheet, 2));

  const uniforms = {
    uHeight: { value: ground.heightTex },
    uNoise: { value: ground.noiseTex },
    uT: { value: 0 },
    uAmount: { value: 0 },
    uColor: { value: new THREE.Color() },
    uGlow: { value: new THREE.Color() },
    uLightDir: { value: new THREE.Vector3(0, 1, 0) },
  };
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec3 aFlow;
      attribute vec2 aSheet;
      uniform float uT;
      varying vec3 vW;
      varying vec3 vFlow;
      varying vec2 vSheet;
      void main() {
        vW = position + vec3(0.0, aSheet.x, 0.0);
        // the sheets heave a little, or trunks and walls would be cut by level lines
        float k = aSheet.x * 9.0;
        vW.y += aSheet.x * (0.1 * sin(aFlow.x * 0.23 + aFlow.y * 0.5 - uT * 0.13 + k)
          + 0.08 * sin(aFlow.x * 0.094 - aFlow.y * 0.34 - uT * 0.05 + k * 1.7));
        vFlow = aFlow;
        vSheet = aSheet;
        gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${GROUND_GLSL}
      uniform float uT, uAmount;
      uniform vec3 uColor, uGlow, uLightDir;
      varying vec3 vW;
      varying vec3 vFlow;
      varying vec2 vSheet;
      void main() {
        vec3 v = vW - cameraPosition;
        float dist = length(v);
        v /= dist;
        float side = 1.0 - smoothstep(vFlow.z * 0.55, vFlow.z + ${SPILL.toFixed(1)}, abs(vFlow.y));
        float clear_ = smoothstep(0.0, 0.55, vW.y - groundH(vW.xz));
        float near_ = smoothstep(2.0, 11.0, dist) * smoothstep(0.08, 0.8, abs(cameraPosition.y - vW.y));
        // from below, a sheet would show as a line in the air
        float under = 1.0 - 0.85 * smoothstep(-0.25, 0.1, vW.y - cameraPosition.y);
        float a = side * clear_ * near_ * under;
        if (a < 0.004) discard;
        // it goes with the water, the upper sheets a little ahead, and turns over as it goes
        vec2 q = vec2(vFlow.x - uT * (0.42 + 0.16 * vSheet.x), vFlow.y);
        float n0 = texture2D(uNoise, q * vec2(0.011, 0.019) + vSheet.x * 0.021).r;
        float n1 = texture2D(uNoise, q * vec2(0.034, 0.052) + vec2(uT * 0.0016, vSheet.x * 0.06)).g;
        float n2 = texture2D(uNoise, q * vec2(0.09, 0.13) - vec2(uT * 0.004, vSheet.x * 0.17)).b;
        float n = n0 * 0.5 + n1 * 0.34 + n2 * 0.16;
        // wisps stand up out of a thinner bed
        float lift = vSheet.x / ${SHEETS[SHEETS.length - 1].toFixed(2)};
        float dens = smoothstep(0.3 + 0.26 * lift, 0.62 + 0.22 * lift, n) * (1.0 - 0.55 * lift);
        float path = min(vSheet.y / max(abs(v.y), 0.02), 4.5);
        a *= 1.0 - exp(-path * dens * 0.17 * uAmount);
        a *= exp(-max(dist - 35.0, 0.0) * 0.011);
        float toLight = max(dot(v, uLightDir), 0.0);
        vec3 col = uColor * (0.85 + 0.3 * n1) + uGlow * (0.35 + 1.5 * pow(toLight, 5.0));
        gl_FragColor = vec4(col, a);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  // "pond…" keeps it out of the water's mirror
  mesh.name = "pond_mist";
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  mesh.visible = false;
  ctx.scene.add(mesh);

  const MOON = new THREE.Color().setRGB(0.075, 0.07, 0.068);
  const SUN = new THREE.Color().setRGB(0.34, 0.24, 0.14);
  const PALE = new THREE.Color();
  let level = -1;

  return (dt: number, time: number): void => {
    const t = ctx.time;
    if (!t) return;
    const n = t.nightFactor;
    const want =
      t.phase === "night"
        ? 0.85
        : t.phase === "dawn"
          ? 0.62
          : t.phase === "dusk"
            ? Math.min(1, n * 1.4)
            : 0;
    // it gathers slowly and the morning sun takes a while to eat it up
    if (level < 0) level = want;
    level += (want - level) * (1 - Math.exp(-dt / (want > level ? 5 : 14)));
    mesh.visible = level > 0.02;
    if (!mesh.visible) return;
    uniforms.uT.value = time;
    uniforms.uAmount.value = level;
    const c = uniforms.uColor.value;
    const fog = ctx.scene.fog as THREE.FogExp2 | null;
    if (fog) c.copy(fog.color);
    // droplets are white: they take the light's colour only in part
    const y = 0.3 * c.r + 0.55 * c.g + 0.15 * c.b;
    c.lerp(PALE.setRGB(y, y * 1.02, y * 1.07), 0.4 + 0.4 * Math.min(1, y * 3));
    const moon = Math.max(0, (n - 0.5) * 2);
    c.r += MOON.r * moon * 0.55;
    c.g += MOON.g * moon * 0.55;
    c.b += MOON.b * moon * 0.55;
    const byMoon = t.moonDir.y > t.sunDir.y;
    uniforms.uLightDir.value.copy(byMoon ? t.moonDir : t.sunDir);
    if (byMoon) uniforms.uGlow.value.copy(MOON).multiplyScalar(moon);
    else uniforms.uGlow.value.copy(SUN).multiplyScalar(1 - moon);
  };
}
