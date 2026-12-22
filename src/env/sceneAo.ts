import * as THREE from "three";
import {
  FullScreenQuad,
  Pass,
} from "three/examples/jsm/postprocessing/Pass.js";

import { getGround } from "../world/ground/ground";
import { MAP_HALF } from "../world/layout";

/**
 * Renders the scene (MSAA + depth texture), then derives half-resolution ambient
 * occlusion and sun shafts from that depth alone, so custom vertex shaders (grass,
 * wind, skinning) are handled for free. The composited HDR image goes to the
 * composer's read buffer.
 */
export const AO_TUNING = {
  /** World-space occlusion radius in metres. */
  radius: 0.9,
  /** Obscurance multiplier. */
  intensity: 1.3,
  /** AO fades out between these view distances (metres). */
  fadeStart: 45,
  fadeEnd: 95,
  /** Nothing nearer than this receives or casts AO (first-person arms and bow). */
  nearCut: 1.1,
};

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}`;

const COMMON = /* glsl */ `
uniform sampler2D tDepth;
uniform vec2 uNearFar;
uniform vec4 uPart;      // share of the scene image that is in use (xy), and its last texel (zw)
varying vec2 vUv;
vec2 part( vec2 uv ) { return min( uv * uPart.xy, uPart.zw ); }
float viewZ( vec2 uv ) {
  float d = textureLod( tDepth, part( uv ), 0.0 ).x;
  return uNearFar.x * uNearFar.y / ( uNearFar.y - d * ( uNearFar.y - uNearFar.x ) );
}`;

const AO_FRAG = /* glsl */ `
${COMMON}
uniform vec2 uFull;      // full resolution in pixels
uniform vec2 uTan;       // tan of the half field of view, x and y
uniform vec4 uAo;        // radius, intensity, fade start, fade end
uniform float uNearCut;
uniform vec3 uSun;       // sun position in uv (xy) and shaft amount (z)
uniform sampler2D uHeight;
uniform sampler2D uNoise;
uniform float uWaterY;
uniform mat4 uCam;       // camera to world
uniform vec2 uMist;      // amount, seconds

vec3 viewPos( vec2 uv, float z ) {
  return vec3( ( uv * 2.0 - 1.0 ) * uTan * z, -z );
}
vec3 posAt( vec2 uv ) { return viewPos( uv, viewZ( uv ) ); }

// ground mist: how much of a knee-high layer that follows the land lies before this pixel
float mistAt( vec2 uv, float z, float ign ) {
  vec3 ray = mat3( uCam ) * viewPos( uv, 1.0 );
  vec3 eye = uCam[ 3 ].xyz;
  float far_ = min( z, 78.0 );
  float dt = max( far_ - 2.5, 0.0 ) / 8.0;
  float sum = 0.0;
  for ( int i = 0; i < 8; i ++ ) {
    float t = 2.5 + ( float( i ) + ign ) * dt;
    vec3 p = eye + ray * t;
    ivec2 g = ivec2( clamp( p.xz + ${MAP_HALF}.5, 0.0, ${2 * MAP_HALF}.0 ) );
    float h = p.y - max( texelFetch( uHeight, g, 0 ).r, uWaterY );
    if ( h > 3.5 ) continue;
    vec2 q = p.xz - vec2( 0.45, 0.2 ) * uMist.y;
    float n = texture2D( uNoise, q * 0.009 ).r * 0.6 + texture2D( uNoise, q * 0.031 + uMist.y * 0.002 ).g * 0.4;
    float top = 0.25 + 1.5 * smoothstep( 0.3, 0.75, n );
    // thin where one stands, so nobody close by is lost in it
    sum += exp( - max( h, 0.0 ) / ( 0.42 * top ) ) * ( 0.25 + n ) * smoothstep( 3.0, 24.0, t );
  }
  return ( 1.0 - exp( - sum * dt * length( ray ) * 0.2 * uMist.x ) ) * 0.8;
}

void main() {
  vec2 px = 1.0 / uFull;
  vec2 uv = ( floor( vUv * uFull ) + 0.5 ) * px;
  float z = viewZ( uv );
  float ign = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );

  float ao = 1.0;
  if ( z > uNearCut && z < uAo.w ) {
    vec3 p = viewPos( uv, z );
    // normal from depth: use the flatter neighbour on each axis to survive edges
    vec3 r = posAt( uv + vec2( px.x, 0.0 ) ) - p;
    vec3 l = p - posAt( uv - vec2( px.x, 0.0 ) );
    vec3 t = posAt( uv + vec2( 0.0, px.y ) ) - p;
    vec3 b = p - posAt( uv - vec2( 0.0, px.y ) );
    vec3 n = normalize( cross( abs( r.z ) < abs( l.z ) ? r : l, abs( t.z ) < abs( b.z ) ? t : b ) );

    float rad = uAo.x;
    // screen radius (uv units, vertical), clamped so near surfaces stay cache friendly
    float sr = clamp( rad / ( z * uTan.y * 2.0 ), 3.0 * px.y, 0.11 );
    float ang = 6.2831853 * fract( dot( mod( floor( gl_FragCoord.xy ), 4.0 ), vec2( 0.25, 0.0625 ) ) );
    float sum = 0.0;
    for ( int i = 0; i < 12; i ++ ) {
      float f = ( float( i ) + 0.5 ) / 12.0;
      float a = ang + float( i ) * 2.39996;
      vec2 o = vec2( cos( a ) * uFull.y / uFull.x, sin( a ) ) * sr * ( 0.08 + 0.92 * f * f );
      vec2 s = uv + o;
      float sz = viewZ( s );
      if ( sz < uNearCut ) continue;
      vec3 v = viewPos( s, sz ) - p;
      float d2 = dot( v, v );
      sum += max( 0.0, dot( v, n ) - 0.035 - z * 0.002 ) / ( d2 + 0.03 ) * max( 0.0, 1.0 - d2 / ( rad * rad * 2.0 ) );
    }
    ao = max( 0.0, 1.0 - uAo.y * sum / 12.0 );
    // thin geometry (grass blades, leaves) has depth jumps on both sides and no usable
    // normal: soften it there so meadows do not turn black
    float jump = min( abs( r.z ), abs( l.z ) ) + min( abs( t.z ), abs( b.z ) );
    ao = mix( ao, 1.0, 0.6 * smoothstep( 0.006 * z, 0.04 * z, jump ) );
    ao = 0.45 + 0.55 * ao;
    ao = mix( ao, 1.0, smoothstep( uAo.z, uAo.w, z ) );
  }

  // crepuscular rays: how much open sky lies between this pixel and the sun
  float shaft = 0.0;
  if ( uSun.z > 0.0 ) {
    vec2 step = ( uSun.xy - vUv ) / 14.0;
    vec2 s = vUv + step * ign;
    float w = 1.0;
    for ( int i = 0; i < 14; i ++ ) {
      if ( textureLod( tDepth, part( clamp( s, 0.0, 1.0 ) ), 0.0 ).x >= 0.999999 ) shaft += w;
      s += step;
      w *= 0.9;
    }
    vec2 d = ( vUv - uSun.xy ) * vec2( uFull.x / uFull.y, 1.0 );
    shaft *= exp( -dot( d, d ) * 4.0 ) / 7.7;
  }
  gl_FragColor = vec4( ao, z, shaft, uMist.x > 0.0 ? mistAt( uv, z, ign ) : 0.0 );
}`;

const BLUR_FRAG = /* glsl */ `
uniform sampler2D tAo;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  float z = texture2D( tAo, vUv ).g;
  vec3 sum = vec3( 0.0 );
  float wsum = 0.0;
  // 4x4 box matches the sampling rotation pattern, so the noise cancels exactly
  for ( int y = -2; y < 2; y ++ ) for ( int x = -2; x < 2; x ++ ) {
    vec4 s = texture2D( tAo, vUv + ( vec2( x, y ) + 0.5 ) * uTexel );
    float w = max( 0.02, 1.0 - abs( s.g - z ) / ( 0.08 * z + 0.05 ) );
    sum += s.rba * w;
    wsum += w;
  }
  sum /= wsum;
  gl_FragColor = vec4( sum.x, z, sum.y, sum.z );
}`;

const COMPOSITE_FRAG = /* glsl */ `
${COMMON}
uniform sampler2D tScene;
uniform sampler2D tAo;
uniform vec2 uHalf;
uniform float uStrength;
uniform vec3 uShaftColor;
uniform vec3 uMistColor;

void main() {
  vec3 c = min( texture2D( tScene, part( vUv ) ).rgb, vec3( 24.0 ) );
  #ifdef USE_AO
  float z = viewZ( vUv );
  vec2 p = vUv * uHalf - 0.5;
  vec2 i = floor( p );
  vec2 f = p - i;
  vec3 sum = vec3( 0.0 );
  float wsum = 0.0;
  for ( int k = 0; k < 4; k ++ ) {
    vec2 o = vec2( float( k & 1 ), float( k >> 1 ) );
    vec4 s = texture2D( tAo, ( i + o + 0.5 ) / uHalf );
    vec2 b = mix( 1.0 - f, f, o );
    float w = ( b.x * b.y + 0.01 ) / ( 0.001 + abs( s.g - z ) / z );
    sum += s.rba * w;
    wsum += w;
  }
  sum /= wsum;
  if ( z > 1.1 ) {
    // ambient occlusion matters less where direct light is strong
    float lum = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
    float k = uStrength * ( 1.0 - 0.4 * smoothstep( 0.15, 1.2, lum ) );
    c *= mix( 1.0, sum.x, k );
  }
  c += uShaftColor * sum.y;
  // what shines through it (lamps, fire) stays bright
  c = mix( c, max( uMistColor, c * 0.5 ), sum.z );
  #endif
  gl_FragColor = vec4( c, 1.0 );
}`;

export class SceneAoPass extends Pass {
  /** AO opacity (lowered at night so darkness never gains). */
  strength = 1;
  /** Sun direction in world space and the shaft colour (black disables). */
  readonly sunDir = new THREE.Vector3(0, 1, 0);
  readonly shaftColor = new THREE.Color(0, 0, 0);
  /** Ground mist: how much (0 costs nothing), its colour, and the clock that moves it. */
  mist = 0;
  mistTime = 0;
  readonly mistColor = new THREE.Color(0, 0, 0);

  private sceneRT: THREE.WebGLRenderTarget;
  private aoRT: THREE.WebGLRenderTarget | null = null;
  private blurRT: THREE.WebGLRenderTarget | null = null;
  private aoMat: THREE.ShaderMaterial;
  private blurMat: THREE.ShaderMaterial;
  private compMat: THREE.ShaderMaterial;
  private quad = new FullScreenQuad();
  private tmp = new THREE.Vector3();
  private part = new THREE.Vector4(1, 1, 1, 1);
  private scale = 1;
  private frame = 0;

  constructor(
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
    w: number,
    h: number,
    samples: number,
    private useAo: boolean,
  ) {
    super();
    this.needsSwap = false;
    this.sceneRT = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      samples,
      depthTexture: new THREE.DepthTexture(w, h),
    });
    if (useAo) {
      const opts = {
        type: THREE.HalfFloatType,
        depthBuffer: false,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
      };
      this.aoRT = new THREE.WebGLRenderTarget(1, 1, opts);
      this.blurRT = new THREE.WebGLRenderTarget(1, 1, opts);
    }
    const mat = (
      fragmentShader: string,
      uniforms: Record<string, THREE.IUniform>,
      defines: Record<string, string> = {},
    ) =>
      new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader,
        uniforms,
        defines,
        depthTest: false,
        depthWrite: false,
      });
    const depth = { value: this.sceneRT.depthTexture };
    const nearFar = { value: new THREE.Vector2() };
    const part = { value: this.part };
    const T = AO_TUNING;
    const ground = getGround();
    this.aoMat = mat(AO_FRAG, {
      tDepth: depth,
      uNearFar: nearFar,
      uPart: part,
      uFull: { value: new THREE.Vector2() },
      uTan: { value: new THREE.Vector2() },
      uAo: {
        value: new THREE.Vector4(T.radius, T.intensity, T.fadeStart, T.fadeEnd),
      },
      uNearCut: { value: T.nearCut },
      uSun: { value: new THREE.Vector3() },
      uHeight: { value: ground.heightTex },
      uNoise: { value: ground.noiseTex },
      uWaterY: { value: ground.waterY },
      uCam: { value: this.camera.matrixWorld },
      uMist: { value: new THREE.Vector2() },
    });
    this.blurMat = mat(BLUR_FRAG, {
      tAo: { value: this.aoRT?.texture ?? null },
      uTexel: { value: new THREE.Vector2() },
    });
    this.compMat = mat(
      COMPOSITE_FRAG,
      {
        tDepth: depth,
        uNearFar: nearFar,
        uPart: part,
        tScene: { value: this.sceneRT.texture },
        tAo: { value: this.blurRT?.texture ?? null },
        uHalf: { value: new THREE.Vector2() },
        uStrength: { value: 1 },
        uShaftColor: { value: this.shaftColor },
        uMistColor: { value: this.mistColor },
      },
      useAo ? { USE_AO: "" } : {},
    );
    this.setSize(w, h);
  }

  override setSize(w: number, h: number): void {
    this.sceneRT.setSize(w, h);
    const hw = Math.max(1, Math.ceil(w / 2));
    const hh = Math.max(1, Math.ceil(h / 2));
    this.aoRT?.setSize(hw, hh);
    this.blurRT?.setSize(hw, hh);
    // a smaller picture uses a corner of the same image: no memory is moved, so no hitch
    const vw = Math.max(1, Math.round(w * this.scale));
    const vh = Math.max(1, Math.round(h * this.scale));
    this.sceneRT.viewport.set(0, 0, vw, vh);
    this.part.set(vw / w, vh / h, (vw - 0.5) / w, (vh - 0.5) / h);
    this.aoMat.uniforms.uFull.value.set(vw, vh);
    this.blurMat.uniforms.uTexel.value.set(1 / hw, 1 / hh);
    this.compMat.uniforms.uHalf.value.set(hw, hh);
  }

  /** Resolution of the 3D scene as a share of the full one. */
  setScale(scale: number): void {
    this.scale = scale;
    this.setSize(this.sceneRT.width, this.sceneRT.height);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    deltaTime = 0,
  ): void {
    const cam = this.camera;
    renderer.setRenderTarget(this.sceneRT);
    // Shadows are redrawn every other frame: the map keeps the view it was drawn with, so what
    // stands still stays put and what moves trails by a sixtieth of a second.
    const { shadowMap } = renderer;
    shadowMap.autoUpdate = false;
    shadowMap.needsUpdate = this.frame++ % 2 === 0 || deltaTime > 0.03;
    renderer.render(this.scene, cam);
    shadowMap.autoUpdate = true;

    this.aoMat.uniforms.uNearFar.value.set(cam.near, cam.far);
    if (this.aoRT && this.blurRT) {
      const e = cam.projectionMatrix.elements;
      this.aoMat.uniforms.uTan.value.set(1 / e[0], 1 / e[5]);
      this.projectSun(this.aoMat.uniforms.uSun.value);
      this.compMat.uniforms.uStrength.value = this.strength;
      this.aoMat.uniforms.uMist.value.set(this.mist, this.mistTime);
      this.draw(renderer, this.aoMat, this.aoRT);
      this.draw(renderer, this.blurMat, this.blurRT);
    }
    this.draw(renderer, this.compMat, readBuffer);
  }

  private projectSun(out: THREE.Vector3): void {
    const v = this.tmp
      .copy(this.sunDir)
      .transformDirection(this.camera.matrixWorldInverse);
    const c = this.shaftColor;
    if (v.z > -0.2 || c.r + c.g + c.b <= 0) {
      out.z = 0;
      return;
    }
    const e = this.camera.projectionMatrix.elements;
    const x = (v.x / -v.z) * e[0] * 0.5 + 0.5;
    const y = (v.y / -v.z) * e[5] * 0.5 + 0.5;
    out.set(x, y, 1);
  }

  private draw(
    renderer: THREE.WebGLRenderer,
    material: THREE.ShaderMaterial,
    target: THREE.WebGLRenderTarget,
  ): void {
    this.quad.material = material;
    renderer.setRenderTarget(target);
    this.quad.render(renderer);
  }

  override dispose(): void {
    this.sceneRT.depthTexture?.dispose();
    this.sceneRT.dispose();
    this.aoRT?.dispose();
    this.blurRT?.dispose();
    this.aoMat.dispose();
    this.blurMat.dispose();
    this.compMat.dispose();
    this.quad.dispose();
  }
}
