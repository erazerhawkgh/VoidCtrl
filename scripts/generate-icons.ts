import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";

const root = path.resolve(import.meta.dir, "..");
const iconsDir = path.join(root, "public", "icons");
mkdirSync(iconsDir, { recursive: true });

function renderPng(sourceName: string, width: number): Uint8Array {
  const svg = readFileSync(path.join(iconsDir, sourceName));
  const resvg = new Resvg(svg, { fitTo: { mode: "width", value: width } });
  return resvg.render().asPng();
}

function render(sourceName: string, outputName: string, width: number): void {
  writeFileSync(path.join(iconsDir, outputName), renderPng(sourceName, width));
  console.log(`wrote public/icons/${outputName} (${width}px)`);
}

render("icon.svg", "icon-192.png", 192);
render("icon.svg", "icon-512.png", 512);
render("icon-maskable.svg", "maskable-512.png", 512);
render("icon-maskable.svg", "apple-touch-icon.png", 180);

// Large logo image used on the boot and pairing screens (WebP).
const logoWebp = await Bun.file(path.join(iconsDir, "icon-512.png")).image().webp().buffer();
writeFileSync(path.join(iconsDir, "voidctrl-logo.webp"), logoWebp);
console.log("wrote public/icons/voidctrl-logo.webp (512px)");

// Build a multi-size Windows icon from the logo.
async function buildWindowsIcon(): Promise<void> {
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const pngs = sizes.map((size) => renderPng("icon.svg", size));

  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);

  const entries = Buffer.alloc(16 * sizes.length);
  let offset = header.length + entries.length;
  sizes.forEach((size, index) => {
    const entry = index * 16;
    entries.writeUInt8(size >= 256 ? 0 : size, entry);
    entries.writeUInt8(size >= 256 ? 0 : size, entry + 1);
    entries.writeUInt8(0, entry + 2);
    entries.writeUInt8(0, entry + 3);
    entries.writeUInt16LE(1, entry + 4);
    entries.writeUInt16LE(32, entry + 6);
    entries.writeUInt32LE(pngs[index].byteLength, entry + 8);
    entries.writeUInt32LE(offset, entry + 12);
    offset += pngs[index].byteLength;
  });

  const ico = Buffer.concat([header, entries, ...pngs.map((png) => Buffer.from(png))]);
  writeFileSync(path.join(iconsDir, "voidctrl.ico"), ico);
  console.log(`wrote public/icons/voidctrl.ico (${sizes.join(", ")}px)`);
}

await buildWindowsIcon();
