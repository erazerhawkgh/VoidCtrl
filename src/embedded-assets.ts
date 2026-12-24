// These imports embed the web files and Android APK inside the compiled desktop app.
// Bun resolves each value to a file path that Bun.file() can read, both in dev and in
// the standalone executable.
import indexHtml from "../public/index.html" with { type: "file" };
// @ts-ignore -- Bun embeds this asset as a file path.
import appJs from "../public/app.js" with { type: "file" };
// @ts-ignore -- Bun embeds this asset as a file path.
import stylesCss from "../public/styles.css" with { type: "file" };
// @ts-ignore -- Bun embeds this asset as a file path.
import dmxHtml from "../public/dmx.html" with { type: "file" };
// @ts-ignore -- Bun embeds this asset as a file path.
import dmxCss from "../public/dmx.css" with { type: "file" };
// @ts-ignore -- Bun embeds this asset as a file path.
import dmxJs from "../public/dmx.js" with { type: "file" };
// @ts-ignore -- Bun embeds this asset as a file path.
import swJs from "../public/sw.js" with { type: "file" };
// @ts-ignore -- Bun embeds this asset as a file path.
import manifest from "../public/manifest.webmanifest" with { type: "file" };
// @ts-ignore -- Bun embeds this asset as a file path.
import androidApk from "../public/VoidCTRL-Android.apk" with { type: "file" };
// @ts-ignore -- Bun embeds this asset as a file path.
import jetbrainsMono from "../public/fonts/jetbrains-mono-latin.woff2" with { type: "file" };
// @ts-ignore -- Bun embeds this asset as a file path.
import spaceGrotesk from "../public/fonts/space-grotesk-latin.woff2" with { type: "file" };
// @ts-ignore -- Bun embeds this asset as a file path.
import appleTouchIcon from "../public/icons/apple-touch-icon.png" with { type: "file" };
// @ts-ignore -- Bun embeds this asset as a file path.
import faviconSvg from "../public/icons/favicon.svg" with { type: "file" };
// @ts-ignore -- Bun embeds this asset as a file path.
import icon192 from "../public/icons/icon-192.png" with { type: "file" };
// @ts-ignore -- Bun embeds this asset as a file path.
import icon512 from "../public/icons/icon-512.png" with { type: "file" };
// @ts-ignore -- Bun embeds this asset as a file path.
import iconMaskable from "../public/icons/icon-maskable.svg" with { type: "file" };
// @ts-ignore -- Bun embeds this asset as a file path.
import iconSvg from "../public/icons/icon.svg" with { type: "file" };
// @ts-ignore -- Bun embeds this asset as a file path.
import maskable512 from "../public/icons/maskable-512.png" with { type: "file" };
// @ts-ignore -- Bun embeds this asset as a file path.
import logoWebp from "../public/icons/voidctrl-logo.webp" with { type: "file" };
// @ts-ignore -- Bun embeds this asset as a file path.
import logoIco from "../public/icons/voidctrl.ico" with { type: "file" };

const embeddedIndex = indexHtml as unknown as string;

export const EMBEDDED_PUBLIC: Record<string, string> = {
  "/index.html": embeddedIndex,
  "/app.js": appJs as unknown as string,
  "/styles.css": stylesCss as unknown as string,
  "/dmx.html": dmxHtml as unknown as string,
  "/dmx.css": dmxCss as unknown as string,
  "/dmx.js": dmxJs as unknown as string,
  "/sw.js": swJs as unknown as string,
  "/manifest.webmanifest": manifest as unknown as string,
  "/VoidCTRL-Android.apk": androidApk as unknown as string,
  "/fonts/jetbrains-mono-latin.woff2": jetbrainsMono as unknown as string,
  "/fonts/space-grotesk-latin.woff2": spaceGrotesk as unknown as string,
  "/icons/apple-touch-icon.png": appleTouchIcon as unknown as string,
  "/icons/favicon.svg": faviconSvg as unknown as string,
  "/icons/icon-192.png": icon192 as unknown as string,
  "/icons/icon-512.png": icon512 as unknown as string,
  "/icons/icon-maskable.svg": iconMaskable as unknown as string,
  "/icons/icon.svg": iconSvg as unknown as string,
  "/icons/maskable-512.png": maskable512 as unknown as string,
  "/icons/voidctrl-logo.webp": logoWebp as unknown as string,
  "/icons/voidctrl.ico": logoIco as unknown as string,
};
