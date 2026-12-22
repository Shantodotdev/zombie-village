import * as THREE from "three";
import { fetchFile } from "./fetch-file";

/**
 * Compresses finished textures to BC7 on the graphics card itself, while the loading screen is up.
 *
 * The picture is decoded off the main thread and uploaded the way three would do it, mip maps
 * included; every level is then encoded by a fragment shader and copied into a compressed texture
 * of the same size, which three uses from then on. That is a quarter of the memory, and less memory
 * traffic whenever it is read. Per 4x4 block the best of four encodings is kept: one 16-step ramp
 * through all channels (mode 6), or a ramp for two channels plus one of its own for the third
 * (mode 5), which suits normal maps.
 */
export interface TexturePress {
  /** Whether this texture can and should be compressed. */
  wants(tex: THREE.Texture): boolean;
  /** Compresses a texture that has just been loaded, while the rest of the game is being built. */
  ahead(tex: THREE.Texture): void;
  /** Resolves once nothing asked for ahead of time is under way. */
  settled(): Promise<void>;
  /** Starts decoding; hand the result to press(). */
  decode(tex: THREE.Texture): Promise<ImageBitmap | null>;
  /** Swaps in a compressed copy. False: nothing changed, three uploads it itself. */
  press(tex: THREE.Texture, picture: ImageBitmap | null): boolean;
  /** Same-sized pictures as the layers of one compressed array texture, repeating. */
  pressLayers(
    pictures: ImageBitmap[],
    srgb: boolean,
    anisotropy: number,
    /** Fetches one of them once more, should it have gone wrong. */
    file: (layer: number) => Promise<ImageBitmap>,
  ): THREE.Texture | null;
  /**
   * Looks at every pressed texture once more: a few of its pixels must be those of its picture.
   * What is wrong is pressed again. Returns how many had to be, and how many stayed wrong.
   */
  check(): Promise<{ again: number; wrong: number }>;
  /** Bytes the pressed textures would have taken, and what they take now. */
  readonly before: number;
  readonly after: number;
  dispose(): void;
}

/** Smaller ones are not worth it. */
const MIN_SIZE = 512;

const VERT = /* glsl */ `#version 300 es
void main() {
  gl_Position = vec4( vec2( gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0 ), 0.0, 1.0 );
}`;

const FRAG = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uTex;
uniform int uLevel;
uniform bool uSrgb;
out uvec4 outBlock;

vec4 px[16];

// ---- least-squares line through the 16 pixels, kept to the channels in "mask" -------------------
void axis( vec4 mask, out vec4 e0, out vec4 e1 ) {
  vec4 mean = vec4( 0.0 ), lo = vec4( 1e9 ), hi = vec4( -1e9 );
  for ( int i = 0; i < 16; i ++ ) {
    vec4 p = px[ i ] * mask;
    mean += p; lo = min( lo, p ); hi = max( hi, p );
  }
  mean /= 16.0;
  mat4 cov = mat4( 0.0 );
  for ( int i = 0; i < 16; i ++ ) {
    vec4 d = px[ i ] * mask - mean;
    cov += outerProduct( d, d );
  }
  // start from the row of the busiest channel, so that opposite channels keep their sign
  vec4 r = hi - lo;
  vec4 v = r.x >= max( r.y, max( r.z, r.w ) ) ? cov[ 0 ] : r.y >= max( r.z, r.w ) ? cov[ 1 ] : r.z >= r.w ? cov[ 2 ] : cov[ 3 ];
  for ( int k = 0; k < 6; k ++ ) {
    float m = max( max( abs( v.x ), abs( v.y ) ), max( abs( v.z ), abs( v.w ) ) );
    if ( m < 1e-6 ) break;
    v = cov * ( v / m );
  }
  float l = length( v );
  v = l > 1e-6 ? v / l : vec4( 0.0 );
  float a = 1e9, b = -1e9;
  for ( int i = 0; i < 16; i ++ ) {
    float t = dot( px[ i ] * mask - mean, v );
    a = min( a, t ); b = max( b, t );
  }
  e0 = mean + v * a;
  e1 = mean + v * b;
}

const float W4[ 16 ] = float[]( 0.0, 4.0, 9.0, 13.0, 17.0, 21.0, 26.0, 30.0, 34.0, 38.0, 43.0, 47.0, 51.0, 55.0, 60.0, 64.0 );
const float W2[ 4 ] = float[]( 0.0, 21.0, 43.0, 64.0 );

vec4 blend( vec4 a, vec4 b, float w ) { return floor( ( a * ( 64.0 - w ) + b * w + 32.0 ) / 64.0 ); }

/** Nearest step for every pixel (the ramp is a straight line, so the projection gives it). */
float pick( vec4 a, vec4 b, vec4 mask, int steps, out int idx[ 16 ] ) {
  vec4 d = b - a;
  float dd = max( dot( d, d ), 1e-6 ), err = 0.0;
  for ( int i = 0; i < 16; i ++ ) {
    vec4 p = px[ i ] * mask;
    float t = clamp( dot( p - a, d ) / dd, 0.0, 1.0 );
    int g = int( t * float( steps - 1 ) + 0.5 );
    float best = 1e9; int at = 0;
    for ( int k = max( g - 1, 0 ); k <= min( g + 1, steps - 1 ); k ++ ) {
      vec4 q = blend( a, b, steps == 16 ? W4[ k ] : W2[ k ] ) * mask - p;
      float e = dot( q, q );
      if ( e < best ) { best = e; at = k; }
    }
    idx[ i ] = at;
    err += best;
  }
  return err;
}

/** Best ends for the steps chosen. */
void refit( vec4 mask, int steps, int idx[ 16 ], inout vec4 e0, inout vec4 e1 ) {
  float aa = 0.0, bb = 0.0, ab = 0.0;
  vec4 ax = vec4( 0.0 ), bx = vec4( 0.0 );
  for ( int i = 0; i < 16; i ++ ) {
    float a = ( steps == 16 ? W4[ idx[ i ] ] : W2[ idx[ i ] ] ) / 64.0, b = 1.0 - a;
    aa += a * a; bb += b * b; ab += a * b;
    ax += a * px[ i ] * mask; bx += b * px[ i ] * mask;
  }
  float det = aa * bb - ab * ab;
  if ( abs( det ) < 1e-4 ) return;
  e0 = ( bx * aa - ax * ab ) / det;
  e1 = ( ax * bb - bx * ab ) / det;
}

// ---- mode 6: 7 bits and a shared low bit per end, 16 steps -------------------------------------
vec4 ends6( vec4 e, out uvec4 q, out uint p ) {
  e = clamp( e, 0.0, 255.0 );
  vec4 q0 = clamp( floor( e / 2.0 + 0.5 ), 0.0, 127.0 ), q1 = clamp( floor( ( e - 1.0 ) / 2.0 + 0.5 ), 0.0, 127.0 );
  vec4 d0 = q0 * 2.0 - e, d1 = q1 * 2.0 + 1.0 - e;
  bool odd = e.a > 254.5 || dot( d1, d1 ) < dot( d0, d0 ); // solid stays exactly solid
  q = uvec4( odd ? q1 : q0 );
  p = odd ? 1u : 0u;
  return odd ? q1 * 2.0 + 1.0 : q0 * 2.0;
}

uvec4 bits;
int at;
void put( uint v, int n ) {
  int w = at >> 5, s = at & 31;
  bits[ w ] |= v << s;
  if ( s + n > 32 ) bits[ w + 1 ] |= v >> ( 32 - s );
  at += n;
}

float mode6( float best, inout uvec4 block ) {
  vec4 e0, e1, all = vec4( 1.0 );
  axis( all, e0, e1 );
  uvec4 q0, q1; uint p0, p1; int idx[ 16 ];
  for ( int k = 0; k < 3; k ++ ) {
    vec4 a = ends6( e0, q0, p0 ), b = ends6( e1, q1, p1 );
    float err = pick( a, b, all, 16, idx );
    if ( err < best ) {
      best = err;
      bool flip = idx[ 0 ] > 7; // the first index has one bit less
      uvec4 u = flip ? q1 : q0, v = flip ? q0 : q1;
      bits = uvec4( 0u ); at = 0;
      put( 64u, 7 );
      for ( int c = 0; c < 4; c ++ ) { put( u[ c ], 7 ); put( v[ c ], 7 ); }
      put( flip ? p1 : p0, 1 ); put( flip ? p0 : p1, 1 );
      for ( int i = 0; i < 16; i ++ ) put( uint( flip ? 15 - idx[ i ] : idx[ i ] ), i == 0 ? 3 : 4 );
      block = bits;
    }
    refit( all, 16, idx, e0, e1 );
  }
  return best;
}

// ---- mode 5: one channel on its own (8 bits), the rest together (7 bits), 4 steps each ----------
vec4 ends5( vec4 e, vec4 own, out uvec4 q ) {
  e = clamp( e, 0.0, 255.0 );
  vec4 s = clamp( floor( e * 127.0 / 255.0 + 0.5 ), 0.0, 127.0 ), f = floor( e + 0.5 );
  q = uvec4( mix( s, f, own ) );
  return mix( s * 2.0 + floor( s / 64.0 ), f, own );
}

/** rot 0: alpha has its own ramp; 1, 2, 3: red, green, blue has it and alpha takes its place. */
float mode5( int rot, float best, inout uvec4 block ) {
  int c = rot == 0 ? 3 : rot - 1;
  vec4 own = vec4( 0.0 );
  own[ c ] = 1.0;
  vec4 rest = 1.0 - own, a0, a1, b0, b1;
  axis( own, a0, a1 );
  axis( rest, b0, b1 );
  uvec4 qa0, qa1, qb0, qb1; int ia[ 16 ], ib[ 16 ];
  for ( int k = 0; k < 3; k ++ ) {
    vec4 A0 = ends5( a0, own, qa0 ), A1 = ends5( a1, own, qa1 ), B0 = ends5( b0, own, qb0 ), B1 = ends5( b1, own, qb1 );
    float err = pick( A0 * own, A1 * own, own, 4, ia ) + pick( B0 * rest, B1 * rest, rest, 4, ib );
    if ( err < best ) {
      best = err;
      bool fa = ia[ 0 ] > 1, fb = ib[ 0 ] > 1;
      uvec4 u = fb ? qb1 : qb0, v = fb ? qb0 : qb1;
      if ( rot > 0 ) { u[ c ] = u.a; v[ c ] = v.a; }
      bits = uvec4( 0u ); at = 0;
      put( 32u, 6 ); put( uint( rot ), 2 );
      for ( int i = 0; i < 3; i ++ ) { put( u[ i ], 7 ); put( v[ i ], 7 ); }
      put( fa ? qa1[ c ] : qa0[ c ], 8 ); put( fa ? qa0[ c ] : qa1[ c ], 8 );
      for ( int i = 0; i < 16; i ++ ) put( uint( fb ? 3 - ib[ i ] : ib[ i ] ), i == 0 ? 1 : 2 );
      for ( int i = 0; i < 16; i ++ ) put( uint( fa ? 3 - ia[ i ] : ia[ i ] ), i == 0 ? 1 : 2 );
      block = bits;
    }
    refit( own, 4, ia, a0, a1 );
    refit( rest, 4, ib, b0, b1 );
  }
  return best;
}

void main() {
  ivec2 size = textureSize( uTex, uLevel ), o = ivec2( gl_FragCoord.xy ) * 4;
  bool solid = true;
  for ( int i = 0; i < 16; i ++ ) {
    vec4 t = texelFetch( uTex, min( o + ivec2( i & 3, i >> 2 ), size - 1 ), uLevel );
    if ( uSrgb ) t.rgb = mix( t.rgb * 12.92, 1.055 * pow( max( t.rgb, 1e-6 ), vec3( 1.0 / 2.4 ) ) - 0.055, step( 0.0031308, t.rgb ) );
    px[ i ] = floor( t * 255.0 + 0.5 );
    if ( px[ i ].a < 255.0 ) solid = false;
  }
  uvec4 block = uvec4( 0u );
  float err = mode6( 1e12, block );
  if ( err > 8.0 ) {
    for ( int r = solid ? 1 : 0; r < 4; r ++ ) err = mode5( r, err, block );
  }
  outBlock = block;
}`;

/** One pixel of a finished texture, as the numbers that are in its file. */
const PEEK = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp sampler2DArray;
uniform sampler2D uTex;
uniform sampler2DArray uLayers;
uniform ivec3 uAt; // z < 0: not a layer
uniform bool uSrgb;
uniform int uTail; // > 0: how far its smallest copy (this level) is from the mean of the picture
out vec4 outColor;
void main() {
  if ( uTail > 0 ) {
    vec4 mean = vec4( 0.0 );
    ivec2 size = uAt.z < 0 ? textureSize( uTex, 0 ) : textureSize( uLayers, 0 ).xy;
    for ( int i = 0; i < 256; i ++ ) {
      ivec2 p = ivec2( ( vec2( i & 15, i >> 4 ) + fract( float( i ) * vec2( 0.7549, 0.5698 ) ) ) / 16.0 * vec2( size ) );
      mean += uAt.z < 0 ? texelFetch( uTex, p, 0 ) : texelFetch( uLayers, ivec3( p, uAt.z ), 0 );
    }
    outColor = abs( mean / 256.0 - ( uAt.z < 0 ? texelFetch( uTex, ivec2( 0 ), uTail ) : texelFetch( uLayers, ivec3( 0, 0, uAt.z ), uTail ) ) );
    return;
  }
  vec4 t = uAt.z < 0 ? texelFetch( uTex, uAt.xy, 0 ) : texelFetch( uLayers, uAt, 0 );
  if ( uSrgb ) t.rgb = mix( t.rgb * 12.92, 1.055 * pow( max( t.rgb, 1e-6 ), vec3( 1.0 / 2.4 ) ) - 0.055, step( 0.0031308, t.rgb ) );
  outColor = t;
}`;

/** Pixels looked at in each picture. */
const PEEKS = 24;

/** One press per renderer: it is wanted early, for the ground, and again by the warm-up. */
const presses = new WeakMap<
  THREE.WebGLRenderer,
  Promise<TexturePress | null>
>();
export function texturePress(
  renderer: THREE.WebGLRenderer,
): Promise<TexturePress | null> {
  let p = presses.get(renderer);
  if (!p) presses.set(renderer, (p = createTexturePress(renderer)));
  return p;
}

async function createTexturePress(
  renderer: THREE.WebGLRenderer,
): Promise<TexturePress | null> {
  if (new URLSearchParams(location.search).has("nopress")) return null;
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const bptc = gl.getExtension("EXT_texture_compression_bptc");
  if (!bptc) return null;

  const program = gl.createProgram();
  for (const [type, src] of [
    [gl.VERTEX_SHADER, VERT],
    [gl.FRAGMENT_SHADER, FRAG],
  ] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    gl.attachShader(program, s);
    gl.deleteShader(s);
  }
  gl.linkProgram(program);
  // a long shader: let the driver work on it while the files arrive
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  while (
    parallel &&
    !gl.isContextLost() &&
    !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)
  )
    await new Promise((r) => setTimeout(r, 15));
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn("[textures] no compression", gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  const uLevel = gl.getUniformLocation(program, "uLevel");
  const uSrgb = gl.getUniformLocation(program, "uSrgb");
  const vao = gl.createVertexArray();
  const fbo = gl.createFramebuffer();
  const buffer = gl.createBuffer();
  const plain = new Map<string, WebGLTexture>();
  let target: WebGLTexture | null = null;
  let targetW = 0;
  let targetH = 0;
  const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
  const GL_OF: Record<number, number> = {
    [THREE.RepeatWrapping]: gl.REPEAT,
    [THREE.ClampToEdgeWrapping]: gl.CLAMP_TO_EDGE,
    [THREE.MirroredRepeatWrapping]: gl.MIRRORED_REPEAT,
    [THREE.NearestFilter]: gl.NEAREST,
    [THREE.LinearFilter]: gl.LINEAR,
    [THREE.NearestMipmapNearestFilter]: gl.NEAREST_MIPMAP_NEAREST,
    [THREE.NearestMipmapLinearFilter]: gl.NEAREST_MIPMAP_LINEAR,
    [THREE.LinearMipmapNearestFilter]: gl.LINEAR_MIPMAP_NEAREST,
    [THREE.LinearMipmapLinearFilter]: gl.LINEAR_MIPMAP_LINEAR,
  };
  /** Several three textures may share one picture and all its settings. */
  const done = new Map<string, WebGLTexture>();
  /** What was pressed, with a few pixels of its picture to compare with. */
  interface Pressed {
    to: WebGLTexture;
    layer: number;
    w: number;
    h: number;
    srgb: boolean;
    levels: number;
    want: Uint8ClampedArray;
    file: () => Promise<ImageBitmap | null>;
    encode: (picture: ImageBitmap) => void;
  }
  const pressed: Pressed[] = [];
  const peekAt = (i: number, w: number, h: number): [number, number] => [
    Math.floor((((i + 1) * 0.7549) % 1) * w),
    Math.floor((((i + 1) * 0.5698) % 1) * h),
  ];
  const peekCanvas = new OffscreenCanvas(PEEKS, 1).getContext("2d", {
    willReadFrequently: true,
  })!;
  peekCanvas.imageSmoothingEnabled = false;
  function pixels(picture: ImageBitmap): Uint8ClampedArray {
    peekCanvas.clearRect(0, 0, PEEKS, 1);
    for (let i = 0; i < PEEKS; i++) {
      const [x, y] = peekAt(i, picture.width, picture.height);
      peekCanvas.drawImage(picture, x, y, 1, 1, i, 0, 1, 1);
    }
    return peekCanvas.getImageData(0, 0, PEEKS, 1).data;
  }
  let before = 0;
  let after = 0;
  let proven = false;
  let broken = false;

  const adopt = (tex: THREE.Texture, to: WebGLTexture) => {
    tex.dispose(); // frees a plain copy, if three has made one already
    Object.assign(tex, { isExternalTexture: true, sourceTexture: to });
  };
  const keyOf = (tex: THREE.Texture) =>
    [
      tex.source.uuid,
      ...[tex.colorSpace, tex.flipY, tex.wrapS, tex.wrapT, tex.minFilter],
      ...[tex.magFilter, tex.anisotropy, tex.generateMipmaps],
    ].join();

  function wants(tex: THREE.Texture): boolean {
    const img = tex.image as { width?: number; height?: number } | null;
    const w = img?.width ?? 0;
    const h = img?.height ?? 0;
    return (
      !broken &&
      tex.constructor === THREE.Texture &&
      tex.format === THREE.RGBAFormat &&
      tex.type === THREE.UnsignedByteType &&
      !tex.internalFormat &&
      !tex.premultiplyAlpha &&
      !(tex as { isExternalTexture?: boolean }).isExternalTexture &&
      !tex.userData.noPress &&
      (img instanceof HTMLImageElement ||
        (img instanceof ImageBitmap && !tex.flipY)) &&
      w * h >= MIN_SIZE * MIN_SIZE &&
      w % 4 === 0 &&
      h % 4 === 0
    );
  }

  async function decode(tex: THREE.Texture): Promise<ImageBitmap | null> {
    if (done.has(keyOf(tex)) || early.has(pixelsOf(tex))) return null;
    return load(tex);
  }

  async function load(tex: THREE.Texture): Promise<ImageBitmap> {
    const img = tex.image as HTMLImageElement | ImageBitmap;
    if (img instanceof ImageBitmap) return img;
    // from the file, not the element: only then is it decoded on another thread
    const file = await (await fetchFile(img.src)).blob();
    // sheen and shading of people and the dead: half the size cannot be told apart
    const k = /_(skin|cloth)_arm\./.test(img.src) && img.width >= 2048 ? 2 : 1;
    return createImageBitmap(file, {
      ...(k > 1 && {
        resizeWidth: img.width / k,
        resizeHeight: img.height / k,
        resizeQuality: "high",
      }),
      imageOrientation: tex.flipY ? "flipY" : "none",
      premultiplyAlpha: "none",
      colorSpaceConversion: "none",
    });
  }

  const bytesOf = (w: number, h: number, l: number) =>
    Math.ceil(Math.max(1, w >> l) / 4) *
    Math.ceil(Math.max(1, h >> l) / 4) *
    16;

  /** Runs every mip level of a plain texture through the encoder; `store` takes the blocks from
   *  the bound buffer. */
  function encode(
    from: WebGLTexture,
    w: number,
    h: number,
    levels: number,
    srgb: boolean,
    store: (
      level: number,
      w: number,
      h: number,
      bytes: number,
      at: number,
    ) => void,
  ): void {
    if (w / 4 > targetW || h / 4 > targetH) {
      gl.deleteTexture(target);
      targetW = Math.max(targetW, w / 4);
      targetH = Math.max(targetH, h / 4);
      target = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, target);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32UI, targetW, targetH);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(
        ...([gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0] as const),
        ...([gl.TEXTURE_2D, target, 0] as const),
      );
    }
    // a place of its own for every level: written again while the card was still reading it, one
    // buffer for all gave pictures the blocks of the next one when the card was very busy
    let room = 0;
    for (let l = 0; l < levels; l++) room += bytesOf(w, h, l);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, room, gl.STREAM_COPY);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    let at = 0;
    gl.useProgram(program);
    gl.uniform1i(uSrgb, srgb ? 1 : 0);
    gl.bindVertexArray(vao);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.colorMask(true, true, true, true);
    for (let l = 0; l < levels; l++) {
      const lw = Math.max(1, w >> l);
      const lh = Math.max(1, h >> l);
      const bw = Math.ceil(lw / 4);
      const bh = Math.ceil(lh / 4);
      const size = bw * bh * 16;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.viewport(0, 0, bw, bh);
      gl.bindTexture(gl.TEXTURE_2D, from);
      gl.uniform1i(uLevel, l);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
      gl.readPixels(0, 0, bw, bh, gl.RGBA_INTEGER, gl.UNSIGNED_INT, at);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, buffer);
      store(l, lw, lh, size, at);
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
      at += size;
      before += size * 4;
      after += size;
    }
  }

  /** The plain picture with its mip maps, in a texture that serves all of the same kind in turn. */
  function unpack(
    picture: ImageBitmap,
    levels: number,
    srgb: boolean,
  ): WebGLTexture {
    const { width: w, height: h } = picture;
    const kind = `${w}x${h}x${levels}${srgb}`;
    let from = plain.get(kind);
    if (!from) {
      from = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, from);
      gl.texStorage2D(
        ...([gl.TEXTURE_2D, levels] as const),
        ...([srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, w, h] as const),
      );
      plain.set(kind, from);
    } else gl.bindTexture(gl.TEXTURE_2D, from);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texSubImage2D(
      ...([gl.TEXTURE_2D, 0, 0, 0] as const),
      ...([gl.RGBA, gl.UNSIGNED_BYTE, picture] as const),
    );
    if (levels > 1) gl.generateMipmap(gl.TEXTURE_2D);
    return from;
  }

  function finish(to: WebGLTexture): boolean {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);
    renderer.resetState();
    if (proven) return true;
    // asking waits for the card, so only the first one is checked
    proven = true;
    broken = gl.getError() !== gl.NO_ERROR;
    if (broken) gl.deleteTexture(to);
    return !broken;
  }

  /** Same-sized pictures as the layers of one compressed array texture, repeating. */
  function pressLayers(
    pictures: ImageBitmap[],
    srgb: boolean,
    anisotropy: number,
    file: (layer: number) => Promise<ImageBitmap>,
  ): THREE.Texture | null {
    const { width: w, height: h } = pictures[0];
    if (broken || w % 4 || h % 4) return null;
    if (!proven) while (gl.getError() !== gl.NO_ERROR);
    const levels = Math.floor(Math.log2(Math.max(w, h))) + 1;
    const format = srgb
      ? bptc!.COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT
      : bptc!.COMPRESSED_RGBA_BPTC_UNORM_EXT;
    const A = gl.TEXTURE_2D_ARRAY;
    gl.activeTexture(gl.TEXTURE0);
    const to = gl.createTexture();
    gl.bindTexture(A, to);
    gl.texStorage3D(A, levels, format, w, h, pictures.length);
    gl.texParameteri(A, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(A, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(A, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(A, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (aniso)
      gl.texParameterf(A, aniso.TEXTURE_MAX_ANISOTROPY_EXT, anisotropy);
    const fill = (picture: ImageBitmap, layer: number) =>
      encode(
        unpack(picture, levels, srgb),
        ...([w, h, levels, srgb] as const),
        (l, lw, lh, size, at) => {
          gl.bindTexture(A, to);
          gl.compressedTexSubImage3D(
            ...([A, l, 0, 0, layer, lw, lh, 1, format, size, at] as const),
          );
        },
      );
    pictures.forEach(fill);
    if (!finish(to)) return null;
    pictures.forEach((picture, layer) =>
      pressed.push({
        ...{ to, layer, w, h, srgb, levels, want: pixels(picture) },
        file: () => file(layer),
        encode: (again) => fill(again, layer),
      }),
    );
    const tex = new THREE.DataArrayTexture(null, w, h, pictures.length);
    Object.assign(tex, { isExternalTexture: true, sourceTexture: to });
    return tex;
  }

  /** What has to be settled before the pixels are encoded. The rest can be set afterwards. */
  const pixelsOf = (tex: THREE.Texture) =>
    [tex.source.uuid, tex.colorSpace, tex.flipY, tex.generateMipmaps].join();

  /** A compressed copy of the picture, without its wrapping and filtering. */
  function make(tex: THREE.Texture, picture: ImageBitmap): WebGLTexture | null {
    const w = picture.width;
    const h = picture.height;
    const srgb = tex.colorSpace === THREE.SRGBColorSpace;
    const levels = tex.generateMipmaps
      ? Math.floor(Math.log2(Math.max(w, h))) + 1
      : 1;
    const format = srgb
      ? bptc!.COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT
      : bptc!.COMPRESSED_RGBA_BPTC_UNORM_EXT;
    if (!proven) while (gl.getError() !== gl.NO_ERROR);
    gl.activeTexture(gl.TEXTURE0);
    const to = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, to);
    gl.texStorage2D(gl.TEXTURE_2D, levels, format, w, h);
    const fill = (picture: ImageBitmap) =>
      encode(
        unpack(picture, levels, srgb),
        ...([w, h, levels, srgb] as const),
        (l, lw, lh, size, at) => {
          gl.bindTexture(gl.TEXTURE_2D, to);
          gl.compressedTexSubImage2D(
            ...([gl.TEXTURE_2D, l, 0, 0, lw, lh, format, size, at] as const),
          );
        },
      );
    fill(picture);
    if (!finish(to)) return null;
    pressed.push({
      ...{ to, layer: -1, w, h, srgb, levels, want: pixels(picture) },
      file: () => load(tex),
      encode: fill,
    });
    return to;
  }

  /** Those of the pressed textures that do not show their picture. */
  function wrongOnes(list: Pressed[]): Pressed[] {
    const peek = gl.createProgram();
    for (const [type, src] of [
      [gl.VERTEX_SHADER, VERT],
      [gl.FRAGMENT_SHADER, PEEK],
    ] as const) {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      gl.attachShader(peek, sh);
      gl.deleteShader(sh);
    }
    gl.linkProgram(peek);
    const W = PEEKS + 1;
    const sheet = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sheet);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, W, list.length);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(
      ...([gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0] as const),
      ...([gl.TEXTURE_2D, sheet, 0] as const),
    );
    for (const c of [gl.BLEND, gl.DEPTH_TEST, gl.CULL_FACE, gl.STENCIL_TEST])
      gl.disable(c);
    gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);
    gl.bindVertexArray(vao);
    gl.useProgram(peek);
    const u = (n: string) => gl.getUniformLocation(peek, n);
    const [uAt, uS, uTail] = [u("uAt"), u("uSrgb"), u("uTail")];
    gl.uniform1i(u("uTex"), 0);
    gl.uniform1i(u("uLayers"), 1);
    list.forEach((p, row) => {
      const flat = p.layer < 0;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, flat ? p.to : null);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, flat ? null : p.to);
      gl.uniform1i(uS, p.srgb ? 1 : 0);
      for (let i = 0; i < W; i++) {
        const [x, y] = peekAt(i, p.w, p.h);
        gl.uniform3i(uAt, x, y, p.layer);
        gl.uniform1i(uTail, i < PEEKS ? 0 : p.levels - 1);
        gl.viewport(i, row, 1, 1);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    });
    const got = new Uint8Array(W * list.length * 4);
    gl.readPixels(
      ...([0, 0, W, list.length] as const),
      ...([gl.RGBA, gl.UNSIGNED_BYTE, got] as const),
    );
    gl.framebufferTexture2D(
      ...([gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0] as const),
      ...([gl.TEXTURE_2D, target, 0] as const),
    );
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);
    gl.deleteTexture(sheet);
    gl.deleteProgram(peek);
    renderer.resetState();
    return list.filter((p, row) => {
      let off = 0;
      for (let i = 0; i < PEEKS; i++) {
        const g = (row * W + i) * 4;
        const a = got[g + 3];
        // the canvas gave back colours that had been multiplied by alpha: worthless where thin
        let d = Math.abs(a - p.want[i * 4 + 3]);
        if (a > 128 && p.want[i * 4 + 3] > 128)
          for (let c = 0; c < 3; c++)
            d = Math.max(d, Math.abs(got[g + c] - p.want[i * 4 + c]));
        if (d > 40) off++;
      }
      const g = (row * W + PEEKS) * 4;
      const tail = Math.max(...got.subarray(g, g + 4));
      return off > PEEKS / 6 || tail > 45;
    });
  }

  async function check() {
    if (!pressed.length || gl.isContextLost()) return { again: 0, wrong: 0 };
    let bad = wrongOnes(pressed);
    const again = bad.length;
    for (let round = 0; bad.length && round < 3; round++) {
      for (const p of bad) {
        const picture = await p.file();
        if (!picture) continue;
        gl.activeTexture(gl.TEXTURE0);
        p.encode(picture);
        gl.finish(); // slow and safe
        finish(p.to);
      }
      bad = wrongOnes(bad);
    }
    pressed.length = 0;
    return { again, wrong: bad.length };
  }

  // ---- while the game is still being built ------------------------------------------------------
  const early = new Map<string, WebGLTexture>();
  const queue: { tex: THREE.Texture; at: number }[] = [];
  /** Whoever asked for a file sets it up a little later, once all of its files are there. */
  const PATIENCE = 700;
  let hurry = false;
  let running = 0;
  let idle: (() => void)[] = [];

  async function pump(): Promise<void> {
    if (running >= 4) return;
    running++;
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { tex, at } = next;
      try {
        while (!hurry && performance.now() - at < PATIENCE)
          await new Promise((r) => setTimeout(r, 50));
        if (!wants(tex) || early.has(pixelsOf(tex))) continue;
        const key = pixelsOf(tex);
        const picture = await decode(tex);
        // set up later than expected: the warm-up does this one
        if (!picture || key !== pixelsOf(tex) || broken) continue;
        const to = make(tex, picture);
        if (to) early.set(key, to);
        if (picture !== tex.image) picture.close();
      } catch (err) {
        console.warn("[textures]", err);
      }
    }
    if (--running === 0) {
      for (const done of idle) done();
      idle = [];
    }
  }

  function ahead(tex: THREE.Texture): void {
    queue.push({ tex, at: performance.now() });
    void pump();
  }

  const settled = () =>
    new Promise<void>((done) => {
      hurry = true;
      if (running) idle.push(done);
      else done();
    });

  function press(tex: THREE.Texture, picture: ImageBitmap | null): boolean {
    const key = keyOf(tex);
    let to = done.get(key);
    if (!to) {
      const pixels = pixelsOf(tex);
      to = early.get(pixels);
      early.delete(pixels);
      to ??= (picture && make(tex, picture)) || undefined;
      if (!to) return false;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, to);
      for (const [p, v] of [
        [gl.TEXTURE_WRAP_S, tex.wrapS],
        [gl.TEXTURE_WRAP_T, tex.wrapT],
        [gl.TEXTURE_MIN_FILTER, tex.minFilter],
        [gl.TEXTURE_MAG_FILTER, tex.magFilter],
      ])
        gl.texParameteri(gl.TEXTURE_2D, p, GL_OF[v]);
      if (aniso && tex.anisotropy > 1)
        gl.texParameterf(
          gl.TEXTURE_2D,
          aniso.TEXTURE_MAX_ANISOTROPY_EXT,
          Math.min(tex.anisotropy, renderer.capabilities.getMaxAnisotropy()),
        );
      renderer.resetState();
      done.set(key, to);
    }
    adopt(tex, to);
    return true;
  }

  return {
    wants,
    ahead,
    settled,
    decode,
    press,
    pressLayers,
    check,
    get before() {
      return before;
    },
    get after() {
      return after;
    },
    dispose() {
      gl.deleteProgram(program);
      gl.deleteVertexArray(vao);
      gl.deleteFramebuffer(fbo);
      gl.deleteBuffer(buffer);
      gl.deleteTexture(target);
      for (const t of plain.values()) gl.deleteTexture(t);
      for (const t of early.values()) gl.deleteTexture(t);
      early.clear();
      plain.clear();
      target = null;
    },
  };
}
