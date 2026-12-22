// Makes the pictures in public/assets small enough to be sent over the internet, without a loss one
// can see. The painting and modelling tools save nearly lossless JPEG and PNG; run this after them:
//
//   npm i --no-save sharp && node tools/shrink/shrink.mjs [--dry <folder>]
//
// Every picture gets the lowest WebP quality that stays as close to the original as TARGET asks
// (the graphics card's own compression, done while loading, is about as coarse). A picture that WebP
// cannot hold that well, such as the fine normal maps of skin and cloth, is left alone. The game
// goes on asking for .jpg; which of them are .webp now is written to src/core/shrunk.ts.
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const ROOT = path.resolve(import.meta.dirname, "../../public/assets");
const dry = process.argv.indexOf("--dry");
const OUT = dry > 0 ? path.resolve(process.argv[dry + 1]) : null;
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);

/** Peak signal-to-noise (dB) to keep, by what the picture holds. */
const TARGET = { colour: 39, normal: 37.5, data: 37 };
const QUALITY = [80, 86, 90, 93, 95];
/** The ground is drawn from pictures of this size (TEX_RES in src/world/terrain.ts). */
const GROUND = 1024;
const LAYERS =
  /^textures\/(leafy_grass|sparse_grass|stony_dirt_path|brown_mud_leaves_01|forest_ground_04|muddy_tracks)\//;

sharp.concurrency(2);
sharp.cache(false);

const roleOf = (name) =>
  /(^|_)nor(_|\.)/.test(name)
    ? "normal"
    : /arm\.|orm\.|masks|fur/.test(name)
      ? "data"
      : "colour";

const pixels = (b) => sharp(b).ensureAlpha().raw().toBuffer();

/** Where nothing can be seen through, colour counts; elsewhere only how thin it is. */
function closeness(a, b) {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i + 3] > 8) {
      for (let c = 0; c < 3; c++) sum += (a[i + c] - b[i + c]) ** 2;
      n += 3;
    }
    sum += (a[i + 3] - b[i + 3]) ** 2;
  }
  return 10 * Math.log10(65025 / Math.max(1e-9, sum / Math.max(1, n)));
}

const webp = (s, quality) =>
  s.webp({ quality, smartSubsample: true, effort: 5, exact: true });
/** Slower to open, but it keeps fine detail in every channel, not only in the brightness. */
const avif = (s, quality) =>
  s.avif({ quality, chromaSubsampling: "4:4:4", effort: 4 });

/** The smallest one that is close enough, or null if it would not save anything. */
async function shrink(file, role, make = webp) {
  const want = await pixels(file);
  for (const quality of QUALITY) {
    const out = await make(sharp(file), quality).toBuffer();
    if (out.length > file.length * 0.85) return null;
    const db = closeness(want, await pixels(out));
    if (db >= TARGET[role]) return { out, quality, db };
  }
  return null;
}

async function picture(rel) {
  const from = path.join(ROOT, rel);
  const file = fs.readFileSync(from);
  const role = roleOf(path.basename(rel));
  const done = [];
  if (LAYERS.test(rel)) {
    const small = await sharp(file)
      .resize(GROUND, GROUND, { kernel: "lanczos3" })
      .png()
      .toBuffer();
    const r = await shrink(small, role, avif);
    if (!r) throw new Error(`${rel}: too coarse for the ground`);
    done.push([rel.replace(/([^/]+)\.jpg$/, "ground_$1.avif"), r.out, r]);
    // only the mud is used at full size too, beside the well
    if (!rel.includes("muddy_tracks")) return save(rel, file, done, role);
  }
  const r = await shrink(file, role);
  if (r) done.push([rel.replace(/\.(jpe?g|png)$/, ".webp"), r.out, r]);
  return save(rel, file, done, role);
}

function save(rel, file, done, role) {
  for (const [name, data] of done) {
    const to = path.join(OUT ?? ROOT, name);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, data);
  }
  if (done.length && !OUT) fs.rmSync(path.join(ROOT, rel));
  const size = done.reduce((s, [, d]) => s + d.length, 0) || file.length;
  report(
    rel,
    role,
    file.length,
    size,
    done.map(([, , r]) => r),
  );
}

/** The pictures inside a model; everything else in it stays byte for byte. */
async function model(rel) {
  const from = path.join(ROOT, rel);
  const file = fs.readFileSync(from);
  const length = file.readUInt32LE(12);
  const json = JSON.parse(file.toString("utf8", 20, 20 + length));
  const bin = file.subarray(28 + length);
  if (!json.images?.length) return;
  const role = json.images.map(() => "data");
  const image = (t) => json.textures[t.index].source;
  for (const m of json.materials ?? []) {
    const p = m.pbrMetallicRoughness ?? {};
    for (const [t, r] of [
      [p.baseColorTexture, "colour"],
      [m.emissiveTexture, "colour"],
      [m.normalTexture, "normal"],
    ])
      if (t && image(t) !== undefined) role[image(t)] = r;
  }
  const swapped = new Map();
  const how = [];
  for (const [i, im] of json.images.entries()) {
    if (im.mimeType === "image/webp") continue;
    const v = json.bufferViews[im.bufferView];
    const at = v.byteOffset ?? 0;
    const r = await shrink(bin.subarray(at, at + v.byteLength), role[i]);
    if (!r) continue;
    swapped.set(im.bufferView, r.out);
    im.mimeType = "image/webp";
    how.push(r);
    for (const t of json.textures)
      if (t.source === i) {
        delete t.source;
        t.extensions = { ...t.extensions, EXT_texture_webp: { source: i } };
      }
  }
  if (!swapped.size) return;
  for (const k of ["extensionsUsed", "extensionsRequired"])
    json[k] = [...new Set([...(json[k] ?? []), "EXT_texture_webp"])];
  const parts = [];
  let size = 0;
  json.bufferViews.forEach((v, i) => {
    const at = v.byteOffset ?? 0;
    const data = swapped.get(i) ?? bin.subarray(at, at + v.byteLength);
    v.byteOffset = size;
    v.byteLength = data.length;
    const pad = (4 - (data.length % 4)) % 4;
    parts.push(data, Buffer.alloc(pad));
    size += data.length + pad;
  });
  json.buffers[0].byteLength = size;
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, " ")]);
  const head = Buffer.alloc(20);
  head.write("glTF", 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(28 + text.length + size, 8);
  head.writeUInt32LE(text.length, 12);
  head.write("JSON", 16);
  const mid = Buffer.alloc(8);
  mid.writeUInt32LE(size, 0);
  mid.write("BIN\0", 4);
  const out = Buffer.concat([head, text, mid, ...parts]);
  const to = path.join(OUT ?? ROOT, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, out);
  report(rel, "model", file.length, out.length, how);
}

let before = 0;
let after = 0;
function report(rel, role, a, b, how) {
  before += a;
  after += b;
  const mb = (n) => (n / 1e6).toFixed(2);
  const q = how.map((r) => `q${r.quality} ${r.db.toFixed(1)}dB`).join(", ");
  console.log(`${mb(a)} -> ${mb(b)} MB  ${rel}  ${role}  ${q || "left alone"}`);
}

const jobs = fs
  .readdirSync(ROOT, { recursive: true })
  .map((f) => f.split(path.sep).join("/"))
  .filter((f) => !f.startsWith("ui/") && (!only || new RegExp(only).test(f)))
  .filter((f) => /\.(jpe?g|glb)$/.test(f))
  .sort();
await Promise.all(
  [0, 1, 2].map(async () => {
    for (let f = jobs.shift(); f; f = jobs.shift())
      await (f.endsWith(".glb") ? model(f) : picture(f));
  }),
);
console.log(
  `all: ${(before / 1e6).toFixed(0)} -> ${(after / 1e6).toFixed(0)} MB`,
);

if (!OUT) {
  const names = fs
    .readdirSync(ROOT, { recursive: true })
    .map((f) => f.split(path.sep).join("/"))
    .filter((f) => f.endsWith(".webp") && !f.startsWith("ui/"))
    .map((f) => f.slice(0, -5))
    .sort();
  fs.writeFileSync(
    path.resolve(import.meta.dirname, "../../src/core/shrunk.ts"),
    `/** Pictures there are as .webp, not .jpg. Written by tools/shrink/shrink.mjs. */
export const SHRUNK: ReadonlySet<string> = new Set([
${names.map((n) => `  ${JSON.stringify(n)},`).join("\n")}
]);
`,
  );
}
