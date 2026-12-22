import * as THREE from "three";

/**
 * Volumetric cumulus and high cirrus.
 *
 * The clouds are ray marched into a dome texture (stereographic projection: conformal, and
 * densest at the horizon), a few small tiles per frame. Two finished domes are cross-faded
 * while a third one is being drawn; both are moved along with the wind when they are read, so
 * the drift is smooth and the fade only has to hide the slow change of shape. The dome stores
 * light energies, not colours: the colours follow the sun and the moon every frame.
 *
 * Distances are in kilometres.
 */
const DOME_LIB = /* glsl */ `
  const float PLANET = 6371.0;
  const float BASE = 1.05;    // cloud base above the ground
  const float DEPTH = 1.15;   // tallest cloud
  float shellDist( float y, float h ) {
    float k = h * ( 2.0 * PLANET + h );
    return k / ( PLANET * y + sqrt( PLANET * PLANET * y * y + k ) );
  }`;

const QUAD_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`;

const HASH_LIB = /* glsl */ `
  uvec3 pcg3( uvec3 v ) {
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    return v;
  }
  vec3 rand3( ivec3 c, int wrap, int seed ) {
    c = ( c + wrap * 4 ) % wrap; // never negative: % is undefined there
    return vec3( pcg3( uvec3( c + seed ) ) >> 8u ) / 16777216.0;
  }
  float perlin( vec3 p, int wrap, int seed ) {
    ivec3 i = ivec3( floor( p ) ); vec3 f = fract( p );
    vec3 u = f * f * f * ( f * ( f * 6.0 - 15.0 ) + 10.0 );
    float r[8];
    for ( int k = 0; k < 8; k ++ ) {
      ivec3 o = ivec3( k & 1, ( k >> 1 ) & 1, ( k >> 2 ) & 1 );
      r[ k ] = dot( rand3( i + o, wrap, seed ) * 2.0 - 1.0, f - vec3( o ) );
    }
    return mix( mix( mix( r[0], r[1], u.x ), mix( r[2], r[3], u.x ), u.y ),
                mix( mix( r[4], r[5], u.x ), mix( r[6], r[7], u.x ), u.y ), u.z );
  }`;

/** Tiling 3D noise. R: billows (inverted Worley), G: soft gradient noise. */
const NOISE_FRAG = /* glsl */ `
  uniform float uSlice;
  varying vec2 vUv;
  ${HASH_LIB}
  float billow( vec3 p, int cells, int seed ) {
    p *= float( cells );
    ivec3 i = ivec3( floor( p ) ); vec3 f = fract( p );
    float d = 1.0;
    for ( int z = -1; z <= 1; z ++ ) for ( int y = -1; y <= 1; y ++ ) for ( int x = -1; x <= 1; x ++ ) {
      ivec3 o = ivec3( x, y, z );
      vec3 q = vec3( o ) + rand3( i + o, cells, seed ) - f;
      d = min( d, dot( q, q ) );
    }
    return 1.0 - sqrt( d );
  }
  void main() {
    vec3 p = vec3( vUv, uSlice );
    float b = billow( p, 4, 1 ) * 0.58 + billow( p, 9, 2 ) * 0.28 + billow( p, 19, 3 ) * 0.14;
    float g = perlin( p * 4.0, 4, 11 ) + 0.5 * perlin( p * 8.0, 8, 12 )
            + 0.25 * perlin( p * 16.0, 16, 13 ) + 0.12 * perlin( p * 32.0, 32, 14 );
    gl_FragColor = vec4( clamp( ( b - 0.1 ) * 1.25, 0.0, 1.0 ), clamp( g * 0.75 + 0.5, 0.0, 1.0 ), 0.0, 1.0 );
  }`;

/** Tiling map of where clouds stand. R: height of the heap (0 none .. 1 tall), G: slow phase. */
const WEATHER_FRAG = /* glsl */ `
  varying vec2 vUv;
  ${HASH_LIB}
  void main() {
    const int N = 25;
    vec2 warp = vec2( perlin( vec3( vUv * 50.0, 0.5 ), 50, 21 ), perlin( vec3( vUv * 50.0, 0.5 ), 50, 22 ) );
    vec2 p = vUv * float( N ) + warp * 0.55;
    ivec2 i = ivec2( floor( p ) ); vec2 f = fract( p );
    float clear = 1.0;
    for ( int y = -2; y <= 2; y ++ ) for ( int x = -2; x <= 2; x ++ ) {
      ivec3 c = ivec3( i + ivec2( x, y ), 0 );
      vec3 r = rand3( c, N, 5 );
      vec3 s = rand3( c, N, 6 );
      // clouds gather in loose groups with open sky between them
      vec2 cell = ( vec2( c.xy ) + 0.5 ) / float( N );
      float group = perlin( vec3( cell * 6.0, 0.5 ), 6, 31 ) * 1.5 + 0.5;
      float size = smoothstep( 0.76, 1.34, group * 0.9 + s.x * 0.62 );
      if ( size <= 0.0 ) continue;
      vec2 q = vec2( x, y ) + r.xy - f;
      float a = s.y * 3.14159;
      q = mat2( cos( a ), sin( a ), - sin( a ), cos( a ) ) * q;
      q.x *= 0.75;
      float rad = 0.45 + 0.65 * size;
      float h = max( 1.0 - dot( q, q ) / ( rad * rad ), 0.0 );
      clear *= 1.0 - h * ( 0.35 + 0.6 * size );
    }
    gl_FragColor = vec4( 1.0 - clear, perlin( vec3( vUv * 12.0, 0.5 ), 12, 41 ) + 0.5, 0.0, 1.0 );
  }`;

/** One tile of the dome. R: direct light, G: scattered light, B: sky light, A: opacity. */
const MARCH_FRAG = /* glsl */ `
  precision highp sampler3D;
  uniform sampler3D uNoise;
  uniform sampler2D uWeather;
  uniform vec3 uLight;
  uniform vec2 uOffset;  // how far the wind has carried the clouds
  uniform float uTime;
  varying vec2 vUv;
  ${DOME_LIB}
  const float SIGMA = 42.0;
  const mat3 ROT = mat3( 0.36, 0.48, -0.8, -0.8, 0.6, 0.0, 0.48, 0.64, 0.6 );

  // > 0 inside a cloud; falls off roughly linearly outside. lod 0 full detail .. 2 coarse
  float field( vec3 p, float z, int lod, float dist ) {
    vec2 w = texture( uWeather, p.xz / 40.0 ).rg;
    float heap = w.r * ( 0.9 + 0.16 * sin( uTime * 0.03 + w.g * 14.0 ) );
    float zn = z / DEPTH;
    float v = heap - 0.3 - zn * 0.92;
    if ( v < -0.6 ) return v + 0.28;
    vec3 q = p + vec3( 0.0, - uTime * 0.0016, 0.0 );
    float n = texture( uNoise, q / 2.9 ).r;
    v += ( n - 0.5 ) * 0.78;
    // flat base, slightly uneven
    v = min( v, ( z - 0.05 * n ) * 5.0 );
    if ( lod < 2 && v > -0.12 ) {
      vec3 q2 = ROT * q;
      vec2 d = texture( uNoise, q2 / 0.83 + vec3( 0.0, uTime * 0.002, 0.0 ) ).rg;
      // torn below, cauliflower above
      float low = 1.0 - smoothstep( 0.02, 0.3, zn );
      v -= mix( 1.0 - d.r, d.g, low * 0.6 ) * mix( 0.46, 0.3, smoothstep( 0.35, 0.7, w.r ) ) - 0.1;
      if ( lod < 1 ) {
        float fine = 1.0 - smoothstep( 5.0, 12.0, dist );
        vec2 e = texture( uNoise, ( ROT * q2 ) / 0.237 ).rg;
        v -= ( mix( 1.0 - e.r, e.g, 0.4 + 0.4 * low ) - 0.45 ) * 0.13 * fine;
      }
    }
    return v;
  }

  float height( vec3 p ) {
    // above the base, with the curve of the planet
    return p.y + dot( p.xz, p.xz ) / ( 2.0 * PLANET ) - BASE;
  }

  float density( float v ) { return smoothstep( 0.0, 0.14, v ); }

  void main() {
    vec2 s = vUv * 2.0 - 1.0;
    float r2 = dot( s, s );
    if ( r2 > 1.03 ) { gl_FragColor = vec4( 0.0 ); return; }
    vec3 d = vec3( 2.0 * s.x, 1.0 - r2, 2.0 * s.y ) / ( 1.0 + r2 );
    d.y = max( d.y, 0.004 );
    d = normalize( d );
    vec3 wind = vec3( uOffset.x, 0.0, uOffset.y );

    float t = shellDist( d.y, BASE );
    float tEnd = min( shellDist( d.y, BASE + DEPTH ), t + 14.0 );
    float direct = 0.0, scattered = 0.0, sky = 0.0, trans = 1.0;
    float px = 0.0014; // size of a texel at 1 km
    float last = t;
    bool outside = true;

    if ( t < 60.0 )
    for ( int i = 0; i < STEPS; i ++ ) {
      if ( t > tEnd || trans < 0.015 ) break;
      vec3 p = d * t;
      float z = height( p );
      float v = field( p - wind, z, 0, t );
      float minStep = 0.014 + t * px * 2.0;
      if ( v <= 0.0 ) { last = t; outside = true; t += max( minStep, - v * 0.42 ); continue; }
      if ( outside ) {
        // stepped into a cloud: walk back to its surface, or the steps would show as grain
        outside = false;
        float lo = last, hi = t;
        for ( int k = 0; k < 4; k ++ ) {
          float m = 0.5 * ( lo + hi );
          vec3 mp = d * m;
          if ( field( mp - wind, height( mp ), 0, m ) > 0.0 ) hi = m; else lo = m;
        }
        t = hi + minStep * 0.5;
        p = d * t;
        z = height( p );
        v = max( field( p - wind, z, 0, t ), 0.0 );
      }
      float den = density( v );
      float dt = mix( minStep, minStep * 2.2, 1.0 - trans );

      // light reaching this point
      float tau = 0.0;
      float len = 0.028;
      float l = len * 0.5;
      for ( int k = 0; k < 6; k ++ ) {
        vec3 lp = p + uLight * l;
        float lz = height( lp );
        if ( lz > DEPTH || lz < 0.0 ) break;
        tau += density( field( lp - wind, lz, k < 2 ? 1 : 2, t ) ) * len;
        l += len * 1.4;
        len *= 1.85;
      }
      tau *= SIGMA;
      float a = 1.0 - exp( - den * SIGMA * dt );
      float w = trans * a;
      float zn = clamp( z / DEPTH, 0.0, 1.0 );
      direct += w * exp( - tau );
      scattered += w * ( 0.45 * exp( - tau * 0.2 ) + 0.55 * exp( - tau * 0.03 ) ) * ( 0.55 + 0.45 * smoothstep( 0.02, 0.32, zn ) );
      sky += w * ( 0.5 + 0.5 * smoothstep( 0.0, 0.55, zn ) ) * ( 1.0 - 0.35 * smoothstep( 0.0, 0.5, v ) );
      trans *= 1.0 - a;
      t += dt;
    }
    float alpha = 1.0 - trans;

    // cirrus: thin combed fibres far above, moving at the same angular speed
    vec2 c = d.xz * shellDist( d.y, 8.0 ) - uOffset * 5.0;
    c = mat2( 0.88, 0.47, -0.47, 0.88 ) * c;
    vec2 bend = texture( uNoise, vec3( c / 46.0, 0.3 ) ).gr - 0.5;
    c += bend * vec2( 6.0, 3.5 );
    float veil = texture( uNoise, vec3( c / vec2( 120.0, 74.0 ), 0.7 ) ).g;
    float fibre = texture( uNoise, vec3( c / vec2( 58.0, 9.5 ), 0.1 ) ).g * 0.6
                + texture( uNoise, vec3( c / vec2( 23.0, 3.4 ), 0.5 ) ).g * 0.4;
    float ci = smoothstep( 0.46, 0.78, veil ) * smoothstep( 0.3, 0.85, fibre + ( veil - 0.5 ) * 0.5 ) * 0.4;
    float cw = ci * trans;
    direct += cw * 0.6; scattered += cw * 1.1; sky += cw * 0.45;
    alpha += cw;

    gl_FragColor = vec4( direct, scattered, sky, alpha );
  }`;

const DOME_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = ( modelMatrix * vec4( position, 1.0 ) ).xyz - cameraPosition;
    gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    gl_Position.z = gl_Position.w;
  }`;

const DOME_FRAG = /* glsl */ `
  uniform sampler2D uDomeA;
  uniform sampler2D uDomeB;
  uniform float uBlend;
  uniform vec2 uShiftA;
  uniform vec2 uShiftB;
  uniform vec3 uLightDir;
  uniform vec3 uLit;
  uniform vec3 uShade;
  uniform float uOpacity;
  uniform float uMoonR;   // radius of the moon's disc, 0 by day
  uniform vec3 uMoonAura; // light of the moon drawn through thin cloud
  uniform vec3 uBehind;   // the sky behind the clouds
  varying vec3 vDir;
  ${DOME_LIB}
  vec4 dome( sampler2D map, vec3 p, vec2 shift ) {
    p.xz += shift;
    vec3 q = normalize( p );
    return texture2D( map, q.xz / ( 1.0 + q.y ) * 0.5 + 0.5 );
  }
  void main() {
    vec3 d = normalize( vDir );
    if ( d.y < 0.012 ) discard;
    vec3 p = d * shellDist( d.y, BASE + 0.35 );
    vec4 c = mix( dome( uDomeA, p, uShiftA ), dome( uDomeB, p, uShiftB ), uBlend );
    if ( c.a < 0.002 ) discard;
    float mu = dot( d, uLightDir );
    // forward peak: bright thin edges around the sun
    float g = 0.78;
    float peak = ( 1.0 - g * g ) / pow( 1.0 + g * g - 2.0 * g * mu, 1.5 );
    float phase = 0.3 + min( peak, 9.0 ) * 0.2;
    vec3 col = uLit * ( c.r * phase + c.g * 0.78 ) + uShade * c.b;
    // distance haze: far clouds sink into the sky behind them
    float haze = exp( - length( p ) / 26.0 ) * smoothstep( 0.012, 0.11, d.y ) * uOpacity;
    vec4 outc = vec4( col, c.a ) * haze;
    if ( uMoonR > 0.0 && mu > 0.8 ) {
      float x = sqrt( max( 0.0, 2.0 - 2.0 * mu ) ) / uMoonR;
      // corona: a pale disc of light with a rust-brown rim and a faint second ring
      vec3 ring = exp( - x * x / vec3( 13.0, 10.0, 7.5 ) );
      vec3 k = ( x - vec3( 5.9, 5.5, 5.1 ) ) / 0.75;
      ring += 0.1 * exp( - k * k );
      outc.rgb += uMoonAura * ring * c.a * ( 1.0 - 0.85 * c.a ) * uOpacity;
      // haze lets the sky through, but never the moon itself: it is behind the cloud
      float inside = 1.0 - smoothstep( 1.0, 1.12, x );
      outc += vec4( uBehind, 1.0 ) * ( c.a * ( 1.0 - haze ) * inside );
    }
    gl_FragColor = outc;
  }`;

const PERIOD = 4; // seconds between two domes
const GRID = 16; // tiles per side
const WIND = new THREE.Vector2(0.0085, 0.0042); // km/s
const ORIGIN = new THREE.Vector2(0, 0); // which part of the cloud map starts overhead

interface Slot {
  rt: THREE.WebGLRenderTarget;
  time: number;
}

export interface Clouds {
  mesh: THREE.Mesh;
  /** Colour of the light on the clouds, of their shaded side, and overall opacity. */
  lit: THREE.Color;
  shade: THREE.Color;
  setOpacity(v: number): void;
  /** The moon's apparent radius (0 hides it), its glow in thin cloud and the sky behind. */
  setMoon(radius: number, aura: THREE.Color, behind: THREE.Color): void;
  /** Draws the tiles that are due. Call before the scene is rendered. */
  update(time: number, lightDir: THREE.Vector3): void;
  dispose(): void;
}

export function createClouds(
  renderer: THREE.WebGLRenderer,
  low: boolean,
): Clouds {
  const size = low ? 1024 : 1600;
  const quadGeo = new THREE.BufferGeometry();
  quadGeo.setAttribute(
    "position",
    new THREE.Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3),
  );
  quadGeo.setAttribute(
    "uv",
    new THREE.Float32BufferAttribute([0, 2, 0, 0, 2, 0], 2),
  );
  const quad = new THREE.Mesh(quadGeo);
  quad.frustumCulled = false;
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const pass = (
    fragmentShader: string,
    uniforms: Record<string, THREE.IUniform>,
    defines: Record<string, number> = {},
  ) =>
    new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader,
      uniforms,
      defines,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });

  /** Runs draw calls into other targets and puts the renderer back as it was. */
  function offscreen(draw: () => void): void {
    const target = renderer.getRenderTarget();
    const { autoClear } = renderer;
    const shadows = renderer.shadowMap.autoUpdate;
    renderer.autoClear = false;
    renderer.shadowMap.autoUpdate = false;
    try {
      draw();
    } finally {
      renderer.autoClear = autoClear;
      renderer.shadowMap.autoUpdate = shadows;
      renderer.setRenderTarget(target);
    }
  }

  // ---- noise, drawn once ----------------------------------------------------------------
  const N = low ? 96 : 128;
  const noise = new THREE.WebGL3DRenderTarget(N, N, N, { depthBuffer: false });
  noise.texture.format = THREE.RGBAFormat;
  noise.texture.minFilter = noise.texture.magFilter = THREE.LinearFilter;
  noise.texture.wrapS = noise.texture.wrapT = THREE.RepeatWrapping;
  noise.texture.wrapR = THREE.RepeatWrapping;
  const weather = new THREE.WebGLRenderTarget(768, 768, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
  });
  offscreen(() => {
    const noiseMat = pass(NOISE_FRAG, { uSlice: { value: 0 } });
    quad.material = noiseMat;
    for (let i = 0; i < N; i++) {
      noiseMat.uniforms.uSlice.value = (i + 0.5) / N;
      renderer.setRenderTarget(noise, i);
      renderer.render(quad, quadCam);
    }
    const weatherMat = pass(WEATHER_FRAG, {});
    quad.material = weatherMat;
    renderer.setRenderTarget(weather);
    renderer.render(quad, quadCam);
    noiseMat.dispose();
    weatherMat.dispose();
  });

  // ---- domes ----------------------------------------------------------------------------
  const slots: Slot[] = [0, 1, 2].map(() => ({
    rt: new THREE.WebGLRenderTarget(size, size, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
    }),
    time: 0,
  }));
  const march = pass(
    MARCH_FRAG,
    {
      uNoise: { value: noise.texture },
      uWeather: { value: weather.texture },
      uLight: { value: new THREE.Vector3(0, 1, 0) },
      uOffset: { value: new THREE.Vector2() },
      uTime: { value: 0 },
    },
    { STEPS: low ? 72 : 110 },
  );

  let a = 0;
  let b = 0;
  let next = 1;
  let start = 0; // when the current fade began
  let tiles = 0; // tiles of the next dome already drawn
  let ready = false;
  const lastLight = new THREE.Vector3();
  const bakeLight = new THREE.Vector3();
  const TILES = GRID * GRID;
  const cell = size / GRID;

  function drawTiles(slot: Slot, from: number, to: number): void {
    const u = march.uniforms;
    u.uLight.value.copy(bakeLight);
    u.uTime.value = slot.time;
    u.uOffset.value.copy(WIND).multiplyScalar(slot.time).add(ORIGIN);
    quad.material = march;
    offscreen(() => {
      const { rt } = slot;
      rt.scissorTest = true;
      for (let i = from; i < to; i++) {
        const row = Math.floor(i / GRID);
        rt.scissor.set((i % GRID) * cell, row * cell, cell, cell);
        renderer.setRenderTarget(rt);
        renderer.render(quad, quadCam);
      }
    });
  }

  const uniforms = {
    uDomeA: { value: slots[0].rt.texture },
    uDomeB: { value: slots[0].rt.texture },
    uBlend: { value: 0 },
    uShiftA: { value: new THREE.Vector2() },
    uShiftB: { value: new THREE.Vector2() },
    uLightDir: { value: new THREE.Vector3(0, 1, 0) },
    uLit: { value: new THREE.Color(1, 1, 1) },
    uShade: { value: new THREE.Color(0.5, 0.5, 0.5) },
    uOpacity: { value: 1 },
    uMoonR: { value: 0 },
    uMoonAura: { value: new THREE.Color(0, 0, 0) },
    uBehind: { value: new THREE.Color(0, 0, 0) },
  };
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: DOME_VERT,
      fragmentShader: DOME_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      // premultiplied "over", kept in the opaque pass like the night dome
      transparent: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    }),
  );
  mesh.scale.setScalar(1000);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1002; // over the sky and the night dome
  mesh.name = "clouds";

  return {
    mesh,
    lit: uniforms.uLit.value,
    shade: uniforms.uShade.value,
    setOpacity: (v) => {
      uniforms.uOpacity.value = v;
    },
    setMoon: (radius, aura, behind) => {
      uniforms.uMoonR.value = radius;
      uniforms.uMoonAura.value.copy(aura);
      uniforms.uBehind.value.copy(behind);
    },

    update(time, lightDir) {
      const jumped = lightDir.dot(lastLight) < 0.99 && lightDir.y > 0.2;
      lastLight.copy(lightDir);
      uniforms.uLightDir.value.copy(lightDir);

      if (!ready || jumped || time - start > PERIOD * 3) {
        // first frame, or the clock was moved: draw a whole dome now
        ready = true;
        a = b = 0;
        next = 1;
        start = time;
        tiles = 0;
        slots[0].time = time;
        bakeLight.copy(lightDir);
        drawTiles(slots[0], 0, TILES);
      }
      if (time - start >= PERIOD) {
        if (tiles < TILES) drawTiles(slots[next], tiles, TILES);
        a = b;
        b = next;
        next = [0, 1, 2].find((i) => i !== a && i !== b) ?? 0;
        start += PERIOD;
        tiles = 0;
      }
      if (tiles === 0) {
        slots[next].time = start + PERIOD * 2;
        bakeLight.copy(lightDir);
      }
      const phase = Math.min(1, Math.max(0, (time - start) / PERIOD));
      const due = Math.min(TILES, Math.ceil(phase * 1.05 * TILES));
      if (due > tiles) {
        drawTiles(slots[next], tiles, due);
        tiles = due;
      }

      uniforms.uDomeA.value = slots[a].rt.texture;
      uniforms.uDomeB.value = slots[b].rt.texture;
      uniforms.uBlend.value = phase;
      uniforms.uShiftA.value.copy(WIND).multiplyScalar(slots[a].time - time);
      uniforms.uShiftB.value.copy(WIND).multiplyScalar(slots[b].time - time);
    },

    dispose() {
      noise.dispose();
      weather.dispose();
      for (const s of slots) s.rt.dispose();
      march.dispose();
      quadGeo.dispose();
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    },
  };
}
