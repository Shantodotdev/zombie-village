import * as THREE from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";

/**
 * Patches the Preetham Sky so that its horizon (and everything below it) fades into the
 * fog colour. That guarantees the distant fogged terrain meets the sky without a seam.
 */
export function patchSkyForFog(sky: Sky, fogColor: THREE.Color): void {
  const m = sky.material;
  let src = m.fragmentShader;
  let ok = true;
  const swap = (from: string | RegExp, to: string) => {
    const next = src.replace(from, to);
    if (next === src) ok = false;
    src = next;
  };
  swap(
    "uniform float pixelAngle;",
    "uniform float pixelAngle;\nuniform vec3 uFogColor;\nuniform float uHorizonMix;\nuniform float uSkyGain;\nuniform vec3 uZenith;",
  );
  // the sun disc is added at the end so it can be capped (it blew bloom into a white blob)
  swap(
    "vec3 texColor = skyInscatter + L0 * 0.04 + sundiscColor;",
    "vec3 texColor = skyInscatter + L0 * 0.04;",
  );
  swap(
    "gl_FragColor = vec4( texColor, 1.0 );",
    `texColor *= uSkyGain;
			// highlight shoulder for the glow around the sun
			float skyL = dot( texColor, vec3( 0.2126, 0.7152, 0.0722 ) );
			if ( skyL > 0.5 ) texColor *= ( 0.5 + ( skyL - 0.5 ) / ( 1.0 + ( skyL - 0.5 ) * 1.4 ) ) / skyL;
			// deeper, cleaner blue towards the zenith
			texColor *= mix( vec3( 1.0 ), uZenith, smoothstep( 0.02, 0.6, direction.y ) );
			texColor += min( sundiscColor * 0.6, vec3( 14.0 ) );
			float hz = 1.0 - smoothstep( 0.0, 0.16, direction.y );
			texColor = mix( texColor, uFogColor, hz * uHorizonMix );
			gl_FragColor = vec4( texColor, 1.0 );`,
  );
  if (!ok) return; // shader changed upstream: leave untouched
  m.fragmentShader = src;
  m.uniforms.uFogColor = { value: fogColor };
  m.uniforms.uHorizonMix = { value: 0.92 };
  m.uniforms.uSkyGain = { value: 0.6 };
  m.uniforms.uZenith = { value: new THREE.Color(0.68, 0.8, 0.97) };
  m.needsUpdate = true;
}

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  // from the eye, not from the centre of the box: the water's mirrored camera sees it too
  vDir = ( modelMatrix * vec4( position, 1.0 ) ).xyz - cameraPosition;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
  gl_Position.z = gl_Position.w; // always at the far plane, never clipped
}`;

const FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform vec3 uMoonRight;
uniform vec3 uMoonUp;
uniform sampler2D uMoonMap;
uniform float uMoonR;     // apparent radius, radians
uniform float uMoonLow;   // 1 at the horizon .. 0 high up
uniform vec3 uMoonCol;    // colour of the brightest ground
uniform vec3 uMoonGamma;  // the dark seas are redder than the highlands
uniform vec3 uMoonGlow;
uniform vec3 uFogColor;
uniform float uNight;     // 0 day .. 1 full night sky
uniform float uTwilight;  // 0..1 amount of afterglow
uniform float uMoonVis;
uniform float uTime;
uniform float uHorizonMix;
uniform float uVeil;      // 0 .. 1: thick fog in front of all of it
uniform float uBlood;     // 0 .. 1: the sky of a bad night
uniform vec3 uFlash;      // far lightning
varying vec3 vDir;

float hash13( vec3 p ) {
  p = fract( p * 0.1031 );
  p += dot( p, p.zyx + 31.32 );
  return fract( ( p.x + p.y ) * p.z );
}
float vnoise( vec3 x ) {
  vec3 i = floor( x ); vec3 f = fract( x );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix(
    mix( mix( hash13( i ), hash13( i + vec3( 1, 0, 0 ) ), f.x ),
         mix( hash13( i + vec3( 0, 1, 0 ) ), hash13( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
    mix( mix( hash13( i + vec3( 0, 0, 1 ) ), hash13( i + vec3( 1, 0, 1 ) ), f.x ),
         mix( hash13( i + vec3( 0, 1, 1 ) ), hash13( i + vec3( 1, 1, 1 ) ), f.x ), f.y ),
    f.z );
}
float fbm( vec3 p ) {
  float a = 0.5; float s = 0.0;
  for ( int i = 0; i < 4; i ++ ) { s += a * vnoise( p ); p = p * 2.03 + 11.7; a *= 0.5; }
  return s;
}
uvec3 pcg3( uvec3 v ) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}

// One layer of point stars, one per cell of a cube-map grid with n cells to a side. A star is
// never drawn smaller than a pixel (it gets fainter instead), so it does not flicker.
vec3 stars( vec3 d, float px, float n, float density, float gain, float seed ) {
  vec3 a = abs( d );
  int ax = a.x > a.y && a.x > a.z ? 0 : ( a.y > a.z ? 1 : 2 );
  vec3 e = ax == 0 ? d.yzx : ( ax == 1 ? d.zxy : d.xyz );
  float s = sign( e.z );
  vec2 c = floor( ( e.xy / abs( e.z ) * 0.5 + 0.5 ) * n );
  uvec3 h = pcg3( uvec3( c, float( ax ) * 2.0 + s + 2.0 + seed ) );
  vec3 r = vec3( h >> 8u ) / 16777216.0;
  vec2 p = ( c + 0.2 + 0.6 * r.xy ) / n * 2.0 - 1.0;
  // cells near the edges of the cube cover less of the sky
  if ( r.z > density * pow( 1.0 + dot( p, p ), -1.5 ) ) return vec3( 0.0 );
  vec3 m = normalize( vec3( p, s ) );
  m = ax == 0 ? m.zxy : ( ax == 1 ? m.yzx : m );
  vec3 q = vec3( pcg3( h ) >> 8u ) / 16777216.0;
  // two and a half times fainter, three times as many: a few bright ones, countless dim ones
  float mag = min( pow( q.x + 0.002, -0.83 ), 90.0 );
  float size = px * ( 0.76 + 0.07 * sqrt( mag ) );
  vec3 o = d - m;
  float light = gain * mag * exp( - dot( o, o ) / ( size * size ) );
  light *= 1.0 + 0.16 * sin( uTime * ( 1.2 + 2.6 * q.y ) + q.z * 40.0 );
  vec3 tint = q.y < 0.5 ? mix( vec3( 0.68, 0.8, 1.0 ), vec3( 0.95, 0.97, 1.0 ), q.y * 2.0 )
                        : mix( vec3( 0.95, 0.97, 1.0 ), vec3( 1.0, 0.74, 0.46 ), pow( q.y * 2.0 - 1.0, 2.0 ) );
  return tint * min( light, 5.0 );
}

void main() {
  if ( uNight + uTwilight <= 0.0 ) discard;
  vec3 d = normalize( vDir );
  float up = max( d.y, 0.0 );
  float px = length( dFdx( d ) );

  // sky gradient
  vec3 zenith = mix( vec3( 0.0035, 0.008, 0.026 ), vec3( 0.0135, 0.0056, 0.0085 ), uBlood );
  vec3 horizon = mix( vec3( 0.012, 0.022, 0.05 ), vec3( 0.042, 0.016, 0.016 ), uBlood );
  vec3 col = mix( horizon, zenith, pow( up, 0.45 ) );

  float theta = sqrt( max( 0.0, 2.0 * ( 1.0 - dot( d, uMoonDir ) ) ) );

  // stars and the milky way: drowned near the horizon, in the moon's glare and at twilight
  float starVis = smoothstep( 0.02, 0.4, d.y ) * uNight * uNight * ( 1.0 - 0.94 * uMoonVis * exp( - theta * 3.2 ) );
  if ( starVis > 0.01 ) {
    vec3 bandN = normalize( vec3( 0.35, 0.55, -0.75 ) );
    float lat = dot( d, bandN );
    float band = exp( - lat * lat / 0.05 );
    vec3 st = stars( d, px, 26.0, 0.34, 0.034, 0.0 );
    st += stars( d, px, 90.0, 0.2 + 0.7 * band, 0.009, 31.0 );
    col += st * starVis;
    if ( band > 0.02 ) {
      float cloudy = fbm( d * 5.0 );
      float dust = smoothstep( 0.34, 0.72, fbm( d * 10.0 + 3.0 ) + 0.16 * exp( - lat * lat / 0.004 ) );
      vec3 milk = mix( vec3( 0.2, 0.25, 0.4 ), vec3( 0.3, 0.26, 0.27 ), exp( - lat * lat / 0.012 ) * 0.7 );
      col += milk * band * ( 0.008 + 0.06 * cloudy ) * ( 1.0 - 0.75 * dust ) * starVis;
    }
  }

  // moon
  vec2 q = vec2( dot( d, uMoonRight ), dot( d, uMoonUp ) ) / uMoonR;
  vec2 gx = dFdx( q ), gy = dFdy( q );
  float r = theta < 0.5 ? length( q ) : 9.0;
  float open_ = 1.0; // little of the blue air in front of the disc, it would bleach the gold
  if ( uMoonVis > 0.0 && r < 1.25 ) {
    float edge = length( gx );
    float disc = 1.0 - smoothstep( 0.8 - edge - 0.05 * uMoonLow, 1.16 + 0.3 * edge, r );
    // far away behind hazy air: only the large seas show, and thin veils drift across
    float blur = 0.48 * ( 4.5 + 3.0 * uMoonLow );
    float s = textureGrad( uMoonMap, q * 0.48 + 0.5, gx * blur, gy * blur ).r;
    s = mix( 0.72, s, 0.6 );
    float haze = 0.5 + 0.5 * smoothstep( 0.25, 0.75, fbm( d * vec3( 26.0, 60.0, 26.0 ) + uTime * 0.02 ) );
    vec3 ground = uMoonCol * haze * 0.8 * pow( vec3( pow( s, 1.35 ) ), uMoonGamma );
    ground *= mix( vec3( 1.0 ), vec3( 0.95, 0.8, 0.66 ), uMoonLow * ( 0.5 - 0.5 * q.y ) );
    open_ -= 0.64 * disc * uMoonVis;
    col = col * open_ + ground * disc * uMoonVis;
  }
  float off = max( theta - uMoonR, 0.0 );
  vec3 far = mix( uMoonGlow, mix( vec3( 0.46, 0.64, 1.0 ), vec3( 0.7, 0.3, 0.26 ), uBlood ), 0.72 );
  col += ( uMoonGlow * ( 0.2 * exp( - off * 38.0 ) + 0.06 * exp( - off * 11.0 ) )
         + far * 0.026 * exp( - off * 1.9 ) ) * uMoonVis * open_;

  col += uFlash * exp( - up * 3.0 );

  // blend the horizon into fog so the sky meets the distant terrain
  float hz = 1.0 - smoothstep( 0.0, 0.2, d.y );
  col = mix( col, uFogColor, max( hz * uHorizonMix, uVeil * ( 1.0 - 0.45 * smoothstep( 0.1, 0.8, d.y ) ) ) );

  // twilight afterglow around the sunset/sunrise azimuth
  vec2 sh = normalize( uSunDir.xz + 1e-5 );
  vec2 dh = normalize( d.xz + 1e-5 );
  float side = pow( max( dot( sh, dh ), 0.0 ), 2.0 );
  float band2 = exp( -up * 4.5 );
  vec3 twi = mix( vec3( 0.045, 0.05, 0.13 ), vec3( 0.55, 0.2, 0.07 ), band2 * ( 0.35 + 0.65 * side ) );
  twi *= ( 0.25 + band2 ) * ( 0.4 + 0.6 * side ) * smoothstep( -0.02, 0.0, d.y + 0.02 );

  vec3 premult = col * uNight + twi * uTwilight;
  gl_FragColor = vec4( premult, uNight );
}`;

const rgb = (r: number, g: number, b: number) =>
  new THREE.Color().setRGB(r, g, b);
/** Apparent radius in radians: larger than life, and a little larger near the horizon. */
const MOON_R_HIGH = 0.018;
const MOON_R_LOW = 0.021;
// pale gold high up, amber through the thick air near the horizon (linear HDR; the night's
// exposure and tone curve turn these into yellow without burning out the surface)
const MOON_GROUND_HIGH = rgb(1.42, 0.74, 0.032);
const MOON_GROUND_LOW = rgb(1.25, 0.49, 0.014);
const MOON_GAMMA_HIGH = new THREE.Vector3(1.0, 1.1, 1.2);
const MOON_GAMMA_LOW = new THREE.Vector3(0.95, 1.12, 1.2);
const MOON_GLOW_HIGH = rgb(1.0, 0.66, 0.26);
const MOON_GLOW_LOW = rgb(1.0, 0.5, 0.16);
// late in a bad night: copper, then blood
const MOON_GROUND_BLOOD = rgb(0.8, 0.062, 0.012);
const MOON_GLOW_BLOOD = rgb(1.0, 0.13, 0.05);

/** The visible side with its relief already lit (tools/sky/bake_moon.py). One channel. */
function moonMap(): THREE.Texture {
  const tex = new THREE.TextureLoader().load("/assets/textures/moon/disc.webp");
  tex.format = THREE.RedFormat;
  tex.anisotropy = 4;
  return tex;
}

/** 1 when the moon stands on the horizon, 0 high in the sky. */
export function moonLowness(moonY: number): number {
  const t = THREE.MathUtils.clamp((moonY - 0.08) / 0.42, 0, 1);
  return (1 - t) * (1 - t);
}

/**
 * Places and colours the moon in the night dome; returns its apparent radius. `behind` becomes
 * the colour the sky would have in its place (see the end of FRAG), for clouds in front of it.
 */
export function aimMoon(
  dome: THREE.Mesh,
  dir: THREE.Vector3,
  behind: THREE.Color,
  blood = 0,
): number {
  const u = (dome.material as THREE.ShaderMaterial).uniforms;
  const low = moonLowness(dir.y);
  const radius = THREE.MathUtils.lerp(MOON_R_HIGH, MOON_R_LOW, low);
  const right = u.uMoonRight.value as THREE.Vector3;
  const up = u.uMoonUp.value as THREE.Vector3;
  right.set(-dir.z, 0, dir.x).normalize();
  up.crossVectors(right, dir);
  // it rolls slowly on its way from east to west
  const roll = Math.atan2(dir.x, 1.6) * 0.8;
  right.applyAxisAngle(dir, roll);
  up.applyAxisAngle(dir, roll);
  u.uMoonDir.value.copy(dir);
  u.uMoonR.value = radius;
  u.uMoonLow.value = low;
  u.uMoonCol.value.copy(MOON_GROUND_HIGH).lerp(MOON_GROUND_LOW, low);
  u.uMoonCol.value.lerp(MOON_GROUND_BLOOD, blood);
  u.uBlood.value = blood;
  u.uMoonGamma.value.lerpVectors(MOON_GAMMA_HIGH, MOON_GAMMA_LOW, low);
  const glow = u.uMoonGlow.value.copy(MOON_GLOW_HIGH) as THREE.Color;
  glow.lerp(MOON_GLOW_LOW, low).lerp(MOON_GLOW_BLOOD, blood);
  const y = Math.max(dir.y, 0);
  const hz = 1 - THREE.MathUtils.smoothstep(y, 0, 0.2);
  behind
    .setRGB(
      0.0145 + 0.022 * blood + 0.111 * glow.r,
      0.0245 - 0.007 * blood + 0.111 * glow.g,
      0.0477 - 0.03 * blood + 0.111 * glow.b,
    )
    .lerp(u.uFogColor.value, hz * u.uHorizonMix.value);
  return radius;
}

export function createNightDome(fogColor: THREE.Color): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
      uMoonRight: { value: new THREE.Vector3(1, 0, 0) },
      uMoonUp: { value: new THREE.Vector3(0, 0, 1) },
      uMoonMap: { value: moonMap() },
      uMoonR: { value: MOON_R_HIGH },
      uMoonLow: { value: 0 },
      uMoonCol: { value: new THREE.Color() },
      uMoonGamma: { value: new THREE.Vector3(1, 1, 1) },
      uMoonGlow: { value: new THREE.Color() },
      uFogColor: { value: fogColor },
      uNight: { value: 0 },
      uTwilight: { value: 0 },
      uMoonVis: { value: 0 },
      uTime: { value: 0 },
      uHorizonMix: { value: 0.92 },
      uVeil: { value: 0 },
      uBlood: { value: 0 },
      uFlash: { value: new THREE.Color(0, 0, 0) },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    fog: false,
    // premultiplied "over" blend, but kept in the opaque pass so it never sorts over particles
    transparent: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
  mesh.scale.setScalar(1000);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1001;
  mesh.name = "night-dome";
  return mesh;
}
