import * as THREE from "three";

/**
 * The bowstring: one tube from tip to tip through the nocking point, bent in the vertex shader.
 * Waxed linen, with a dark serving where the fingers and the arrow go and a bead of thread above
 * the nock.
 */
export interface BowString {
  mesh: THREE.Mesh;
  /** Ends and nocking point in the frame of the bow; `z` and `x` swing the middle aside (m). */
  shape(
    top: THREE.Vector3,
    nock: THREE.Vector3,
    bot: THREE.Vector3,
    z: number,
    x: number,
  ): void;
}

const R = 0.0015;
const SIDES = 7;

export function createBowString(half: number): BowString {
  // stations along the string in metres from the nock: radius and colour
  const linen = new THREE.Color(0xc9b288);
  const serving = new THREE.Color(0x5a1f16);
  const bead = new THREE.Color(0xd8c48c);
  const st: [number, number, THREE.Color][] = [];
  const plain = (a: number, b: number, n: number) => {
    for (let i = 0; i <= n; i++) st.push([a + ((b - a) * i) / n, R, linen]);
  };
  plain(-half, -0.072, 9);
  // the turns of the serving
  for (let i = 0; i <= 26; i++)
    st.push([-0.07 + i * 0.005, R * (i % 2 ? 1.62 : 1.42), serving]);
  plain(0.062, half, 9);
  st.push([0.0088, R * 1.5, bead], [0.0094, R * 2.3, bead]);
  st.push([0.0118, R * 2.4, bead], [0.0126, R * 1.5, bead]);
  st.sort((a, b) => a[0] - b[0]);

  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  st.forEach(([y, r, c], i) => {
    for (let k = 0; k <= SIDES; k++) {
      const a = (k / SIDES) * Math.PI * 2;
      pos.push(Math.cos(a) * r, y / half, Math.sin(a) * r);
      nor.push(Math.cos(a), 0, Math.sin(a));
      col.push(c.r, c.g, c.b);
      if (i && k) {
        const q = i * (SIDES + 1) + k;
        const p = q - SIDES - 1;
        idx.push(p - 1, p, q, p - 1, q, q - 1);
      }
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);

  const u = {
    uTop: { value: new THREE.Vector3(0, half, 0) },
    uNock: { value: new THREE.Vector3() },
    uBot: { value: new THREE.Vector3(0, -half, 0) },
    uSwing: { value: new THREE.Vector2() },
  };
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.62,
  });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
        uniform vec3 uTop, uNock, uBot;
        uniform vec2 uSwing;`,
      )
      .replace(
        "#include <beginnormal_vertex>",
        /* glsl */ `
        vec3 sEnd = position.y > 0.0 ? uTop : uBot;
        vec3 sDir = normalize(sEnd - uNock) * (position.y > 0.0 ? 1.0 : -1.0);
        vec3 sZ = normalize(cross(vec3(1.0, 0.0, 0.0), sDir));
        vec3 objectNormal = vec3(normal.x, 0.0, 0.0) + sZ * normal.z;`,
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `
        vec3 transformed = mix(uNock, sEnd, abs(position.y));
        float belly = cos(1.5707963 * position.y) + 0.35 * sin(3.1415927 * position.y);
        transformed.z += uSwing.x * belly;
        transformed.x += uSwing.y * belly;
        transformed += vec3(position.x, 0.0, 0.0) + sZ * position.z;`,
      );
  };
  mat.customProgramCacheKey = () => "bow-string";
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "bow_string";
  mesh.frustumCulled = false;
  return {
    mesh,
    shape(top, nock, bot, z, x) {
      u.uTop.value.copy(top);
      u.uNock.value.copy(nock);
      u.uBot.value.copy(bot);
      u.uSwing.value.set(z, x);
    },
  };
}
