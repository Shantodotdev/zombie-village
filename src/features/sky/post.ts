import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { SMAAPass } from "three/examples/jsm/postprocessing/SMAAPass.js";
import type { Quality } from "../../core/types";
import { SceneAoPass } from "./scene-ao";

const GradeShader = {
  name: "GradeShader",
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uNight: { value: 0 },
    uHorror: { value: 0 },
    uGold: { value: 0 },
    uVignette: { value: 0.25 },
    uGrain: { value: 0 },
    uTime: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uNight;
    uniform float uHorror;
    uniform float uGold;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uTime;
    varying vec2 vUv;

    float hash12( vec2 p ) {
      vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
      p3 += dot( p3, p3.yzx + 33.33 );
      return fract( ( p3.x + p3.y ) * p3.z );
    }

    void main() {
      vec4 tex = texture2D( tDiffuse, vUv );
      vec3 c = tex.rgb;
      float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
      // saturation: slightly rich by day, drained at night
      // a bad night drains everything but the reds
      float red = smoothstep( 0.68, 0.88, ( c.r - max( c.g, c.b ) ) / max( c.r, 1e-4 ) );
      float sat = mix( 1.1, 0.78, uNight );
      sat = mix( sat, mix( 0.52, 1.0, red ), uHorror );
      c = mix( vec3( l ), c, sat );
      // gentle filmic contrast around middle grey (cuts the flat, hazy look)
      c = 0.18 * pow( max( c, 0.0 ) / 0.18, vec3( mix( 1.12, 1.04, uNight ) ) );
      // warm day / golden hour grade, teal-blue night grade
      vec3 dayTint = mix( vec3( 1.05, 1.0, 0.91 ), vec3( 1.1, 0.98, 0.84 ), uGold );
      // ... then goes from moonlit blue to rust in the dark and a sick yellow in the light
      vec3 sick = mix( vec3( 1.17, 0.96, 0.92 ), vec3( 1.02, 1.03, 0.82 ), smoothstep( 0.01, 0.16, l ) );
      vec3 nightTint = mix( vec3( 0.88, 0.97, 1.1 ), sick, uHorror );
      c *= mix( dayTint, nightTint, uNight );
      // golden hour: cool the shadows, warm the lit side
      float sl = smoothstep( 0.02, 0.45, l );
      c *= mix( vec3( 1.0 ), mix( vec3( 0.9, 0.96, 1.12 ), vec3( 1.06, 1.0, 0.92 ), sl ), uGold );
      // vignette
      vec2 q = vUv - 0.5;
      float v = length( q ) * 1.4142;
      float m = smoothstep( 0.4, 1.05, v );
      c *= 1.0 - uVignette * m * m;
      // film grain (mostly night)
      float n = hash12( vUv * vec2( 1920.0, 1080.0 ) + fract( uTime * 7.31 ) * 713.0 ) - 0.5;
      c *= 1.0 + n * uGrain;
      gl_FragColor = vec4( max( c, 0.0 ), tex.a );
    }`,
};

export interface PostChain {
  render(dt: number): void;
  setSize(w: number, h: number): void;
  /** Resolution of the 3D scene as a share of the full one. */
  setScale(scale: number): void;
  bloom: UnrealBloomPass;
  grade: ShaderPass;
  ao: SceneAoPass;
  dispose(): void;
}

export function createPost(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  quality: Quality,
): PostChain {
  const pr = renderer.getPixelRatio();
  const size = renderer.getSize(new THREE.Vector2());
  const w = Math.max(1, Math.floor(size.x * pr));
  const h = Math.max(1, Math.floor(size.y * pr));

  // the scene is multisampled inside SceneAoPass; the post chain itself is not
  const rt = new THREE.WebGLRenderTarget(w, h, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
  });
  const composer = new EffectComposer(renderer, rt);
  composer.setPixelRatio(pr);
  composer.setSize(size.x, size.y);

  const low = quality.shadowMapSize <= 1024;
  const useAo = !low && !new URLSearchParams(location.search).has("noao");
  const ao = new SceneAoPass(scene, camera, w, h, low ? 2 : 4, useAo);
  composer.addPass(ao);

  const bloom = new UnrealBloomPass(
    new THREE.Vector2(size.x, size.y),
    0.2,
    0.6,
    1.4,
  );
  composer.addPass(bloom);

  const grade = new ShaderPass(GradeShader);
  composer.addPass(grade);

  composer.addPass(new OutputPass());

  const smaa = new SMAAPass();
  composer.addPass(smaa);

  return {
    render: (dt) => composer.render(dt),
    setSize: (cw, ch) => {
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(cw, ch);
    },
    setScale: (scale) => ao.setScale(scale),
    bloom,
    grade,
    ao,
    dispose: () => {
      ao.dispose();
      composer.dispose();
    },
  };
}
