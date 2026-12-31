import { describe, expect, test } from "bun:test";
import { normalizeStoredConfig } from "../src/config.ts";
import {
  APP_VERSION,
  buildUpdateScript,
  DEFAULT_UPDATE_URL,
  MAX_UPDATE_BYTES,
  MIN_UPDATE_BYTES,
  normalizeUpdateUrl,
  parseLatestInfo,
  updatePaths,
  validateUpdateExecutable,
} from "../src/update.ts";

test("reads the version file and rejects broken or unsafe values", () => {
  const hash = "a".repeat(64);
  expect(parseLatestInfo(JSON.parse(JSON.stringify({ version: "1.8.5", exeSha256: hash })))).toEqual({
    version: "1.8.5",
    exeSha256: hash,
  });
  expect(parseLatestInfo({ version: "1.8.5", exeSha256: hash.toUpperCase() })).toEqual({
    version: "1.8.5",
    exeSha256: hash,
  });
  expect(parseLatestInfo(null)).toBeNull();
  expect(parseLatestInfo({ version: "", exeSha256: hash })).toBeNull();
  expect(parseLatestInfo({ version: "1.8.5", exeSha256: "abc" })).toBeNull();
  expect(parseLatestInfo({ version: 5, exeSha256: hash })).toBeNull();
});

function peFile(overrides: { machine?: number; magic?: number } = {}): Uint8Array {
  const bytes = Buffer.alloc(4096);
  bytes.write("MZ", 0, "latin1");
  bytes.writeUInt32LE(0x80, 0x3c);
  bytes.write("PE\0\0", 0x80, "latin1");
  bytes.writeUInt16LE(overrides.machine ?? 0x8664, 0x84);
  bytes.writeUInt16LE(overrides.magic ?? 0x20b, 0x80 + 24);
  return bytes;
}

function elfFile(): Uint8Array {
  const bytes = Buffer.alloc(4096);
  bytes.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0], 0);
  bytes.writeUInt16LE(3, 16);
  bytes.writeUInt16LE(0x3e, 18);
  return bytes;
}

describe("update link", () => {
  test("keeps full web links and rejects other values", () => {
    expect(normalizeUpdateUrl(" https://example.com/VoidCTRL.exe ")).toBe("https://example.com/VoidCTRL.exe");
    expect(normalizeUpdateUrl("http://192.168.1.20:8080/VoidCTRL.exe")).toBe("http://192.168.1.20:8080/VoidCTRL.exe");
    expect(normalizeUpdateUrl(DEFAULT_UPDATE_URL)).toBe(DEFAULT_UPDATE_URL);
    expect(DEFAULT_UPDATE_URL).toBe("https://github.com/erazerhawkgh/VoidCtrl/raw/main/public/VoidCTRL.exe");
    expect(normalizeUpdateUrl("ftp://example.com/VoidCTRL.exe")).toBeNull();
    expect(normalizeUpdateUrl("example.com/VoidCTRL.exe")).toBeNull();
    expect(normalizeUpdateUrl("https://example.com/a b.exe")).toBeNull();
    expect(normalizeUpdateUrl("")).toBeNull();
    expect(normalizeUpdateUrl(42)).toBeNull();
    expect(normalizeUpdateUrl(`https://example.com/${"a".repeat(600)}`)).toBeNull();
  });

  test("stored config keeps a good link and repairs a bad one", () => {
    const saved = normalizeStoredConfig({ updateUrl: "https://example.com/VoidCTRL.exe" }).config;
    expect(saved.updateUrl).toBe("https://example.com/VoidCTRL.exe");
    expect(normalizeStoredConfig({ updateUrl: "ftp://bad" }).config.updateUrl).toBe(DEFAULT_UPDATE_URL);
    expect(normalizeStoredConfig({}).config.updateUrl).toBe(DEFAULT_UPDATE_URL);
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

describe("update file check", () => {
  test("accepts a 64-bit Windows app on Windows", () => {
    expect(validateUpdateExecutable(peFile(), MIN_UPDATE_BYTES, "win32")).toBeNull();
  });

  test("rejects files that are not a 64-bit Windows app", () => {
    expect(validateUpdateExecutable(elfFile(), MIN_UPDATE_BYTES, "win32")).toContain("Windows");
    expect(validateUpdateExecutable(peFile({ machine: 0xaa64 }), MIN_UPDATE_BYTES, "win32")).toContain("64-bit");
    expect(validateUpdateExecutable(peFile({ machine: 0x014c }), MIN_UPDATE_BYTES, "win32")).toContain("64-bit");
    expect(validateUpdateExecutable(peFile({ magic: 0x10b }), MIN_UPDATE_BYTES, "win32")).toContain("64-bit");
    const text = Buffer.from("this is not an app at all, just some text in a file. ".repeat(4));
    expect(validateUpdateExecutable(text, MIN_UPDATE_BYTES, "win32")).toContain("Windows");
    const short = Buffer.from("MZ");
    expect(validateUpdateExecutable(short, MIN_UPDATE_BYTES, "win32")).toContain("not a VoidCtrl app");
  });

  test("accepts a Linux app on Linux and rejects a Windows exe", () => {
    expect(validateUpdateExecutable(elfFile(), MIN_UPDATE_BYTES, "linux")).toBeNull();
    expect(validateUpdateExecutable(peFile(), MIN_UPDATE_BYTES, "linux")).toContain("Linux");
  });

  test("rejects files that are too small or too large", () => {
    expect(validateUpdateExecutable(peFile(), MIN_UPDATE_BYTES - 1, "win32")).toContain("too small");
    expect(validateUpdateExecutable(peFile(), MAX_UPDATE_BYTES + 1, "win32")).toContain("too large");
  });
});

describe("update helper script", () => {
  test("names files next to the running exe", () => {
    const win = updatePaths("win32", "C:\\Apps\\VoidCtrl\\VoidCTRL.exe");
    expect(win.newPath).toBe("C:\\Apps\\VoidCtrl\\VoidCTRL.update.exe");
    expect(win.backupPath).toBe("C:\\Apps\\VoidCtrl\\VoidCTRL.old.exe");
    expect(win.scriptPath).toBe("C:\\Apps\\VoidCtrl\\VoidCTRL-update.vbs");

    const linux = updatePaths("linux", "/opt/voidctrl/VoidCTRL");
    expect(linux.newPath).toBe("/opt/voidctrl/VoidCTRL.update");
    expect(linux.backupPath).toBe("/opt/voidctrl/VoidCTRL.old");
    expect(linux.scriptPath).toBe("/opt/voidctrl/VoidCTRL-update.sh");
  });

  test("Windows helper waits for the old process, keeps a backup, and starts the new copy", () => {
    const script = buildUpdateScript({
      platform: "win32",
      pid: 4321,
      oldPath: "C:\\Apps\\Void Ctrl\\VoidCTRL.exe",
      newPath: "C:\\Apps\\Void Ctrl\\VoidCTRL.update.exe",
      backupPath: "C:\\Apps\\Void Ctrl\\VoidCTRL.old.exe",
      scriptPath: "C:\\Apps\\Void Ctrl\\VoidCTRL-update.vbs",
      args: ["--port", "4310"],
    });
    expect(script).toContain("Do While IsAlive(4321)");
    expect(script).toContain('WHERE ProcessId=" & pid');
    expect(script).toContain('oldPath = "C:\\Apps\\Void Ctrl\\VoidCTRL.exe"');
    expect(script).toContain("fso.CopyFile oldPath, backupPath, True");
    expect(script).toContain("fso.DeleteFile oldPath, True");
    expect(script).toContain("fso.MoveFile newPath, oldPath");
    expect(script).toContain("fso.CopyFile backupPath, oldPath, True");
    expect(script).toContain('sh.Run """C:\\Apps\\Void Ctrl\\VoidCTRL.exe"" --port 4310", 1, False');
    expect(script).toContain("fso.DeleteFile scriptPath, True");
    // The data folder is never part of the swap.
    expect(script.toLowerCase()).not.toContain("data");
  });

  test("Linux helper waits for the old process, keeps a backup, and starts the new copy", () => {
    const script = buildUpdateScript({
      platform: "linux",
      pid: 9876,
      oldPath: "/home/me/void's app/VoidCTRL",
      newPath: "/home/me/void's app/VoidCTRL.update",
      backupPath: "/home/me/void's app/VoidCTRL.old",
      scriptPath: "/home/me/void's app/VoidCTRL-update.sh",
      args: ["--port", "4310", "--no-open"],
    });
    expect(script).toContain("while kill -0 9876 2>/dev/null; do sleep 0.3; done");
    expect(script).toContain("cp -f '/home/me/void'\\''s app/VoidCTRL' '/home/me/void'\\''s app/VoidCTRL.old'");
    expect(script).toContain("mv -f '/home/me/void'\\''s app/VoidCTRL.update' '/home/me/void'\\''s app/VoidCTRL'");
    expect(script).toContain("nohup '/home/me/void'\\''s app/VoidCTRL' '--port' '4310' '--no-open' >/dev/null 2>&1 </dev/null &");
    expect(script.split("\n")[0]).toBe("#!/bin/sh");
  });
});
