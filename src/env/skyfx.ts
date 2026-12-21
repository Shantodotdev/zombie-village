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
    "uniform float pixelAngle;\nuniform vec3 uFogColor;\nuniform float uHorizonMix;\nuniform float uSkyGain;\nuniform vec3 uCloudLit;\nuniform vec3 uCloudShade;\nuniform vec3 uZenith;",
  );
  // the sun disc is added at the end so it can be capped (it blew bloom into a white blob)
  swap(
    "vec3 texColor = skyInscatter + L0 * 0.04 + sundiscColor;",
    "vec3 texColor = skyInscatter + L0 * 0.04;\n\t\t\tfloat cloudA = 0.0;\n\t\t\tfloat cloudL = 0.0;",
  );
  // keep the cloud shape and self-shadowing, but colour it ourselves
  swap(
    "texColor = mix( texColor, aerialCloud, alpha );",
    `cloudA = smoothstep( 0.02, 0.9, alpha );
									cloudL = exp( -tau * 0.4 ) * mix( 1.0, 0.55, smoothstep( 0.4, 3.5, optDepth ) );
									cloudL += 0.5 * pow( max( cosTheta, 0.0 ), 8.0 ) * ( 1.0 - smoothstep( 0.2, 2.5, optDepth ) );`,
  );
  swap(
    "gl_FragColor = vec4( texColor, 1.0 );",
    `texColor *= uSkyGain;
			// highlight shoulder for the glow around the sun
			float skyL = dot( texColor, vec3( 0.2126, 0.7152, 0.0722 ) );
			if ( skyL > 0.5 ) texColor *= ( 0.5 + ( skyL - 0.5 ) / ( 1.0 + ( skyL - 0.5 ) * 1.4 ) ) / skyL;
			// deeper, cleaner blue towards the zenith
			texColor *= mix( vec3( 1.0 ), uZenith, smoothstep( 0.02, 0.6, direction.y ) );
			texColor += min( sundiscColor * 0.6, vec3( 14.0 ) ) * ( 1.0 - cloudA );
			vec3 cloudCol = mix( uCloudShade, uCloudLit, clamp( cloudL, 0.0, 1.0 ) );
			texColor = mix( texColor, cloudCol, cloudA * ( 0.55 + 0.45 * smoothstep( 0.02, 0.2, direction.y ) ) );
			float hz = 1.0 - smoothstep( 0.0, 0.16, direction.y );
			texColor = mix( texColor, uFogColor, hz * uHorizonMix );
			gl_FragColor = vec4( texColor, 1.0 );`,
  );
  if (!ok) return; // shader changed upstream: leave untouched
  m.fragmentShader = src;
  m.uniforms.uFogColor = { value: fogColor };
  m.uniforms.uHorizonMix = { value: 0.92 };
  m.uniforms.uSkyGain = { value: 0.6 };
  m.uniforms.uCloudLit = { value: new THREE.Color(1.5, 1.45, 1.35) };
  m.uniforms.uZenith = { value: new THREE.Color(0.68, 0.8, 0.97) };
  m.uniforms.uCloudShade = { value: new THREE.Color(0.42, 0.48, 0.62) };
  m.needsUpdate = true;
}

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
  gl_Position.z = gl_Position.w; // always at the far plane, never clipped
}`;

const FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform vec3 uFogColor;
uniform float uNight;     // 0 day .. 1 full night sky
uniform float uTwilight;  // 0..1 amount of afterglow
uniform float uMoonVis;
uniform float uTime;
uniform float uHorizonMix;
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

// One layer of point stars on a 3D lattice.
vec3 stars( vec3 d, float scale, float density, float size, float seed ) {
  vec3 p = d * scale;
  vec3 ip = floor( p );
  vec3 fp = fract( p );
  float h = hash13( ip + seed );
  if ( h < 1.0 - density ) return vec3( 0.0 );
  vec3 off = vec3( hash13( ip + 7.1 + seed ), hash13( ip + 13.7 + seed ), hash13( ip + 19.3 + seed ) ) * 0.6 + 0.2;
  float dist = length( fp - off );
  float core = smoothstep( size, 0.0, dist );
  float mag = hash13( ip + 3.3 + seed );
  float bright = 0.25 + 3.0 * mag * mag * mag;
  float twinkle = 0.78 + 0.22 * sin( uTime * ( 1.5 + 4.0 * mag ) + h * 40.0 );
  float tint = hash13( ip + 5.5 + seed );
  vec3 col = mix( vec3( 0.75, 0.85, 1.0 ), vec3( 1.0, 0.88, 0.7 ), smoothstep( 0.55, 1.0, tint ) );
  return col * core * bright * twinkle;
}

void main() {
  vec3 d = normalize( vDir );
  float up = max( d.y, 0.0 );

  // sky gradient
  vec3 zenith = vec3( 0.0035, 0.008, 0.026 );
  vec3 horizon = vec3( 0.012, 0.022, 0.05 );
  vec3 col = mix( horizon, zenith, pow( up, 0.45 ) );

  // faint milky-way band
  vec3 bandN = normalize( vec3( 0.35, 0.55, -0.75 ) );
  float band = exp( -pow( dot( d, bandN ) / 0.2, 2.0 ) );
  float cloudy = fbm( d * 5.0 );
  float dust = smoothstep( 0.35, 0.75, fbm( d * 11.0 + 3.0 ) );
  col += vec3( 0.20, 0.25, 0.42 ) * band * ( 0.012 + 0.05 * cloudy ) * ( 1.0 - 0.6 * dust );

  // stars (fade near the horizon and while the sky is still lit)
  float starVis = smoothstep( 0.0, 0.25, d.y ) * uNight * uNight;
  vec3 st = stars( d, 120.0, 0.16, 0.10, 0.0 ) + stars( d, 55.0, 0.10, 0.12, 31.0 ) * 1.3
          + stars( d, 220.0, 0.30, 0.09, 77.0 ) * 0.5;
  col += st * starVis * ( 0.8 + 1.6 * band );

  // moon
  float md = dot( d, uMoonDir );
  float theta = sqrt( max( 0.0, 2.0 * ( 1.0 - md ) ) );
  const float MR = 0.027;
  float glow = exp( -theta * 16.0 ) * 0.5 + exp( -theta * 4.0 ) * 0.07 + exp( -theta * 1.2 ) * 0.008;
  vec3 moonCol = vec3( 0.0 );
  if ( theta < MR * 1.05 ) {
    vec3 t = normalize( cross( uMoonDir, vec3( 0.0, 1.0, 0.0 ) ) );
    vec3 b = cross( t, uMoonDir );
    vec2 uv = vec2( dot( d, t ), dot( d, b ) ) / MR;
    float r2 = dot( uv, uv );
    float disc = 1.0 - smoothstep( 0.93, 1.0, sqrt( r2 ) );
    vec3 n = vec3( uv, sqrt( max( 0.0, 1.0 - r2 ) ) );
    float lit = smoothstep( -0.25, 0.4, dot( n, normalize( vec3( 0.55, 0.25, 0.8 ) ) ) );
    float maria = fbm( vec3( uv * 2.2, 1.7 ) );
    float craters = vnoise( vec3( uv * 9.0, 4.0 ) );
    float shade = ( 0.62 + 0.55 * smoothstep( 0.3, 0.7, maria ) ) * ( 0.9 + 0.2 * craters );
    shade *= 1.0 - 0.35 * pow( r2, 3.0 );
    moonCol = vec3( 1.0, 0.95, 0.82 ) * 6.0 * shade * ( 0.05 + 0.95 * lit ) * disc;
  }
  col += ( moonCol + vec3( 0.55, 0.68, 1.0 ) * glow * 2.0 ) * uMoonVis;

  // blend the horizon into fog so the sky meets the distant terrain
  float hz = 1.0 - smoothstep( 0.0, 0.2, d.y );
  col = mix( col, uFogColor, hz * uHorizonMix );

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

export function createNightDome(fogColor: THREE.Color): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
      uFogColor: { value: fogColor },
      uNight: { value: 0 },
      uTwilight: { value: 0 },
      uMoonVis: { value: 0 },
      uTime: { value: 0 },
      uHorizonMix: { value: 0.92 },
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
