import * as THREE from "three";
import {
  GLTFLoader,
  type GLTF,
} from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";

import { insist } from "./fetch-file";
import { SHRUNK } from "./shrunk";
import { texturePress } from "./texture-press";

/** The name under which a picture can be had: many a .jpg was made a smaller .webp. */
export function picture(path: string): string {
  const name = path.replace(/\.jpg$/, "");
  return SHRUNK.has(name) ? name + ".webp" : path;
}

/** A PBR texture set as produced by tools/: diff.jpg (sRGB), nor.jpg (OpenGL normal), arm.jpg (R=AO, G=rough, B=metal). */
export interface PbrSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  arm: THREE.Texture;
}

/**
 * Central asset cache. All paths are relative to /assets/ (the public/assets folder).
 * Every loader caches by path, so calling twice returns the same promise.
 */
export class Assets {
  readonly gltfLoader = new GLTFLoader();
  readonly fbxLoader = new FBXLoader();
  readonly texLoader = new THREE.TextureLoader();
  private cache = new Map<string, Promise<unknown>>();
  /** Bytes/units loaded for the loading screen. */
  pending = 0;
  done = 0;
  onProgress?: (done: number, total: number) => void;

  constructor(private renderer: THREE.WebGLRenderer) {
    this.gltfLoader.setMeshoptDecoder(MeshoptDecoder);
    const ktx2 = new KTX2Loader()
      .setTranscoderPath("/basis/")
      .detectSupport(renderer);
    this.gltfLoader.setKTX2Loader(ktx2);
  }

  /** Work after the files have arrived counts towards the progress shown, too. */
  expect(n: number): void {
    this.pending += n;
    this.onProgress?.(this.done, this.pending);
  }
  arrived(): void {
    this.done++;
    this.onProgress?.(this.done, this.pending);
  }

  private track<T>(key: string, make: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key);
    if (hit) return hit as Promise<T>;
    this.pending++;
    this.onProgress?.(this.done, this.pending);
    const p = make().finally(() => {
      this.done++;
      this.onProgress?.(this.done, this.pending);
    });
    this.cache.set(key, p);
    return p;
  }

  gltf(path: string): Promise<GLTF> {
    return this.track("gltf:" + path, () =>
      insist(() => this.gltfLoader.loadAsync("/assets/" + path)),
    );
  }

  fbx(path: string): Promise<THREE.Group> {
    return this.track("fbx:" + path, () =>
      insist(() => this.fbxLoader.loadAsync("/assets/" + path)),
    );
  }

  texture(path: string, srgb = false, repeat = 1): Promise<THREE.Texture> {
    return this.track(`tex:${path}:${srgb}:${repeat}`, async () => {
      const t = await insist(() =>
        this.texLoader.loadAsync("/assets/" + picture(path)),
      );
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(repeat, repeat);
      t.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
      void texturePress(this.renderer).then((press) => press?.ahead(t));
      return t;
    });
  }

  /** Loads textures/<name>/{diff,nor,arm}.jpg */
  async pbr(name: string, repeat = 1): Promise<PbrSet> {
    const [map, normalMap, arm] = await Promise.all([
      this.texture(`textures/${name}/diff.jpg`, true, repeat),
      this.texture(`textures/${name}/nor.jpg`, false, repeat),
      this.texture(`textures/${name}/arm.jpg`, false, repeat),
    ]);
    return { map, normalMap, arm };
  }

  /** Convenience: a MeshStandardMaterial from a PBR set. Clone textures yourself if you need a different repeat. */
  async pbrMaterial(
    name: string,
    repeat = 1,
    extra: THREE.MeshStandardMaterialParameters = {},
  ) {
    const s = await this.pbr(name, repeat);
    return new THREE.MeshStandardMaterial({
      map: s.map,
      normalMap: s.normalMap,
      aoMap: s.arm,
      roughnessMap: s.arm,
      metalnessMap: s.arm,
      roughness: 1,
      metalness: 1,
      ...extra,
    });
  }
}
