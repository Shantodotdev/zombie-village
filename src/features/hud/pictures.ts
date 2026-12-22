import { insist } from "../../core/fetch-file";

/** Held for the whole game: the browser may throw away a picture nobody holds. */
const held: HTMLImageElement[] = [];

/**
 * Loads every picture and font the style sheet names. Left to itself the browser asks for one only
 * when it is first shown, such as the roofs at the evening bell; a server that is gone by then
 * leaves villagers in danger as a red glow with nobody in it.
 */
export function holdPictures(): void {
  const urls = new Set<string>();
  for (const sheet of document.styleSheets)
    for (const rule of sheet.cssRules)
      for (const m of rule.cssText.matchAll(/url\("([^"]+\.(?:webp|png))"\)/g))
        urls.add(new URL(m[1]!, document.baseURI).href);
  for (const url of urls)
    void insist(() => {
      const im = new Image();
      im.src = url;
      return im.decode().then(() => held.push(im));
    }).catch(() => console.warn("[hud] no picture", url));
  for (const font of document.fonts) void font.load().catch(() => {});
}
