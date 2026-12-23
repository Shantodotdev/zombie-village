import * as THREE from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import type { GameContext, System } from "../../core/types";
import { TimeSystem, lerp, smoothstep } from "./time-of-day";
import { fogBank } from "../horror/fog-bank";
import { aimMoon, createNightDome, moonLowness, patchSkyForFog } from "./skyfx";
import { createClouds } from "./clouds";
import { createPost, type PostChain } from "./post";
import { Ambience } from "./ambience";
import { storm, updateStorm } from "./storm";

/** The environment owns final rendering (post-processing) through render(). */
export interface EnvironmentSystem extends System {
  /** Light, shadow frustum, sky light and clouds as in the first frame, without drawing it. */
  prepare?(): void;
  render?(dt: number): void;
  resize?(w: number, h: number): void;
  /** Resolution of the 3D scene as a share of the full one, changed without a hitch. */
  setScale?(scale: number): void;
}

/** Tuning knobs (linear-light colours). Edit here to change the look. */
export const ENV_TUNING = {
  /** Tone-mapping exposure: day, golden hour, night. */
  exposureDay: 0.58,
  exposureGold: 0.55,
  exposureNight: 2.7,
  /** Sun / moon light intensity (three physical units). */
  sunIntensity: 5.4,
  moonIntensity: 0.68,
  /** FogExp2 density: clear day, golden hour, night. */
  fogDay: 0.0027,
  fogGold: 0.0036,
  fogNight: 0.0075,
  /** ... and at the worst of the night, with a knee-high mist over the ground. */
  fogHorror: 0.0135,
  /** ... and while a bank of thick fog lies over the fields (fogBank.ts). */
  fogThick: 0.031,
  mistHorror: 1,
  /** Bloom strength / threshold (threshold is pre-exposure HDR). */
  bloomStrengthDay: 0.05,
  bloomStrengthNight: 0.4,
  bloomThresholdDay: 3.0,
  bloomThresholdNight: 1.0,
  bloomRadius: 0.6,
  /** Image-based light and hemisphere ambient. */
  envIntensityDay: 0.45, // matches the visible sky gain (uSkyGain) so reflections are not brighter than the sky
  envIntensityNight: 0.12,
  hemiDay: 0.75,
  hemiNight: 2.9,
  hemiTwilight: 5.2,
  /** Film grain and vignette. */
  grainNight: 0.1,
  grainDay: 0.02,
  vignetteDay: 0.14,
  vignetteNight: 0.38,
  /** The worst of the night: more of both, and darker all round (a share of the exposure). */
  grainHorror: 0.17,
  vignetteHorror: 0.55,
  exposureHorror: 0.62,
  /** Shadow frustum half-size in metres (covers 2*size). */
  shadowHalfExtent: 72,
  /** How far ahead of the camera the frustum is centred, as a fraction of its half-size. */
  shadowLookAhead: 0.55,
  /** Aerial perspective starts this many metres from the camera. */
  fogStart: 28,
  fogStartThick: 11,
  /** Ambient occlusion opacity, day and night. */
  aoDay: 1.0,
  aoNight: 0.55,
};

const T = ENV_TUNING;

// colour keyframes, linear
const C = (r: number, g: number, b: number) =>
  new THREE.Color().setRGB(r, g, b);
const FOG_DAY = C(0.55, 0.62, 0.76);
const FOG_GOLD = C(0.78, 0.5, 0.32);
const FOG_TWI = C(0.12, 0.1, 0.17);
const FOG_NIGHT = C(0.018, 0.028, 0.055);
const SUN_DAY = C(1.0, 0.91, 0.76);
const SUN_GOLD = C(1.0, 0.58, 0.3);
// pale gold key against the blue sky fill; amber while the moon is low
const MOON_COL = C(1.0, 0.81, 0.53);
const MOON_COL_LOW = C(1.0, 0.7, 0.4);
const MOON_AURA = C(0.46, 0.3, 0.13);
// the end of a bad night: as bright as before, but the blue has gone out of it
const MOON_COL_BLOOD = C(1.35, 0.78, 0.55);
const MOON_AURA_BLOOD = C(0.5, 0.13, 0.06);
const FOG_BLOOD = C(0.05, 0.026, 0.026);
const HEMI_SKY_BLOOD = C(0.2, 0.135, 0.17);
const HEMI_GND_BLOOD = C(0.065, 0.032, 0.028);
const CLOUD_MOON_BLOOD = C(0.125, 0.052, 0.044);
const CLOUD_SHADE_BLOOD = C(0.028, 0.015, 0.02);
// far lightning, cold against all that red
const FLASH_FOG = C(0.11, 0.125, 0.17);
const FLASH_CLOUD = C(0.24, 0.27, 0.38);
const FLASH_HEMI = C(0.5, 0.6, 0.85);
const HEMI_SKY_DAY = C(0.6, 0.68, 0.86);
const HEMI_SKY_GOLD = C(0.6, 0.45, 0.55);
const HEMI_SKY_NIGHT = C(0.1, 0.15, 0.33);
const HEMI_GND_DAY = C(0.32, 0.25, 0.15);
// clouds: sunlit side and shaded base (linear HDR)
const CLOUD_LIT_DAY = C(1.55, 1.48, 1.38);
const CLOUD_LIT_GOLD = C(1.5, 0.82, 0.46);
const CLOUD_SHADE_DAY = C(0.48, 0.55, 0.7);
const CLOUD_SHADE_GOLD = C(0.3, 0.22, 0.32);
const ZENITH_DAY = C(0.68, 0.8, 0.97);
const ZENITH_GOLD = C(0.92, 0.94, 1.0);
const CLOUD_LIT_GLOW = C(0.62, 0.24, 0.17);
const CLOUD_LIT_NIGHT = C(0.02, 0.022, 0.04);
const CLOUD_LIT_MOON = C(0.074, 0.07, 0.068);
const CLOUD_SHADE_NIGHT = C(0.014, 0.02, 0.04);
const SHAFT_DAY = C(0.09, 0.075, 0.05);
const SHAFT_GOLD = C(0.3, 0.14, 0.05);
const HEMI_GND_GOLD = C(0.22, 0.12, 0.07);
const HEMI_GND_NIGHT = C(0.03, 0.04, 0.07);

const UP = new THREE.Vector3(0, 1, 0);
const SHADOW_DIST = 160;

export async function createEnvironment(
  ctx: GameContext,
): Promise<EnvironmentSystem> {
  const { scene, camera, renderer } = ctx;

  const clock = new TimeSystem(ctx.events);
  ctx.time = clock.state; // set synchronously, before anything else can read it
  const t = clock.state;

  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = T.exposureDay;

  // ---- fog / background ---------------------------------------------------------------
  // clear air nearby: the exponential fog only starts some way out (all materials)
  THREE.ShaderChunk.fog_fragment = THREE.ShaderChunk.fog_fragment.replace(
    "float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );",
    `float fogNear = mix( ${T.fogStart.toFixed(1)}, ${T.fogStartThick.toFixed(1)}, smoothstep( ${T.fogHorror}, ${T.fogThick}, fogDensity ) );
		float fogD = max( vFogDepth - fogNear, 0.0 );
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * fogD * fogD );`,
  );
  const fogColor = FOG_DAY.clone();
  const fog = new THREE.FogExp2(fogColor, T.fogDay);
  fog.color = fogColor; // FogExp2 copies its colour argument; share the live one instead
  scene.fog = fog;
  scene.background = fogColor; // never visible through the sky box, but avoids black flashes

  // ---- sky ----------------------------------------------------------------------------
  const sky = new Sky();
  sky.scale.setScalar(1000);
  sky.frustumCulled = false;
  sky.renderOrder = 1000; // draw after opaque geometry so early-z skips covered pixels
  patchSkyForFog(sky, fogColor);
  const su = sky.material.uniforms;
  su.rayleigh.value = 1.3;
  su.mieCoefficient.value = 0.0035;
  su.mieDirectionalG.value = 0.85;
  su.cloudCoverage.value = 0; // the clouds are drawn by clouds.ts
  scene.add(sky);

  const dome = createNightDome(fogColor);
  const du = (dome.material as THREE.ShaderMaterial).uniforms;
  scene.add(dome);

  let clouds: ReturnType<typeof createClouds> | null = null;
  try {
    clouds = createClouds(renderer, ctx.quality.shadowMapSize <= 1024);
    scene.add(clouds.mesh);
  } catch (err) {
    console.warn("[env] clouds disabled", err);
  }

  // ---- lights -------------------------------------------------------------------------
  const light = new THREE.DirectionalLight(0xffffff, T.sunIntensity);
  light.castShadow = true;
  const sh = light.shadow;
  sh.mapSize.set(ctx.quality.shadowMapSize, ctx.quality.shadowMapSize);
  const half = T.shadowHalfExtent;
  sh.camera.left = -half;
  sh.camera.right = half;
  sh.camera.top = half;
  sh.camera.bottom = -half;
  sh.camera.near = 20;
  sh.camera.far = SHADOW_DIST + 150;
  sh.camera.updateProjectionMatrix();
  sh.bias = -0.00012;
  sh.normalBias = 0.05;
  sh.radius = 1.6;
  scene.add(light, light.target);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, T.hemiDay);
  scene.add(hemi);

  // ---- image based lighting from a cloudless copy of the sky ---------------------------
  const envScene = new THREE.Scene();
  const envSky = new Sky();
  envSky.scale.setScalar(50);
  const eu = envSky.material.uniforms;
  eu.rayleigh.value = su.rayleigh.value;
  eu.mieCoefficient.value = su.mieCoefficient.value;
  eu.mieDirectionalG.value = su.mieDirectionalG.value;
  eu.cloudCoverage.value = 0;
  eu.showSunDisc.value = 0;
  envScene.add(envSky);
  let pmrem: THREE.PMREMGenerator | null = null;
  let envRT: THREE.WebGLRenderTarget | null = null;
  const lastEnvSun = new THREE.Vector3(0, -1, 0);
  let lastEnvAt = -99;
  let envFailed = false;

  function refreshEnvironment(now: number, force: boolean): void {
    if (envFailed) return;
    const sunY = t.sunDir.y;
    if (!force) {
      if (now - lastEnvAt < 1.5) return;
      // deep night: the dark sky no longer changes
      if (sunY < -0.15 && lastEnvSun.y < -0.15) return;
      if (t.sunDir.dot(lastEnvSun) > 0.9975) return; // ~4 degrees
    }
    try {
      pmrem ??= new THREE.PMREMGenerator(renderer);
      eu.sunPosition.value.copy(t.sunDir);
      const rt = pmrem.fromScene(envScene, 0, 0.1, 100, { size: 64 });
      scene.environment = rt.texture;
      envRT?.dispose();
      envRT = rt;
      lastEnvSun.copy(t.sunDir);
      lastEnvAt = now;
    } catch (err) {
      envFailed = true;
      console.warn("[env] PMREM environment disabled", err);
    }
  }

  // ---- post-processing ----------------------------------------------------------------
  let post: PostChain | null = null;
  let postErrors = 0;
  try {
    post = createPost(renderer, scene, camera, ctx.quality);
    post.bloom.radius = T.bloomRadius;
  } catch (err) {
    console.error("[env] post-processing unavailable, rendering directly", err);
    post = null;
  }

  // ---- audio --------------------------------------------------------------------------
  let ambience: Ambience | null = null;
  try {
    ambience = new Ambience(() => ctx.time);
  } catch (err) {
    console.warn("[env] ambience disabled", err);
  }

  // ---- per-frame state ----------------------------------------------------------------
  const camPos = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const center = new THREE.Vector3();
  const lightDir = new THREE.Vector3(0, 1, 0);
  const sf = new THREE.Vector3();
  const sr = new THREE.Vector3();
  const su3 = new THREE.Vector3();
  const cloudLight = new THREE.Vector3(0, 1, 0);
  const moonAura = new THREE.Color();
  const moonBehind = new THREE.Color();
  let elapsed = 0;
  let gold = 0;
  let nightSky = 0;
  let twilight = 0;
  let envForced = true;

  function updateLighting(): void {
    const sunY = t.sunDir.y;
    gold = 1 - smoothstep(0.05, 0.4, sunY); // low sun
    nightSky = smoothstep(0.02, -0.18, sunY); // sky is dark
    const tw = smoothstep(0.05, -0.04, sunY); // twilight
    twilight =
      smoothstep(-0.22, -0.02, sunY) * (1 - smoothstep(-0.02, 0.1, sunY));

    // how bad the night is; the red comes later than the rest
    const bad = t.horror;
    const blood = smoothstep(0.3, 0.95, bad);
    const { flash } = storm;
    const thick = fogBank.thick * nightSky;
    // past 1 only the air itself gets denser; the sky and the moon are as veiled as they get
    const veil = Math.min(1, thick);

    // fog colour + density
    fogColor.copy(FOG_DAY).lerp(FOG_GOLD, gold);
    fogColor.lerp(FOG_TWI, tw);
    fogColor.lerp(FOG_NIGHT, smoothstep(-0.04, -0.2, sunY));
    fogColor.lerp(FOG_BLOOD, blood * nightSky);
    fogColor.multiplyScalar(1 - 0.25 * veil);
    fogColor.lerp(FLASH_FOG, flash);
    fog.density = lerp(
      lerp(T.fogDay, T.fogGold, gold),
      lerp(lerp(T.fogNight, T.fogHorror, bad), T.fogThick, thick),
      nightSky,
    );

    // directional light: sun or moon, whichever is brighter (both ~0 at the hand-over)
    const sunI =
      T.sunIntensity *
      smoothstep(-0.03, 0.15, sunY) *
      (0.55 + 0.45 * (1 - gold));
    const moonY = t.moonDir.y;
    const moonI =
      T.moonIntensity *
      smoothstep(-0.02, -0.2, sunY) *
      smoothstep(0, 0.15, moonY) *
      (1 - 0.35 * veil);
    if (sunI >= moonI) {
      lightDir.copy(t.sunDir);
      light.intensity = sunI;
      light.color.copy(SUN_DAY).lerp(SUN_GOLD, Math.pow(gold, 1.3));
    } else {
      lightDir.copy(t.moonDir);
      light.intensity = moonI;
      light.color.copy(MOON_COL).lerp(MOON_COL_LOW, moonLowness(moonY));
      light.color.lerp(MOON_COL_BLOOD, blood);
    }
    if (lightDir.y < 0.1) {
      lightDir.y = 0.1;
      lightDir.normalize();
    }

    // ambient
    hemi.color
      .copy(HEMI_SKY_DAY)
      .lerp(HEMI_SKY_GOLD, gold)
      .lerp(HEMI_SKY_NIGHT, nightSky)
      .lerp(HEMI_SKY_BLOOD, blood * nightSky)
      .lerp(FLASH_HEMI, flash * 0.5);
    hemi.groundColor
      .copy(HEMI_GND_DAY)
      .lerp(HEMI_GND_GOLD, gold)
      .lerp(HEMI_GND_NIGHT, nightSky)
      .lerp(HEMI_GND_BLOOD, blood * nightSky);
    // the low sun barely reaches the ground: lift the sky fill through dusk and dawn
    const fill = gold * (1 - nightSky) * T.hemiTwilight;
    hemi.intensity = lerp(T.hemiDay, T.hemiNight, nightSky) + fill;
    scene.environmentIntensity = lerp(
      T.envIntensityDay,
      T.envIntensityNight,
      nightSky,
    );

    renderer.toneMappingExposure = lerp(
      lerp(T.exposureDay, T.exposureGold, gold),
      T.exposureNight * lerp(1, T.exposureHorror, smoothstep(0.3, 0.9, bad)),
      nightSky,
    );

    // sky uniforms
    su.sunPosition.value.copy(t.sunDir);
    su.time.value = elapsed;
    du.uSunDir.value.copy(t.sunDir);
    du.uNight.value = nightSky;
    du.uTwilight.value = twilight;
    const moonR = aimMoon(dome, t.moonDir, moonBehind, blood);
    du.uFlash.value.copy(FLASH_FOG).multiplyScalar(flash * 0.7);
    const moonVis =
      smoothstep(-0.02, 0.06, moonY) * nightSky * (1 - 0.6 * veil);
    du.uVeil.value = 0.9 * veil;
    du.uMoonVis.value = moonVis;
    du.uTime.value = elapsed;

    // clouds and sky
    if (su.uZenith) {
      (su.uZenith.value as THREE.Color)
        .copy(ZENITH_DAY)
        .lerp(ZENITH_GOLD, gold);
    }
    if (clouds) {
      // last glow: the clouds stay lit for a while after the sun has left the ground
      const glow = smoothstep(0.12, -0.02, sunY);
      const dark = smoothstep(-0.01, -0.13, sunY);
      const moon = smoothstep(-0.11, -0.2, sunY);
      clouds.lit
        .copy(CLOUD_LIT_DAY)
        .lerp(CLOUD_LIT_GOLD, gold)
        .lerp(CLOUD_LIT_GLOW, glow)
        .lerp(CLOUD_LIT_NIGHT, dark)
        .lerp(CLOUD_LIT_MOON, moon)
        .lerp(CLOUD_MOON_BLOOD, moon * blood)
        .lerp(FLASH_CLOUD, flash);
      clouds.shade
        .copy(CLOUD_SHADE_DAY)
        .lerp(CLOUD_SHADE_GOLD, gold)
        .lerp(CLOUD_SHADE_NIGHT, nightSky)
        .lerp(CLOUD_SHADE_BLOOD, nightSky * blood);
      clouds.setOpacity(lerp(1, 0.86, nightSky) * (1 - 0.88 * veil));
      moonAura
        .copy(MOON_AURA)
        .lerp(MOON_AURA_BLOOD, blood)
        .multiplyScalar(moonVis);
      const moonLit = moonVis > 0 && sunY <= -0.115;
      clouds.setMoon(moonLit ? moonR : 0, moonAura, moonBehind);
      cloudLight.copy(sunY > -0.115 ? t.sunDir : t.moonDir);
      cloudLight.y = Math.max(cloudLight.y, 0.02);
      cloudLight.normalize();
    }

    if (post) {
      post.ao.strength = lerp(T.aoDay, T.aoNight, nightSky);
      post.ao.sunDir.copy(t.sunDir);
      post.ao.shaftColor
        .copy(SHAFT_DAY)
        .lerp(SHAFT_GOLD, gold)
        .multiplyScalar(smoothstep(-0.02, 0.08, sunY));
      post.ao.mist =
        nightSky * Math.max(smoothstep(0.12, 0.9, bad), veil) * T.mistHorror;
      post.ao.mistTime = elapsed;
      // droplets are white: the mist is paler than the fog behind it
      post.ao.mistColor.copy(fogColor).lerp(light.color, 0.045 * nightSky);
      post.bloom.strength = lerp(
        T.bloomStrengthDay,
        T.bloomStrengthNight,
        nightSky,
      );
      post.bloom.threshold = lerp(
        T.bloomThresholdDay,
        T.bloomThresholdNight,
        nightSky,
      );
      const g = post.grade.uniforms;
      g.uNight.value = nightSky;
      g.uHorror.value = bad * nightSky;
      g.uGold.value = gold * (1 - nightSky);
      g.uVignette.value = lerp(
        T.vignetteDay,
        lerp(T.vignetteNight, T.vignetteHorror, bad),
        nightSky,
      );
      g.uGrain.value = lerp(
        T.grainDay,
        lerp(T.grainNight, T.grainHorror, bad),
        nightSky,
      );
      g.uTime.value = elapsed;
    }
  }

  /** Shadow frustum follows the camera, snapped to the shadow-map texel grid (no shimmer). */
  function updateShadowFrustum(): void {
    camera.getWorldDirection(fwd);
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
    else fwd.normalize();
    center
      .copy(camPos)
      .addScaledVector(fwd, T.shadowHalfExtent * T.shadowLookAhead);

    sf.copy(lightDir).negate(); // shadow camera forward
    sr.crossVectors(sf, UP).normalize(); // right
    su3.crossVectors(sr, sf); // up
    const texel = (2 * T.shadowHalfExtent) / sh.mapSize.x;
    const x = Math.round(center.dot(sr) / texel) * texel;
    const y = Math.round(center.dot(su3) / texel) * texel;
    const z = center.dot(sf);
    center
      .set(0, 0, 0)
      .addScaledVector(sr, x)
      .addScaledVector(su3, y)
      .addScaledVector(sf, z);

    light.target.position.copy(center);
    light.position.copy(center).addScaledVector(lightDir, SHADOW_DIST);
    light.target.updateMatrixWorld();
    light.updateMatrixWorld();
  }

  function followCamera(): void {
    camera.updateWorldMatrix(true, false);
    camPos.setFromMatrixPosition(camera.matrixWorld);
    sky.position.copy(camPos);
    dome.position.copy(camPos);
    clouds?.mesh.position.copy(camPos);
  }

  // initial state so the very first frame is already correct
  updateLighting();
  followCamera();

  return {
    update(dt: number) {
      elapsed += dt;
      clock.update(dt);
      updateStorm(dt);
      ambience?.update(dt);
    },

    prepare() {
      updateLighting();
      followCamera();
      updateShadowFrustum();
      clouds?.update(elapsed, cloudLight);
      refreshEnvironment(elapsed, envForced);
      envForced = false;
    },

    render(dt: number) {
      ambience?.setPaused(dt === 0); // the main loop passes 0 while paused
      try {
        updateLighting();
        followCamera();
        updateShadowFrustum();
        clouds?.update(elapsed, cloudLight);
        refreshEnvironment(elapsed, envForced);
        envForced = false;
      } catch (err) {
        console.error("[env] lighting update failed", err);
      }

      if (post) {
        try {
          post.render(dt);
          postErrors = 0;
          return;
        } catch (err) {
          renderer.setRenderTarget(null);
          if (++postErrors >= 3) {
            console.error("[env] post-processing disabled after errors", err);
            post = null;
          }
        }
      }
      renderer.render(scene, camera);
    },

    setScale(scale: number) {
      post?.setScale(scale);
    },

    resize(w: number, h: number) {
      try {
        post?.setSize(w, h);
      } catch (err) {
        console.error("[env] post resize failed", err);
      }
    },

    dispose() {
      ambience?.dispose();
      post?.dispose();
      envRT?.dispose();
      pmrem?.dispose();
      clouds?.dispose();
      try {
        sky.dispose();
        envSky.dispose();
      } catch {
        /* ignore */
      }
    },
  };
}
