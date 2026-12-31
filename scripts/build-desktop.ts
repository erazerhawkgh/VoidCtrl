import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dir, "..");
const dist = path.join(root, "dist");
const windows = process.platform === "win32" || process.argv.includes("--windows");
const onWindows = process.platform === "win32";
const outputName = windows ? "VoidCTRL.exe" : "VoidCTRL";

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

// The version comes from the Android version name, so both apps show the same number.
const gradleText = readFileSync(path.join(root, "android", "app", "build.gradle.kts"), "utf8");
const versionName = /versionName\s*=\s*"([^"]+)"/.exec(gradleText)?.[1];
if (!versionName) {
  console.error("Desktop build failed: versionName not found in android/app/build.gradle.kts.");
  process.exit(1);
}

const outfile = path.join(dist, outputName);
const compileArgs = [
  process.execPath,
  "build",
  "--compile",
  path.join(root, "src", "server.ts"),
  "--outfile",
  outfile,
  "--define",
  `__VOIDCTRL_VERSION__=${JSON.stringify(versionName)}`,
];

if (windows && !onWindows) {
  // Cross-build a Windows exe from Linux or macOS.
  compileArgs.push("--target", "bun-windows-x64");
}

if (windows && onWindows) {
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

if (windows && !onWindows) {
  // Bun can make a Windows exe on Linux or macOS, but only hides the console
  // and adds the icon when the build runs on Windows. Setting the PE subsystem
  // to Windows GUI (2) makes the exe open without a console window.
  const image = readFileSync(outfile);
  const peOffset = image.readUInt32LE(0x3c);
  const optionalHeader = peOffset + 24;
  const magic = image.readUInt16LE(optionalHeader);
  if (magic !== 0x10b && magic !== 0x20b) {
    console.error("Desktop build failed: the output is not a PE image.");
    process.exit(1);
  }
  const subsystemOffset = optionalHeader + 68;
  if (image.readUInt16LE(subsystemOffset) !== 2) {
    image.writeUInt16LE(2, subsystemOffset);
    writeFileSync(outfile, image);
  }
  console.log("");
  console.log(`Windows build ready: dist/${outputName} (no console window).`);
  console.log("The app icon is added only when this build runs on Windows.");
}

if (windows) {
  // Small file the app checks to tell if the installed exe is the newest one.
  const exeBytes = readFileSync(outfile);
  const exeSha256 = createHash("sha256").update(exeBytes).digest("hex");
  writeFileSync(
    path.join(root, "public", "latest.json"),
    `${JSON.stringify({ version: versionName, exeSha256, exeBytes: exeBytes.byteLength }, null, 2)}\n`,
  );
  console.log(`Version info ready: public/latest.json (version ${versionName}).`);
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
