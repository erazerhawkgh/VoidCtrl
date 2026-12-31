// Self-update helpers for the compiled desktop app.
// The running exe cannot replace itself on Windows, so a small helper script
// waits for the app to exit, swaps the exe file, and starts the new copy.
// The data folder (config.json, dmx.json) is never touched.
import path from "node:path";
import latestInfo from "../public/latest.json" with { type: "json" };

// The desktop build fills in the version from android/app/build.gradle.kts.
// Source runs read the version from the last desktop build file instead.
declare const __VOIDCTRL_VERSION__: string;

/** Version shown in Settings. */
export const APP_VERSION =
  typeof __VOIDCTRL_VERSION__ === "string"
    ? __VOIDCTRL_VERSION__
    : typeof latestInfo?.version === "string"
      ? latestInfo.version
      : "dev";

/** Where "Update now" downloads the newest VoidCTRL.exe when no other link is set. */
export const DEFAULT_UPDATE_URL = "https://github.com/erazerhawkgh/VoidCtrl/raw/main/public/VoidCTRL.exe";

export const UPDATE_URL_MAX = 500;
export const MIN_UPDATE_BYTES = 20_000_000;
export const MAX_UPDATE_BYTES = 400_000_000;

/** Accepts only full http or https links without spaces. Returns null for anything else. */
export function normalizeUpdateUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > UPDATE_URL_MAX || /\s/.test(text)) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Checks the start of a downloaded or chosen file before it replaces the app.
 * Returns an error message, or null when the file looks right for this computer.
 */
export function validateUpdateExecutable(prefix: Uint8Array, size: number, platform: string): string | null {
  if (size < MIN_UPDATE_BYTES) return "This file is too small to be a VoidCtrl update.";
  if (size > MAX_UPDATE_BYTES) return "This file is too large to be a VoidCtrl update.";
  if (prefix.byteLength < 0x40) return "This file is not a VoidCtrl app.";
  const view = new DataView(prefix.buffer, prefix.byteOffset, prefix.byteLength);

  if (platform === "win32") {
    if (prefix[0] !== 0x4d || prefix[1] !== 0x5a) return "This file is not a Windows app.";
    const pe = view.getUint32(0x3c, true);
    if (pe < 0x40 || pe + 24 > prefix.byteLength) return "This file is not a Windows app.";
    if (view.getUint32(pe, true) !== 0x00004550) return "This file is not a Windows app.";
    if (view.getUint16(pe + 4, true) !== 0x8664) return "This file is not a 64-bit Windows app.";
    if (view.getUint16(pe + 24, true) !== 0x20b) return "This file is not a 64-bit Windows app.";
    return null;
  }

  if (platform === "linux") {
    const elf = prefix[0] === 0x7f && prefix[1] === 0x45 && prefix[2] === 0x4c && prefix[3] === 0x46;
    if (!elf || prefix[4] !== 2 || prefix[5] !== 1) return "This file is not a Linux app.";
    const type = view.getUint16(16, true);
    if (type !== 2 && type !== 3) return "This file is not a Linux app.";
    return null;
  }

  if (platform === "darwin") {
    const magic = view.getUint32(0, false);
    // 64-bit Mach-O (little endian), 64-bit Mach-O (big endian), or a universal binary.
    const machO = magic === 0xcffaedfe || magic === 0xfeedfacf || magic === 0xcafebabe || magic === 0xbebafeca;
    if (!machO) return "This file is not a macOS app.";
    return null;
  }

  return "Updates are not supported on this computer.";
}

export interface UpdatePaths {
  exeDir: string;
  newPath: string;
  backupPath: string;
  scriptPath: string;
}

/** File names next to the running exe: the download, the backup, and the helper script. */
export function updatePaths(platform: string, exePath: string): UpdatePaths {
  const p = platform === "win32" ? path.win32 : path;
  const exeDir = p.dirname(exePath);
  const exeName = p.basename(exePath);
  const windows = platform === "win32";
  const stem = windows ? exeName.replace(/\.exe$/i, "") : exeName;
  const ext = windows ? ".exe" : "";
  return {
    exeDir,
    newPath: p.join(exeDir, `${stem}.update${ext}`),
    backupPath: p.join(exeDir, `${stem}.old${ext}`),
    scriptPath: p.join(exeDir, windows ? "VoidCTRL-update.vbs" : "VoidCTRL-update.sh"),
  };
}

export interface UpdateScriptOptions {
  platform: string;
  pid: number;
  oldPath: string;
  newPath: string;
  backupPath: string;
  scriptPath: string;
  /** Launch arguments for the new copy, usually the arguments of the running copy. */
  args: string[];
}

function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function windowsArg(value: string): string {
  if (!/[\s"]/.test(value)) return value;
  return `"${value.replace(/"/g, '\\"')}"`;
}

function vbsString(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

/** Script text for the helper that waits for this process, swaps the exe, and starts the new copy. */
export function buildUpdateScript(options: UpdateScriptOptions): string {
  const { platform, pid, oldPath, newPath, backupPath, scriptPath, args } = options;

  if (platform === "win32") {
    const commandLine = [oldPath, ...args].map(windowsArg).join(" ");
    // HTA-style hidden start: wscript runs this file without a console window.
    return [
      "On Error Resume Next",
      'Set fso = CreateObject("Scripting.FileSystemObject")',
      'Set sh = CreateObject("WScript.Shell")',
      'Set wmi = GetObject("winmgmts:\\\\.\\root\\cimv2")',
      `oldPath = ${vbsString(oldPath)}`,
      `newPath = ${vbsString(newPath)}`,
      `backupPath = ${vbsString(backupPath)}`,
      `scriptPath = ${vbsString(scriptPath)}`,
      "Function IsAlive(pid)",
      "  IsAlive = False",
      '  Set procs = wmi.ExecQuery("SELECT ProcessId FROM Win32_Process WHERE ProcessId=" & pid)',
      "  If procs.Count > 0 Then IsAlive = True",
      "End Function",
      `Do While IsAlive(${pid})`,
      "  WScript.Sleep 300",
      "Loop",
      "If fso.FileExists(backupPath) Then fso.DeleteFile backupPath, True",
      "fso.CopyFile oldPath, backupPath, True",
      "fso.DeleteFile oldPath, True",
      "Err.Clear",
      "fso.MoveFile newPath, oldPath",
      "If Err.Number <> 0 Then",
      "  Err.Clear",
      "  fso.CopyFile backupPath, oldPath, True",
      "End If",
      "On Error Resume Next",
      `sh.Run ${vbsString(commandLine)}, 1, False`,
      "On Error Resume Next",
      "fso.DeleteFile scriptPath, True",
      "",
    ].join("\r\n");
  }

  const launch = [shQuote(oldPath), ...args.map(shQuote)].join(" ");
  return [
    "#!/bin/sh",
    `while kill -0 ${pid} 2>/dev/null; do sleep 0.3; done`,
    `cp -f ${shQuote(oldPath)} ${shQuote(backupPath)}`,
    `mv -f ${shQuote(newPath)} ${shQuote(oldPath)}`,
    `nohup ${launch} >/dev/null 2>&1 </dev/null &`,
    `rm -f ${shQuote(scriptPath)}`,
    "",
  ].join("\n");
}

/** Reads the small version file (public/latest.json) that sits next to the update link. */
export function parseLatestInfo(value: unknown): { version: string; exeSha256: string } | null {
  if (!value || typeof value !== "object") return null;
  const info = value as { version?: unknown; exeSha256?: unknown };
  if (typeof info.version !== "string" || !info.version.trim()) return null;
  if (typeof info.exeSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(info.exeSha256)) return null;
  return { version: info.version.trim(), exeSha256: info.exeSha256.toLowerCase() };
}

/** SHA-256 of a file as lower-case hex. */
export async function fileSha256(filePath: string): Promise<string> {
  const reader = Bun.file(filePath).stream().getReader();
  const hasher = new Bun.CryptoHasher("sha256");
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    hasher.update(value);
  }
  return hasher.digest("hex");
}
