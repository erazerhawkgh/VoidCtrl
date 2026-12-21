import { cpSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dir, "..");
const dist = path.join(root, "dist");
const outputName = process.platform === "win32" ? "VoidCTRL.exe" : "VoidCTRL";

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const compileArgs = [
  process.execPath,
  "build",
  "--compile",
  path.join(root, "src", "server.ts"),
  "--outfile",
  path.join(dist, outputName),
];

if (process.platform === "win32") {
  compileArgs.push("--windows-hide-console");
  compileArgs.push("--windows-icon", path.join(root, "public", "icons", "voidctrl.ico"));
}

const result = Bun.spawnSync(compileArgs, {
  cwd: root,
  stdout: "inherit",
  stderr: "inherit",
});

if (result.exitCode !== 0) {
  console.error("Desktop build failed.");
  process.exit(result.exitCode || 1);
}

const publicDir = path.join(root, "public");
const distPublicDir = path.join(dist, "public");
// The compiled app embeds these files, but keep the folder for local overrides.
cpSync(publicDir, distPublicDir, {
  recursive: true,
  filter: (source) => !source.toLowerCase().endsWith(".exe"),
});
console.log("");
console.log(`Desktop app ready: dist/${outputName}`);
console.log("Keep the public folder next to the executable.");
