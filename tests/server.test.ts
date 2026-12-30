import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import dgram from "node:dgram";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createDeckFromTemplate, defaultConfig } from "../src/config.ts";
import { dmxFeatureEnabled } from "../src/dmx/feature.ts";
import { APP_VERSION, DEFAULT_UPDATE_URL } from "../src/update.ts";

const root = path.resolve(import.meta.dir, "..");

let tempDir = "";
let port = 0;
let base = "";
let serverProcess: ReturnType<typeof Bun.spawn> | null = null;

async function findFreePort(): Promise<number> {
  const probe = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      return new Response("ok");
    },
  });
  const picked = probe.port;
  probe.stop(true);
  if (!picked) throw new Error("Could not find a free port for the test server.");
  return picked;
}

async function waitForServer(): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${base}/api/state`);
      if (response.ok) return;
    } catch {
      // Not ready yet.
    }
    await Bun.sleep(80);
  }
  throw new Error("Test server did not start in time.");
}

async function getState(): Promise<any> {
  const response = await fetch(`${base}/api/state`);
  expect(response.status).toBe(200);
  const body = (await response.json()) as any;
  return body.state;
}

async function sendJson(
  pathname: string,
  body: unknown,
  method = "POST",
): Promise<{ status: number; body: any }> {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

type SocketMessage = Record<string, any>;

interface SocketHarness {
  ws: WebSocket;
  waitFor(predicate: (message: SocketMessage) => boolean, timeoutMs?: number): Promise<SocketMessage>;
}

function connectSocket(): Promise<SocketHarness> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base.replace(/^http/, "ws")}/ws`);
    const messages: SocketMessage[] = [];
    const waiters: Array<{ predicate: (message: SocketMessage) => boolean; resolve: (message: SocketMessage) => void }> =
      [];

    ws.onmessage = (event) => {
      let message: SocketMessage;
      try {
        message = JSON.parse(String(event.data)) as SocketMessage;
      } catch {
        return;
      }
      messages.push(message);
      for (let index = waiters.length - 1; index >= 0; index--) {
        if (waiters[index].predicate(message)) {
          const waiter = waiters[index];
          waiters.splice(index, 1);
          waiter.resolve(message);
        }
      }
    };
    ws.onerror = () => reject(new Error("WebSocket failed to open."));
    ws.onopen = () => {
      resolve({
        ws,
        waitFor(predicate, timeoutMs = 4000) {
          const existing = messages.find(predicate);
          if (existing) return Promise.resolve(existing);
          return new Promise<SocketMessage>((res, rej) => {
            const waiter = {
              predicate,
              resolve: (message: SocketMessage) => {
                clearTimeout(timer);
                res(message);
              },
            };
            const timer = setTimeout(() => {
              const index = waiters.indexOf(waiter);
              if (index >= 0) waiters.splice(index, 1);
              rej(new Error("Timed out waiting for a WebSocket message."));
            }, timeoutMs);
            waiters.push(waiter);
          });
        },
      });
    };
  });
}

beforeAll(async () => {
  tempDir = mkdtempSync(path.join(tmpdir(), "voidctrl-test-"));
  port = await findFreePort();
  base = `http://127.0.0.1:${port}`;
  serverProcess = Bun.spawn(
    [
      process.execPath,
      "run",
      path.join(root, "src", "server.ts"),
      "--no-open",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
    ],
    {
      cwd: root,
      env: { ...process.env, VOIDCTRL_DATA_DIR: tempDir },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  await waitForServer();
});

afterAll(async () => {
  if (serverProcess) {
    serverProcess.kill();
    await serverProcess.exited;
    serverProcess = null;
  }
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
});

describe("VoidCTRL server", () => {
  test("creates layouts, rejects conflicts, sends MIDI, and syncs over WebSocket", async () => {
    const initial = await getState();
    expect(initial.decks).toHaveLength(1);
    expect(initial.decks[0].controls).toHaveLength(8);
    expect(initial.scenes).toEqual([]);
    expect(initial.target).toBe("other");
    expect(initial.templates.map((template: any) => template.id)).toEqual([
      "pads8",
      "pads16",
      "faders8",
      "hybrid",
      "madmapper",
    ]);
    expect(initial.pairing.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);

    // The target software is a saved setting and rejects unknown values.
    const badTarget = await sendJson("/api/config", { target: "photoshop" }, "PUT");
    expect(badTarget.status).toBe(400);
    const targetSet = await sendJson("/api/config", { target: "resolume" }, "PUT");
    expect(targetSet.status).toBe(200);
    expect(targetSet.body.state.target).toBe("resolume");

    // Add a fader-only layout. It gets the next free CC numbers.
    const faderLayout = await sendJson("/api/layouts", { template: "faders8", name: "Strobe & FX" });
    expect(faderLayout.status).toBe(200);
    const faderDeck = faderLayout.body.state.decks.find((deck: any) => deck.id === faderLayout.body.deckId);
    expect(faderDeck.name).toBe("Strobe & FX");
    expect(faderDeck.controls).toHaveLength(8);
    expect(faderDeck.controls.every((control: any) => control.type === "fader" && control.value === 64)).toBe(true);
    expect(faderDeck.controls.map((control: any) => control.midi)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);

    // Add a hybrid layout. It avoids every note and CC already in use.
    const hybridLayout = await sendJson("/api/layouts", { template: "hybrid" });
    expect(hybridLayout.status).toBe(200);
    const hybridDeck = hybridLayout.body.state.decks.find((deck: any) => deck.id === hybridLayout.body.deckId);
    expect(hybridDeck.name).toBe("Hybrid");
    expect(hybridDeck.controls.filter((control: any) => control.type === "pad").map((control: any) => control.midi)).toEqual([
      44, 45, 46, 47,
    ]);
    expect(
      hybridDeck.controls.filter((control: any) => control.type === "fader").map((control: any) => control.midi),
    ).toEqual([9, 10, 11, 12, 13, 14]);

    // Duplicate notes are rejected and nothing is saved.
    const decksNow = (await getState()).decks;
    const brokenDecks = structuredClone(decksNow);
    const cuesDeck = brokenDecks.find((deck: any) => deck.name === "Cues");
    cuesDeck.controls[1].midi = cuesDeck.controls[0].midi;
    const conflict = await sendJson("/api/config", { decks: brokenDecks }, "PUT");
    expect(conflict.status).toBe(409);
    expect(conflict.body.error).toContain("Note 36");
    expect((await getState()).decks).toHaveLength(3);

    // Without a loopback port or an explicitly selected port, triggering fails with setup advice.
    const firstPad = (await getState()).decks.find((deck: any) => deck.name === "Cues").controls[0];
    const noMidi = await sendJson("/api/trigger", { deckId: "d_cues", controlId: firstPad.id });
    expect(noMidi.status).toBe(409);
    expect(noMidi.body.error).toContain("loopMIDI");

    const beforeMidi = await getState();
    const synth = beforeMidi.midi.ports.find((item: any) => /wavetable/i.test(item.name));
    if (!synth) {
      // A machine with no Windows MIDI synth can still verify layout and validation above.
      return;
    }

    // Use the Windows synth as a real output device. CC 7 at 0 silences the test channel
    // so the Note On test does not make a loud sound. Channel 16 keeps it away from drums.
    const testDecks = [
      {
        id: "d_test",
        name: "MIDI test",
        controls: [
          { id: "c_pad", type: "pad", label: "Test pad", midi: 60, value: 0 },
          { id: "c_vol", type: "fader", label: "Volume", midi: 7, value: 0 },
        ],
      },
    ];
    const configured = await sendJson(
      "/api/config",
      { decks: testDecks, portName: synth.name, channel: 16 },
      "PUT",
    );
    expect(configured.status).toBe(200);
    expect(configured.body.state.midi.connected).toBe(true);
    expect(configured.body.state.midi.channel).toBe(16);

    const socket = await connectSocket();
    try {
      // Fader changes are broadcast to every connected screen.
      socket.ws.send(JSON.stringify({ type: "fader", deckId: "d_test", controlId: "c_vol", value: 50, requestId: "f1" }));
      const firstFader = await socket.waitFor(
        (message) => message.type === "fader" && message.controlId === "c_vol" && message.value === 50,
      );
      expect(firstFader.value).toBe(50);

      socket.ws.send(JSON.stringify({ type: "fader", deckId: "d_test", controlId: "c_vol", value: 80, requestId: "f2" }));
      const secondFader = await socket.waitFor(
        (message) => message.type === "fader" && message.controlId === "c_vol" && message.value === 80,
      );
      expect(secondFader.value).toBe(80);

      // Turn the synth channel volume down to 0 so the test note is silent.
      socket.ws.send(JSON.stringify({ type: "fader", deckId: "d_test", controlId: "c_vol", value: 0, requestId: "f3" }));
      const muted = await socket.waitFor(
        (message) => message.type === "fader" && message.controlId === "c_vol" && message.value === 0,
      );
      expect(muted.value).toBe(0);

      // A pad trigger goes over WebSocket and the server broadcasts the new live state.
      socket.ws.send(JSON.stringify({ type: "trigger", deckId: "d_test", controlId: "c_pad", requestId: "t1" }));
      const triggered = await socket.waitFor(
        (message) => message.type === "state" && message.state.activePads?.d_test === "c_pad",
      );
      expect(triggered.state.lastTrigger.controlId).toBe("c_pad");
      expect(triggered.state.midi.channel).toBe(16);

      // The server confirms the trigger directly so the phone does not wait for a state frame.
      const ack = await socket.waitFor((message) => message.type === "ack" && message.requestId === "t1");
      expect(ack.requestId).toBe("t1");

      // Every screen is told which layout the fired pad belongs to.
      const focus = await socket.waitFor((message) => message.type === "focus" && message.deckId === "d_test");
      expect(focus.deckIds).toEqual(["d_test"]);
      expect(focus.controlId).toBe("c_pad");

      // Put the synth channel volume back to its normal level after the note.
      socket.ws.send(JSON.stringify({ type: "fader", deckId: "d_test", controlId: "c_vol", value: 100, requestId: "f4" }));
      const restored = await socket.waitFor(
        (message) => message.type === "fader" && message.controlId === "c_vol" && message.value === 100,
      );
      expect(restored.value).toBe(100);

      // Sending a fader to the pad handler, or a pad to the fader handler, returns a clear error.
      socket.ws.send(JSON.stringify({ type: "trigger", deckId: "d_test", controlId: "c_vol", requestId: "t2" }));
      const wrongType = await socket.waitFor((message) => message.type === "error" && message.requestId === "t2");
      expect(wrongType.error).toContain("fader");

      socket.ws.send(JSON.stringify({ type: "fader", deckId: "d_test", controlId: "c_pad", value: 10, requestId: "f5" }));
      const wrongFader = await socket.waitFor((message) => message.type === "error" && message.requestId === "f5");
      expect(wrongFader.error).toContain("pad");

      // Fader positions are persisted, with a short debounce, to config.json.
      await Bun.sleep(500);
      const saved = JSON.parse(readFileSync(path.join(tempDir, "config.json"), "utf8"));
      expect(saved.decks[0].controls.find((control: any) => control.id === "c_vol").value).toBe(100);
      expect(saved.portName).toBe(synth.name);
      expect(saved.channel).toBe(16);
      expect(saved.target).toBe("resolume");
    } finally {
      socket.ws.close();
    }
  });

  test("sends one control to several OSC apps for a macro", async () => {
    const makeSocket = async () => {
      const socket = dgram.createSocket("udp4");
      const received: Buffer[] = [];
      socket.on("message", (message) => received.push(Buffer.from(message)));
      await new Promise<void>((resolve, reject) => {
        socket.once("error", reject);
        socket.bind(0, "127.0.0.1", () => resolve());
      });
      const bound = socket.address();
      return { socket, received, port: typeof bound === "object" ? bound.port : 0 };
    };
    const readAddress = (message: Buffer) => {
      const end = message.indexOf(0);
      return message.toString("utf8", 0, end);
    };
    const mainSocket = await makeSocket();
    const extraSocket = await makeSocket();
    try {
      const configured = await sendJson(
        "/api/config",
        {
          protocol: "osc",
          oscHost: "127.0.0.1",
          oscPort: mainSocket.port,
          destinations: [{ id: "o_video", name: "Video PC", host: "127.0.0.1", port: extraSocket.port }],
          decks: [
            {
              id: "d_macro",
              name: "Macro",
              controls: [
                {
                  id: "c_macro",
                  type: "fader",
                  label: "Go",
                  midi: 7,
                  value: 0,
                  messages: [
                    { address: "/main/level", type: "f", min: 0, max: 1 },
                    { address: "/video/opacity", type: "f", min: 0, max: 100, destination: "o_video" },
                  ],
                },
              ],
            },
          ],
        },
        "PUT",
      );
      expect(configured.status).toBe(200);
      expect(configured.body.state.destinations).toHaveLength(1);

      const cc = await sendJson("/api/cc", { deckId: "d_macro", controlId: "c_macro", value: 127 });
      expect(cc.status).toBe(200);
      const deadline = Date.now() + 3000;
      while ((mainSocket.received.length < 1 || extraSocket.received.length < 1) && Date.now() < deadline) {
        await Bun.sleep(15);
      }
      expect(mainSocket.received.map(readAddress)).toEqual(["/main/level"]);
      expect(extraSocket.received.map(readAddress)).toEqual(["/video/opacity"]);

      const bad = await sendJson("/api/config", { destinations: [{ name: "Bad", host: "", port: 8010 }] }, "PUT");
      expect(bad.status).toBe(400);
    } finally {
      mainSocket.socket.close();
      extraSocket.socket.close();
    }
  });

  test("sends OSC to the configured host and port", async () => {
    const socket = dgram.createSocket("udp4");
    const received: Buffer[] = [];
    socket.on("message", (message) => received.push(Buffer.from(message)));
    await new Promise<void>((resolve, reject) => {
      socket.once("error", reject);
      socket.bind(0, "127.0.0.1", () => resolve());
    });
    const bound = socket.address();
    const oscPort = typeof bound === "object" ? bound.port : 0;

    const waitForMessage = async (count: number) => {
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        if (received.length >= count) return received[count - 1];
        await Bun.sleep(20);
      }
      throw new Error("Timed out waiting for an OSC message.");
    };

    const decode = (message: Buffer) => {
      let offset = 0;
      const readString = () => {
        const end = message.indexOf(0, offset);
        const value = message.toString("utf8", offset, end);
        offset = Math.ceil((end + 1) / 4) * 4;
        return value;
      };
      const oscAddress = readString();
      const type = readString();
      const value = type === ",f" ? message.readFloatBE(offset) : message.readInt32BE(offset);
      return { address: oscAddress, type, value };
    };

    try {
      const configured = await sendJson(
        "/api/config",
        {
          protocol: "osc",
          oscHost: "127.0.0.1",
          oscPort,
          decks: [
            {
              id: "d_osc",
              name: "OSC test",
              controls: [
                { id: "c_pad", type: "pad", label: "Cue", midi: 36, value: 0 },
                { id: "c_fader", type: "fader", label: "Opacity", midi: 7, value: 64 },
              ],
            },
          ],
        },
        "PUT",
      );
      expect(configured.status).toBe(200);
      expect(configured.body.state.protocol).toBe("osc");
      expect(configured.body.state.osc.port).toBe(oscPort);

      const pad = await sendJson("/api/trigger", { deckId: "d_osc", controlId: "c_pad" });
      expect(pad.status).toBe(200);
      const padMessage = decode(await waitForMessage(1));
      expect(padMessage.address).toBe("/voidctrl/cue/1");
      expect(padMessage.type).toBe(",i");
      expect(padMessage.value).toBe(1);

      // Pads latch: releasing the button sends no 0 message.
      await Bun.sleep(150);
      expect(received).toHaveLength(1);

      const fader = await sendJson("/api/cc", { deckId: "d_osc", controlId: "c_fader", value: 64 });
      expect(fader.status).toBe(200);
      const faderMessage = decode(await waitForMessage(2));
      expect(faderMessage.address).toBe("/voidctrl/fader/1");
      expect(faderMessage.type).toBe(",f");
      expect(faderMessage.value).toBeCloseTo(64 / 127, 4);

      const tap = await sendJson("/api/taptempo", { value: 0.128 });
      expect(tap.status).toBe(200);
      const tapMessage = decode(await waitForMessage(3));
      expect(tapMessage.address).toBe("/voidctrl/taptempo");
      expect(tapMessage.type).toBe(",f");
      expect(tapMessage.value).toBeCloseTo(0.128, 4);

      const badTap = await sendJson("/api/taptempo", { value: 2 });
      expect(badTap.status).toBe(400);
      await Bun.sleep(150);
      expect(received).toHaveLength(3);
    } finally {
      socket.close();
    }
  });

  test("fires the pads chosen for each scene", async () => {
    const socket = dgram.createSocket("udp4");
    const received: Buffer[] = [];
    socket.on("message", (message) => received.push(Buffer.from(message)));
    await new Promise<void>((resolve, reject) => {
      socket.once("error", reject);
      socket.bind(0, "127.0.0.1", () => resolve());
    });
    const bound = socket.address();
    const oscPort = typeof bound === "object" ? bound.port : 0;

    const decode = (message: Buffer) => {
      let offset = 0;
      const readString = () => {
        const end = message.indexOf(0, offset);
        const value = message.toString("utf8", offset, end);
        offset = Math.ceil((end + 1) / 4) * 4;
        return value;
      };
      const oscAddress = readString();
      const type = readString();
      const value = message.readInt32BE(offset);
      return { address: oscAddress, type, value };
    };

    try {
      // 12 pads in three rows of four. Scene 1 fires pads 1, 5, and 9;
      // Scene 2 fires pads 2, 6, and 10.
      const controls = Array.from({ length: 12 }, (_, index) => ({
        id: `c_${index + 1}`,
        type: "pad",
        label: `Cue ${index + 1}`,
        midi: 36 + index,
        value: 0,
      }));
      const decks = [{ id: "d_scene", name: "Cue table", controls }];

      const configured = await sendJson(
        "/api/config",
        {
          protocol: "osc",
          oscHost: "127.0.0.1",
          oscPort,
          decks,
          scenes: [
            { id: "s_one", name: "Scene 1", padIds: ["c_1", "c_5", "c_9"] },
            { id: "s_two", name: "Scene 2", padIds: ["c_2", "c_6", "c_10"] },
          ],
        },
        "PUT",
      );
      expect(configured.status).toBe(200);
      expect(configured.body.state.scenes).toHaveLength(2);
      expect(configured.body.state.scenes[0].padIds).toEqual(["c_1", "c_5", "c_9"]);

      // Scenes need real pads. Empty scenes and unknown pads are rejected.
      const emptyScene = await sendJson(
        "/api/config",
        { decks, scenes: [{ id: "s_bad", name: "Empty", padIds: [] }] },
        "PUT",
      );
      expect(emptyScene.status).toBe(409);
      expect(emptyScene.body.error).toContain("needs at least one pad");
      const ghostPad = await sendJson(
        "/api/config",
        { decks, scenes: [{ id: "s_bad", name: "Ghost", padIds: ["c_missing"] }] },
        "PUT",
      );
      expect(ghostPad.status).toBe(409);
      expect(ghostPad.body.error).toContain("does not exist");

      // Restore both scenes after the rejected saves.
      const restored = await sendJson(
        "/api/config",
        {
          decks,
          scenes: [
            { id: "s_one", name: "Scene 1", padIds: ["c_1", "c_5", "c_9"] },
            { id: "s_two", name: "Scene 2", padIds: ["c_2", "c_6", "c_10"] },
          ],
        },
        "PUT",
      );
      expect(restored.status).toBe(200);

      const watcher = await connectSocket();
      const first = await sendJson("/api/scene", { sceneId: "s_one" });
      expect(first.status).toBe(200);
      const focus = await watcher.waitFor((message) => message.type === "focus" && message.deckId === "d_scene");
      expect(focus.deckIds).toEqual(["d_scene"]);
      watcher.ws.close();
      const deadline = Date.now() + 3000;
      while (received.length < 3 && Date.now() < deadline) await Bun.sleep(20);
      expect(received.map(decode)).toEqual([
        { address: "/voidctrl/cue/1", type: ",i", value: 1 },
        { address: "/voidctrl/cue/5", type: ",i", value: 1 },
        { address: "/voidctrl/cue/9", type: ",i", value: 1 },
      ]);
      expect(first.body.state.activePads.d_scene).toBe("c_9");
      expect(first.body.state.lastTrigger.controlId).toBe("c_9");

      const second = await sendJson("/api/scene", { sceneId: "s_two" });
      expect(second.status).toBe(200);
      while (received.length < 6 && Date.now() < deadline) await Bun.sleep(20);
      expect(received.slice(3).map(decode)).toEqual([
        { address: "/voidctrl/cue/2", type: ",i", value: 1 },
        { address: "/voidctrl/cue/6", type: ",i", value: 1 },
        { address: "/voidctrl/cue/10", type: ",i", value: 1 },
      ]);

      const unknownScene = await sendJson("/api/scene", { sceneId: "s_missing" });
      expect(unknownScene.status).toBe(404);
    } finally {
      socket.close();
    }
  });

  test("fires saved slider values with a scene and skips locked sliders", async () => {
    const socket = dgram.createSocket("udp4");
    const received: Buffer[] = [];
    socket.on("message", (message) => received.push(Buffer.from(message)));
    await new Promise<void>((resolve, reject) => {
      socket.once("error", reject);
      socket.bind(0, "127.0.0.1", () => resolve());
    });
    const bound = socket.address();
    const oscPort = typeof bound === "object" ? bound.port : 0;

    const decode = (message: Buffer) => {
      let offset = 0;
      const readString = () => {
        const end = message.indexOf(0, offset);
        const value = message.toString("utf8", offset, end);
        offset = Math.ceil((end + 1) / 4) * 4;
        return value;
      };
      const oscAddress = readString();
      const type = readString();
      const value = type === ",f" ? message.readFloatBE(offset) : message.readInt32BE(offset);
      return { address: oscAddress, type, value };
    };

    try {
      const decks = [
        {
          id: "d_sl",
          name: "Sliders",
          controls: [
            { id: "c_pad", type: "pad", label: "Cue 1", midi: 36, value: 0 },
            { id: "c_f1", type: "fader", label: "Dimmer", midi: 1, value: 100 },
            { id: "c_f2", type: "fader", label: "Speed", midi: 2, value: 20, locked: true },
          ],
        },
      ];
      const saved = await sendJson(
        "/api/config",
        {
          protocol: "osc",
          oscHost: "127.0.0.1",
          oscPort,
          decks,
          scenes: [
            {
              id: "s_look",
              name: "Look",
              padIds: ["c_pad"],
              sliders: [
                { deckId: "d_sl", controlId: "c_f1", value: 64 },
                { deckId: "d_sl", controlId: "c_f2", value: 120 },
              ],
            },
            {
              id: "s_only",
              name: "Sliders only",
              padIds: [],
              sliders: [{ deckId: "d_sl", controlId: "c_f1", value: 0 }],
            },
          ],
        },
        "PUT",
      );
      expect(saved.status).toBe(200);
      expect(saved.body.state.scenes[0].sliders).toEqual([
        { deckId: "d_sl", controlId: "c_f1", value: 64 },
        { deckId: "d_sl", controlId: "c_f2", value: 120 },
      ]);
      expect(saved.body.state.scenes[1].padIds).toEqual([]);

      // A scene may not save a value on a control that is not a slider.
      const badSlider = await sendJson(
        "/api/config",
        {
          decks,
          scenes: [
            {
              id: "s_bad",
              name: "Bad",
              padIds: [],
              sliders: [{ deckId: "d_sl", controlId: "c_pad", value: 10 }],
            },
          ],
        },
        "PUT",
      );
      expect(badSlider.status).toBe(409);
      expect(badSlider.body.error).toContain("slider that does not exist");

      // Restore the two good scenes after the rejected save.
      const restored = await sendJson(
        "/api/config",
        {
          scenes: [
            {
              id: "s_look",
              name: "Look",
              padIds: ["c_pad"],
              sliders: [
                { deckId: "d_sl", controlId: "c_f1", value: 64 },
                { deckId: "d_sl", controlId: "c_f2", value: 120 },
              ],
            },
            {
              id: "s_only",
              name: "Sliders only",
              padIds: [],
              sliders: [{ deckId: "d_sl", controlId: "c_f1", value: 0 }],
            },
          ],
        },
        "PUT",
      );
      expect(restored.status).toBe(200);

      const fired = await sendJson("/api/scene", { sceneId: "s_look" });
      expect(fired.status).toBe(200);
      const deadline = Date.now() + 3000;
      while (received.length < 2 && Date.now() < deadline) await Bun.sleep(20);
      const messages = received.map(decode);
      expect(messages[0]).toEqual({ address: "/voidctrl/cue/1", type: ",i", value: 1 });
      expect(messages[1].address).toBe("/voidctrl/fader/1");
      expect(messages[1].type).toBe(",f");
      expect(messages[1].value).toBeCloseTo(64 / 127, 4);
      const deckAfter = fired.body.state.decks.find((deck: any) => deck.id === "d_sl");
      expect(deckAfter.controls.find((control: any) => control.id === "c_f1").value).toBe(64);
      // The locked slider keeps its value, so the scene does not send it.
      expect(deckAfter.controls.find((control: any) => control.id === "c_f2").value).toBe(20);
      expect(messages.some((message) => message.address === "/voidctrl/fader/2")).toBe(false);

      received.length = 0;
      const only = await sendJson("/api/scene", { sceneId: "s_only" });
      expect(only.status).toBe(200);
      while (received.length < 1 && Date.now() < deadline) await Bun.sleep(20);
      const onlyMessages = received.map(decode);
      expect(onlyMessages).toEqual([{ address: "/voidctrl/fader/1", type: ",f", value: 0 }]);
      expect(
        only.body.state.decks
          .find((deck: any) => deck.id === "d_sl")
          .controls.find((control: any) => control.id === "c_f1").value,
      ).toBe(0);
    } finally {
      socket.close();
    }
  });

  test("choosing MadMapper adds the 16-pad, 4-knob layout once", async () => {
    const before = await getState();
    expect(before.decks.some((deck: any) => deck.template === "madmapper")).toBe(false);

    const switched = await sendJson("/api/config", { target: "madmapper" }, "PUT");
    expect(switched.status).toBe(200);
    const mmDecks = switched.body.state.decks.filter((deck: any) => deck.template === "madmapper");
    expect(mmDecks).toHaveLength(1);
    const mmDeck = mmDecks[0];
    expect(mmDeck.name).toBe("MadMapper");
    expect(mmDeck.gridCols).toBeUndefined();
    expect(mmDeck.controls).toHaveLength(20);
    const pads = mmDeck.controls.filter((control: any) => control.type === "pad");
    const faders = mmDeck.controls.filter((control: any) => control.type === "fader");
    expect(pads).toHaveLength(16);
    expect(faders).toHaveLength(4);
    expect(pads[0].label).toBe("Cue 1");
    expect(pads[15].label).toBe("Cue 16");
    expect(faders.map((control: any) => control.label)).toEqual(["Knob 1", "Knob 2", "Knob 3", "Knob 4"]);

    // Choosing MadMapper again does not add a second copy.
    const again = await sendJson("/api/config", { target: "madmapper" }, "PUT");
    expect(again.status).toBe(200);
    expect(again.body.state.decks.filter((deck: any) => deck.template === "madmapper")).toHaveLength(1);
  });

  test("sends knob, XY, toggle, colour, and custom multi-message OSC controls", async () => {
    const socket = dgram.createSocket("udp4");
    const received: Buffer[] = [];
    socket.on("message", (message) => received.push(Buffer.from(message)));
    await new Promise<void>((resolve, reject) => {
      socket.once("error", reject);
      socket.bind(0, "127.0.0.1", () => resolve());
    });
    const bound = socket.address();
    const oscPort = typeof bound === "object" ? bound.port : 0;

    const decode = (message: Buffer) => {
      let offset = 0;
      const readString = () => {
        const end = message.indexOf(0, offset);
        const value = message.toString("utf8", offset, end);
        offset = Math.ceil((end + 1) / 4) * 4;
        return value;
      };
      const address = readString();
      const type = readString();
      const value = type.includes("i") ? message.readInt32BE(offset) : message.readFloatBE(offset);
      return { address, type, value };
    };
    const waitFor = async (count: number) => {
      const deadline = Date.now() + 3000;
      while (received.length < count && Date.now() < deadline) await Bun.sleep(15);
      return received.map(decode);
    };

    try {
      const controls = [
        {
          id: "c_knob",
          type: "knob",
          label: "Speed",
          midi: 20,
          value: 100,
          messages: [
            { address: "/show/speed", type: "f", min: 0, max: 2 },
            { address: "/show/speed_int", type: "i", min: 0, max: 100 },
          ],
        },
        {
          id: "c_xy",
          type: "xy",
          label: "Pan tilt",
          midi: null,
          value: 64,
          value2: 32,
          messages: [
            { address: "/move/pan", type: "f", min: -1, max: 1 },
            { address: "/move/tilt", type: "f", min: -1, max: 1 },
          ],
        },
        { id: "c_toggle", type: "toggle", label: "Blackout", midi: 60, value: 0 },
        { id: "c_color", type: "color", label: "Wash", midi: null, rgb: [255, 0, 0], colorMode: "rgb" },
      ];
      const configured = await sendJson(
        "/api/config",
        { protocol: "osc", oscHost: "127.0.0.1", oscPort, decks: [{ id: "d_new", name: "New controls", controls }] },
        "PUT",
      );
      expect(configured.status).toBe(200);

      // A knob sends every custom message, each scaled to its own range and type.
      const knob = await sendJson("/api/cc", { deckId: "d_new", controlId: "c_knob", value: 127 });
      expect(knob.status).toBe(200);
      expect(await waitFor(2)).toEqual([
        { address: "/show/speed", type: ",f", value: 2 },
        { address: "/show/speed_int", type: ",i", value: 100 },
      ]);

      // An XY pad sends X and Y to its own addresses.
      const xy = await sendJson("/api/xy", { deckId: "d_new", controlId: "c_xy", x: 64, y: 32 });
      expect(xy.status).toBe(200);
      const xyMessages = (await waitFor(4)).slice(2);
      expect(xyMessages[0].address).toBe("/move/pan");
      expect(xyMessages[0].value).toBeCloseTo(-1 + (64 / 127) * 2, 4);
      expect(xyMessages[1].address).toBe("/move/tilt");
      expect(xyMessages[1].value).toBeCloseTo(-1 + (32 / 127) * 2, 4);

      // A toggle sends 1 when on and 0 when off.
      const toggleOn = await sendJson("/api/trigger", { deckId: "d_new", controlId: "c_toggle" });
      expect(toggleOn.status).toBe(200);
      expect(toggleOn.body.state.decks[0].controls[2].value).toBe(127);
      const toggleOff = await sendJson("/api/trigger", { deckId: "d_new", controlId: "c_toggle" });
      expect(toggleOff.body.state.decks[0].controls[2].value).toBe(0);
      expect((await waitFor(6)).slice(4)).toEqual([
        { address: "/voidctrl/toggle/1", type: ",i", value: 1 },
        { address: "/voidctrl/toggle/1", type: ",i", value: 0 },
      ]);

      // A colour picker sends one message per RGB channel.
      const color = await sendJson("/api/color", { deckId: "d_new", controlId: "c_color", rgb: [255, 128, 0] });
      expect(color.status).toBe(200);
      const colorMessages = (await waitFor(9)).slice(6);
      expect(colorMessages.map((message) => message.address)).toEqual([
        "/voidctrl/color/1/r",
        "/voidctrl/color/1/g",
        "/voidctrl/color/1/b",
      ]);
      expect(colorMessages[0].value).toBeCloseTo(1, 4);
      expect(colorMessages[1].value).toBeCloseTo(128 / 255, 4);
      expect(colorMessages[2].value).toBeCloseTo(0, 4);

      // Invalid custom messages are rejected and nothing is saved.
      const badAddress = await sendJson(
        "/api/config",
        {
          decks: [
            {
              id: "d_bad",
              name: "Bad",
              controls: [
                { id: "c1", type: "knob", label: "Bad", midi: 30, value: 0, messages: [{ address: "no-slash", type: "f", min: 0, max: 1 }] },
              ],
            },
          ],
        },
        "PUT",
      );
      expect(badAddress.status).toBe(409);
      expect(badAddress.body.error).toContain("OSC message");
      const badXy = await sendJson(
        "/api/config",
        {
          decks: [
            {
              id: "d_bad",
              name: "Bad",
              controls: [
                { id: "c1", type: "xy", label: "Bad", midi: null, value: 64, messages: [{ address: "/only/x", type: "f", min: 0, max: 1 }] },
              ],
            },
          ],
        },
        "PUT",
      );
      expect(badXy.status).toBe(409);

      // XY pads and colours need OSC.
      const midiMode = await sendJson("/api/config", { protocol: "midi" }, "PUT");
      expect(midiMode.status).toBe(200);
      const xyInMidi = await sendJson("/api/xy", { deckId: "d_new", controlId: "c_xy", x: 10, y: 10 });
      expect(xyInMidi.status).toBe(409);
    } finally {
      socket.close();
    }
  });

  test("uses port 7000 for Resolume OSC and 8010 for MadMapper OSC", async () => {
    await sendJson("/api/config", { target: "other", oscPort: 8010 }, "PUT");
    const resolume = await sendJson("/api/config", { target: "resolume", protocol: "osc" }, "PUT");
    expect(resolume.status).toBe(200);
    expect(resolume.body.state.osc.port).toBe(7000);

    const madmapper = await sendJson("/api/config", { target: "madmapper", protocol: "osc" }, "PUT");
    expect(madmapper.status).toBe(200);
    expect(madmapper.body.state.osc.port).toBe(8010);

    // A custom port is kept when the target changes.
    const custom = await sendJson("/api/config", { oscPort: 9100, target: "resolume" }, "PUT");
    expect(custom.status).toBe(200);
    expect(custom.body.state.osc.port).toBe(9100);
  });

  test("rejects unknown API paths and static path traversal", async () => {
    const missingApi = await fetch(`${base}/api/nope`);
    expect(missingApi.status).toBe(404);
    const traversal = await fetch(`${base}/..%2f..%2fpackage.json`);
    expect(traversal.status).toBe(404);
  });

  test("keeps a saved 20-control MadMapper deck when the server restarts", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "voidctrl-madmapper-"));
    const probePort = await findFreePort();
    const seeded = defaultConfig();
    const created = createDeckFromTemplate("madmapper", "MadMapper", seeded.decks);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    created.deck.controls[0].id = "c_keep_me";
    created.deck.controls[0].size = "custom";
    created.deck.controls[0].width = 180;
    created.deck.controls[0].height = 140;
    created.deck.controls[0].x = 44;
    created.deck.controls[0].y = 88;
    writeFileSync(
      path.join(dir, "config.json"),
      JSON.stringify({
        ...seeded,
        target: "madmapper",
        protocol: "osc",
        oscPort: 8010,
        decks: [...seeded.decks, created.deck],
      }),
    );
    const proc = Bun.spawn(
      [
        process.execPath,
        "run",
        path.join(root, "src", "server.ts"),
        "--no-open",
        "--host",
        "127.0.0.1",
        "--port",
        String(probePort),
      ],
      {
        cwd: root,
        env: { ...process.env, VOIDCTRL_DATA_DIR: dir, VOIDCTRL_DMX: "off" },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    try {
      let state: any = null;
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        try {
          const response = await fetch(`http://127.0.0.1:${probePort}/api/state`);
          if (response.ok) {
            state = ((await response.json()) as any).state;
            break;
          }
        } catch {
          // Not ready yet.
        }
        await Bun.sleep(80);
      }
      expect(state).not.toBeNull();
      const mm = state.decks.find((deck: any) => deck.template === "madmapper");
      expect(mm.id).toBe(created.deck.id);
      expect(mm.controls).toHaveLength(20);
      expect(mm.controls[0].id).toBe("c_keep_me");
      expect(mm.controls[0].width).toBe(180);
      expect(mm.controls[0].x).toBe(44);
      expect(mm.controls[0].y).toBe(88);
    } finally {
      proc.kill();
      await proc.exited;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("keeps a locked slider at its value and rejects changes until it is unlocked", async () => {
    const before = await getState();
    let decks = structuredClone(before.decks);
    let deck = decks.find((item: any) => item.controls.some((control: any) => control.type === "fader"));
    if (!deck) {
      const created = await sendJson("/api/layouts", { template: "faders8", name: "Lock test" });
      expect(created.status).toBe(200);
      decks = structuredClone(created.body.state.decks);
      deck = decks.find((item: any) => item.id === created.body.deckId);
    }
    const control = deck.controls.find((item: any) => item.type === "fader");
    const startValue = control.value;
    control.locked = true;
    const locked = await sendJson("/api/config", { decks }, "PUT");
    expect(locked.status).toBe(200);
    const saved = locked.body.state.decks
      .find((item: any) => item.id === deck.id)
      .controls.find((item: any) => item.id === control.id);
    expect(saved.locked).toBe(true);
    expect(saved.value).toBe(startValue);

    // A locked slider refuses a new value, whatever the output protocol is.
    const blocked = await sendJson("/api/cc", {
      deckId: deck.id,
      controlId: control.id,
      value: (startValue + 1) % 128,
    });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toContain("is locked");
    const afterBlocked = await getState();
    const unchanged = afterBlocked.decks
      .find((item: any) => item.id === deck.id)
      .controls.find((item: any) => item.id === control.id);
    expect(unchanged.value).toBe(startValue);

    // Unlocking makes the slider writable again.
    delete saved.locked;
    const unlocked = await sendJson("/api/config", { decks: locked.body.state.decks }, "PUT");
    expect(unlocked.status).toBe(200);
    const unlockedControl = unlocked.body.state.decks
      .find((item: any) => item.id === deck.id)
      .controls.find((item: any) => item.id === control.id);
    expect(unlockedControl.locked).toBeUndefined();
    const retry = await sendJson("/api/cc", {
      deckId: deck.id,
      controlId: control.id,
      value: (startValue + 1) % 128,
    });
    expect(retry.body.error || "").not.toContain("is locked");
  });

  test("has the DMX feature on by default", async () => {
    const state = await getState();
    expect(state.features.dmx).toBe(true);
    expect((await fetch(`${base}/dmx`)).status).toBe(200);
    expect((await fetch(`${base}/api/dmx/state`)).status).toBe(200);
  });

  test("saves, lists, opens, and deletes named projects", async () => {
    const saved = await sendJson("/api/projects/save", { name: "Show A" });
    expect(saved.status).toBe(200);
    expect(saved.body.projects.some((item: any) => item.name === "Show A")).toBe(true);

    const badName = await sendJson("/api/projects/save", { name: "../evil" });
    expect(badName.status).toBe(400);

    // Change the setup, then open the project to get the saved setup back.
    const changed = await sendJson(
      "/api/config",
      {
        target: "other",
        oscHost: "192.168.1.50",
        oscPort: 9100,
        decks: [
          { id: "d_tmp", name: "Temp", controls: [{ id: "c_tmp", type: "pad", label: "Temp pad", midi: 60, value: 0 }] },
        ],
      },
      "PUT",
    );
    expect(changed.status).toBe(200);

    const list = (await (await fetch(`${base}/api/projects`)).json()) as any;
    expect(list.ok).toBe(true);
    expect(list.projects.some((item: any) => item.name === "Show A")).toBe(true);

    const opened = await sendJson("/api/projects/open", { name: "show a" });
    expect(opened.status).toBe(200);
    const project = opened.body.project;
    expect(project.app).toBe("voidctrl");
    expect(project.decks.some((deck: any) => deck.id === "d_tmp")).toBe(false);

    // The client loads a project by sending its setup back to /api/config.
    const restored = await sendJson(
      "/api/config",
      {
        target: project.target,
        oscHost: project.oscHost,
        oscPort: project.oscPort,
        decks: project.decks,
        scenes: project.scenes,
        destinations: project.destinations,
      },
      "PUT",
    );
    expect(restored.status).toBe(200);
    expect(restored.body.state.decks.some((deck: any) => deck.id === "d_tmp")).toBe(false);

    const missing = await sendJson("/api/projects/open", { name: "No such show" });
    expect(missing.status).toBe(404);

    const deleted = await sendJson("/api/projects/delete", { name: "Show A" });
    expect(deleted.status).toBe(200);
    expect(deleted.body.projects.some((item: any) => item.name === "Show A")).toBe(false);
  });
});

describe("update settings", () => {
  test("saves the update link, reports status, and refuses updates from source", async () => {
    const initial = (await (await fetch(`${base}/api/update/status`)).json()) as any;
    expect(initial.ok).toBe(true);
    expect(initial.packaged).toBe(false);
    expect(initial.version).toBe(APP_VERSION);
    expect(typeof initial.build).toBe("string");
    expect(initial.updateUrl).toBe(DEFAULT_UPDATE_URL);

    const bad = await sendJson("/api/config", { updateUrl: "ftp://example.com/VoidCTRL.exe" }, "PUT");
    expect(bad.status).toBe(400);
    expect(bad.body.error).toContain("https://");

    const good = await sendJson("/api/config", { updateUrl: "https://example.com/VoidCTRL.exe" }, "PUT");
    expect(good.status).toBe(200);
    const saved = (await (await fetch(`${base}/api/update/status`)).json()) as any;
    expect(saved.updateUrl).toBe("https://example.com/VoidCTRL.exe");

    // The link is kept with the other settings, so an update does not reset it.
    const stored = JSON.parse(readFileSync(path.join(tempDir, "config.json"), "utf8"));
    expect(stored.updateUrl).toBe("https://example.com/VoidCTRL.exe");

    const reset = await sendJson("/api/config", { updateUrl: "" }, "PUT");
    expect(reset.status).toBe(200);
    expect(((await (await fetch(`${base}/api/update/status`)).json()) as any).updateUrl).toBe(DEFAULT_UPDATE_URL);

    // A server started from source cannot replace itself.
    const install = await sendJson("/api/update/install", { source: "link" });
    expect(install.status).toBe(400);
    expect(install.body.error).toContain("desktop app");
  });
});

describe("DMX feature switch", () => {
  test("reads the off values and the --no-dmx flag", () => {
    expect(dmxFeatureEnabled([], {})).toBe(true);
    expect(dmxFeatureEnabled([], { VOIDCTRL_DMX: "on" })).toBe(true);
    expect(dmxFeatureEnabled(["--no-dmx"], {})).toBe(false);
    expect(dmxFeatureEnabled([], { VOIDCTRL_DMX: "off" })).toBe(false);
    expect(dmxFeatureEnabled([], { VOIDCTRL_DMX: " OFF " })).toBe(false);
  });

  test("turns off the DMX page, API, and engine together", async () => {
    const offDir = mkdtempSync(path.join(tmpdir(), "voidctrl-dmx-off-"));
    const offPort = await findFreePort();
    const offBase = `http://127.0.0.1:${offPort}`;
    const proc = Bun.spawn(
      [
        process.execPath,
        "run",
        path.join(root, "src", "server.ts"),
        "--no-open",
        "--host",
        "127.0.0.1",
        "--port",
        String(offPort),
      ],
      {
        cwd: root,
        env: { ...process.env, VOIDCTRL_DATA_DIR: offDir, VOIDCTRL_DMX: "off" },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    try {
      const deadline = Date.now() + 10_000;
      let ready = false;
      while (Date.now() < deadline) {
        try {
          if ((await fetch(`${offBase}/api/state`)).ok) {
            ready = true;
            break;
          }
        } catch {
          // Not ready yet.
        }
        await Bun.sleep(80);
      }
      expect(ready).toBe(true);

      const stateBody = (await (await fetch(`${offBase}/api/state`)).json()) as any;
      expect(stateBody.state.features.dmx).toBe(false);

      // The DMX page shows the off page on every spelling, and its files are blocked.
      for (const pathname of ["/dmx", "/dmx/", "/dmx.html", "/DMX"]) {
        const page = await fetch(`${offBase}${pathname}`);
        expect(page.status).toBe(403);
        expect(await page.text()).toContain("DMX feature turned off");
      }
      for (const pathname of ["/dmx.css", "/dmx.js"]) {
        expect((await fetch(`${offBase}${pathname}`)).status).toBe(404);
      }

      // The DMX API does not exist while the switch is off.
      expect((await fetch(`${offBase}/api/dmx/state`)).status).toBe(404);
      expect((await fetch(`${offBase}/api/dmx/library`)).status).toBe(404);
      const action = await fetch(`${offBase}/api/dmx/action`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "setOutput", enabled: true }),
      });
      expect(action.status).toBe(404);

      // The MIDI controller still works, but the socket sends no DMX messages.
      const ws = new WebSocket(`${offBase.replace(/^http/, "ws")}/ws`);
      const received: any[] = [];
      ws.onmessage = (event) => received.push(JSON.parse(String(event.data)));
      await new Promise<void>((resolve, reject) => {
        ws.onopen = () => resolve();
        ws.onerror = () => reject(new Error("WebSocket failed to open."));
      });
      await Bun.sleep(300);
      expect(received.some((message) => message.type === "dmx" || message.type === "dmx-status")).toBe(false);
      expect(received.some((message) => message.type === "state")).toBe(true);
      ws.close();

      // Art-Net did not start: the saved output setting stays off.
      const saved = JSON.parse(readFileSync(path.join(offDir, "dmx.json"), "utf8"));
      expect(saved.output.enabled).toBe(false);
    } finally {
      proc.kill();
      await proc.exited;
      rmSync(offDir, { recursive: true, force: true });
    }
  });
});
