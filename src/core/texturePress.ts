import * as THREE from "three";

/**
 * Compresses finished textures to BC7 on the graphics card itself, while the loading screen is up.
 *
 * three uploads a texture as usual (same decoding, same mip maps); every mip level is then encoded
 * by a fragment shader and copied into a compressed texture of the same size, which takes its
 * place. That is a quarter of the memory, and less memory traffic whenever it is read. Per 4x4
 * block the best of four encodings is kept: one 16-step ramp through all channels (mode 6), or a
 * ramp for two channels plus one of its own for the third (mode 5), which suits normal maps.
 */
export interface TexturePress {
  /** Uploads the texture and swaps in the compressed copy. False: left as three uploaded it. */
  press(tex: THREE.Texture): boolean;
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

export function createTexturePress(
  renderer: THREE.WebGLRenderer,
): TexturePress | null {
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
  let target: WebGLTexture | null = null;
  let targetW = 0;
  let targetH = 0;
  const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
  const copied: number[] = [
    gl.TEXTURE_WRAP_S,
    gl.TEXTURE_WRAP_T,
    gl.TEXTURE_MIN_FILTER,
    gl.TEXTURE_MAG_FILTER,
  ];
  /** Several three textures may share one picture and all its settings. */
  const done = new Map<string, WebGLTexture>();
  let before = 0;
  let after = 0;

  const adopt = (tex: THREE.Texture, to: WebGLTexture) => {
    tex.dispose(); // frees the plain copy
    Object.assign(tex, { isExternalTexture: true, sourceTexture: to });
  };

  function press(tex: THREE.Texture): boolean {
    const img = tex.image as { width?: number; height?: number } | null;
    const w = img?.width ?? 0;
    const h = img?.height ?? 0;
    const plain =
      tex.constructor === THREE.Texture &&
      tex.format === THREE.RGBAFormat &&
      tex.type === THREE.UnsignedByteType &&
      !tex.internalFormat &&
      !(tex as { isExternalTexture?: boolean }).isExternalTexture &&
      !tex.userData.noPress;
    if (!plain || w < 4 || h < 4 || w * h < MIN_SIZE * MIN_SIZE) return false;
    if (w % 4 || h % 4) return false;
    const srgb = tex.colorSpace === THREE.SRGBColorSpace;
    const key = [
      tex.source.uuid,
      ...[srgb, tex.flipY, tex.wrapS, tex.wrapT, tex.minFilter],
      ...[tex.magFilter, tex.anisotropy, tex.generateMipmaps],
    ].join();
    const known = done.get(key);
    if (known) {
      adopt(tex, known);
      return true;
    }

    renderer.initTexture(tex);
    const from = (
      renderer.properties.get(tex) as { __webglTexture?: WebGLTexture }
    ).__webglTexture;
    if (!from) return false;
    const levels = tex.generateMipmaps
      ? Math.floor(Math.log2(Math.max(w, h))) + 1
      : 1;
    const format = srgb
      ? bptc!.COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT
      : bptc!.COMPRESSED_RGBA_BPTC_UNORM_EXT;

    while (gl.getError() !== gl.NO_ERROR);
    gl.activeTexture(gl.TEXTURE0);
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
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
      gl.bufferData(
        gl.PIXEL_PACK_BUFFER,
        targetW * targetH * 16,
        gl.STREAM_COPY,
      );
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    }
    gl.bindTexture(gl.TEXTURE_2D, from);
    const settings = copied.map(
      (p) => [p, gl.getTexParameter(gl.TEXTURE_2D, p)] as const,
    );
    const to = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, to);
    gl.texStorage2D(gl.TEXTURE_2D, levels, format, w, h);
    for (const [p, v] of settings) gl.texParameteri(gl.TEXTURE_2D, p, v);
    if (aniso && tex.anisotropy > 1)
      gl.texParameterf(
        gl.TEXTURE_2D,
        aniso.TEXTURE_MAX_ANISOTROPY_EXT,
        tex.anisotropy,
      );

    gl.useProgram(program);
    gl.uniform1i(uSrgb, srgb ? 1 : 0);
    gl.bindVertexArray(vao);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.colorMask(true, true, true, true);
    let bytes = 0;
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
      gl.readPixels(0, 0, bw, bh, gl.RGBA_INTEGER, gl.UNSIGNED_INT, 0);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, to);
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, buffer);
      gl.compressedTexSubImage2D(
        ...([gl.TEXTURE_2D, l, 0, 0, lw, lh, format, size, 0] as const),
      );
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
      bytes += size;
    }
    const failed = gl.getError() !== gl.NO_ERROR;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);
    renderer.resetState();
    if (failed) {
      gl.deleteTexture(to);
      return false;
    }
    before += bytes * 4;
    after += bytes;
    done.set(key, to);
    adopt(tex, to);
    return true;
  }

  return {
    press,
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
      target = null;
    },
  };
}
