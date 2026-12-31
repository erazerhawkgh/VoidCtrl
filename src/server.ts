import dgram from "node:dgram";
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { hostname, networkInterfaces } from "node:os";
import path from "node:path";
import type { FileSink, ServerWebSocket } from "bun";
import QRCode from "qrcode";
import { authorizeRequest, type Auth } from "./auth.ts";
import {
  createDeckFromTemplate,
  DEFAULT_OSC_PORTS,
  defaultConfig,
  defaultOscPort,
  formatCode,
  isLoopbackPortName,
  isTargetId,
  isTemplateId,
  LAYOUT_TEMPLATES,
  MAX_SCENES,
  normalizeStoredConfig,
  oscMessagesFor,
  pickAutoPort,
  validateDestinations,
  pruneScenes,
  validateDecks,
  validateScenes,
  type Config,
  type Control,
  type Deck,
} from "./config.ts";
import { EMBEDDED_PUBLIC } from "./embedded-assets.ts";
import { MidiOutput, type MidiPort } from "./midi.ts";
import { OscOutput } from "./osc.ts";
import { DmxEngine } from "./dmx/engine.ts";
import { dmxFeatureEnabled } from "./dmx/feature.ts";
import { fixtureLibraryCatalog } from "./dmx/fixture-library.ts";
import { createDefaultDmxState, normalizeDmxState, type DmxState } from "./dmx/model.ts";
import {
  APP_VERSION,
  buildUpdateScript,
  DEFAULT_UPDATE_URL,
  fileSha256,
  MAX_UPDATE_BYTES,
  normalizeUpdateUrl,
  parseLatestInfo,
  updatePaths,
  validateUpdateExecutable,
} from "./update.ts";

function argValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  if (index === -1) return undefined;
  const value = process.argv[index + 1];
  return value && !value.startsWith("--") ? value : undefined;
}

const noOpen = process.argv.includes("--no-open") || process.env.VOIDCTRL_NO_OPEN === "1";
const requestedPort = Number(argValue("--port") ?? process.env.VOIDCTRL_PORT ?? process.env.PORT ?? 4310);
let port =
  Number.isInteger(requestedPort) && requestedPort >= 1 && requestedPort <= 65535 ? requestedPort : 4310;
const bindHost = argValue("--host") ?? process.env.VOIDCTRL_HOST ?? "0.0.0.0";
// One switch for the DMX feature. See src/dmx/feature.ts.
const dmxEnabled = dmxFeatureEnabled();

const devPublicDir = path.resolve(import.meta.dir, "..", "public");
const packaged = !existsSync(path.join(devPublicDir, "index.html"));
const exeDir = path.dirname(process.execPath);
const publicDir = path.resolve(
  process.env.VOIDCTRL_PUBLIC_DIR ?? (packaged ? path.join(exeDir, "public") : devPublicDir),
);
const dataDir = path.resolve(
  process.env.VOIDCTRL_DATA_DIR ?? (packaged ? path.join(exeDir, "data") : path.join(devPublicDir, "..", "data")),
);
const configPath = path.join(dataDir, "config.json");
const dmxPath = path.join(dataDir, "dmx.json");

function saveConfigFile(value: Config): void {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(configPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function loadConfig(): Config {
  if (!existsSync(configPath)) {
    const fresh = defaultConfig();
    try {
      saveConfigFile(fresh);
    } catch (error) {
      console.warn("Could not write the first-run config file:", error);
    }
    return fresh;
  }

  try {
    const parsed: unknown = JSON.parse(readFileSync(configPath, "utf8"));
    const { config: loaded, repaired } = normalizeStoredConfig(parsed);
    if (repaired) {
      console.warn("Part of the config file was not valid. VoidCTRL repaired it.");
      saveConfigFile(loaded);
    }
    return loaded;
  } catch (error) {
    console.warn("Could not read the config file. VoidCTRL will start with a fresh config.");
    console.warn(error);
    const fresh = defaultConfig();
    try {
      saveConfigFile(fresh);
    } catch {
      // A read-only folder still lets the app run for this session.
    }
    return fresh;
  }
}

function saveDmxFile(value: DmxState): void {
  try {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(dmxPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  } catch (error) {
    console.error("Could not save DMX settings:", error);
  }
}

function loadDmxConfig(): DmxState {
  if (!existsSync(dmxPath)) {
    const fresh = createDefaultDmxState();
    saveDmxFile(fresh);
    return fresh;
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(dmxPath, "utf8"));
    return normalizeDmxState(parsed);
  } catch (error) {
    console.warn("Could not read dmx.json. VoidCtrl DMX will start with a fresh demo rig.");
    console.warn(error);
    const fresh = createDefaultDmxState();
    saveDmxFile(fresh);
    return fresh;
  }
}

let config = loadConfig();

// Choosing MadMapper brings up a compact layout: 16 cue pads and 4 knobs.
// Replace the old 36-pad Show Sequencer layout if it is still stored.
const MADMAPPER_TEMPLATE_CONTROLS = 20;
function ensureMadMapperDeck(): void {
  if (config.target !== "madmapper") return;
  const hasOldLayout = config.decks.some(
    (deck) => deck.template === "madmapper" && deck.controls.length > MADMAPPER_TEMPLATE_CONTROLS,
  );
  const kept = hasOldLayout
    ? config.decks.filter((deck) => deck.template !== "madmapper")
    : config.decks;
  if (!hasOldLayout && kept.some((deck) => deck.template === "madmapper")) return;
  const created = createDeckFromTemplate("madmapper", "MadMapper", kept);
  if (!created.ok) return;
  const checked = validateDecks([...kept, created.deck]);
  if (!checked.ok) return;
  config = {
    ...config,
    decks: checked.decks,
    scenes: pruneScenes(checked.decks, config.scenes),
  };
  try {
    saveConfigFile(config);
  } catch {
    // A read-only folder still lets the app run for this session.
  }
}
ensureMadMapperDeck();

const midi = new MidiOutput();
const osc = new OscOutput();
const dmx = new DmxEngine({
  state: loadDmxConfig(),
  save: (state) => saveDmxFile(state),
  onConfig: () => {
    if (dmxEnabled) broadcast(dmxMessage());
  },
  onStatus: (status) => {
    if (dmxEnabled) broadcast({ type: "dmx-status", status });
  },
});
const hostLabel = hostname();
const startedAt = Date.now();

let portsCache: MidiPort[] = [];
let lastMidiError: string | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

interface PairUrl {
  url: string;
  apkUrl: string;
  label: string;
  address: string;
  qrSvg: string;
  apkQrSvg: string;
}

interface PairingInfo {
  code: string;
  urls: PairUrl[];
}

let pairing: PairingInfo = { code: formatCode(config.remoteCode), urls: [] };
let pairingSignature = "";

const activePads = new Map<string, string>();
let lastTrigger: { deckId: string; controlId: string; at: number } | null = null;

interface WsData {
  clientId: string;
}

type Ws = ServerWebSocket<WsData>;
const clients = new Set<Ws>();

function portSignature(ports: MidiPort[]): string {
  return ports.map((item) => `${item.index}:${item.name}`).join("|");
}

function refreshMidi(): boolean {
  if (!midi.supported) return false;

  const before = `${midi.isOpen}|${midi.currentIndex ?? ""}|${midi.currentName ?? ""}|${lastMidiError ?? ""}|${portSignature(portsCache)}`;

  let ports: MidiPort[] = [];
  try {
    ports = midi.listPorts();
  } catch {
    ports = [];
  }
  portsCache = ports;

  let target: MidiPort | undefined;
  if (config.portName) {
    target = ports.find((item) => item.name === config.portName);
  } else {
    target = pickAutoPort(ports, config.target);
  }

  if (!target) {
    if (midi.isOpen) midi.close();
    lastMidiError = null;
  } else if (
    !(
      midi.isOpen &&
      midi.currentIndex === target.index &&
      midi.currentName === target.name
    )
  ) {
    const result = midi.open(target);
    lastMidiError = result.ok ? null : result.error;
  } else {
    lastMidiError = null;
  }

  const after = `${midi.isOpen}|${midi.currentIndex ?? ""}|${midi.currentName ?? ""}|${lastMidiError ?? ""}|${portSignature(portsCache)}`;
  return before !== after;
}

function missingPortMessage(): string {
  if (!midi.supported) return "MIDI output needs the Windows desktop app and a virtual port such as loopMIDI.";
  if (!portsCache.some((item) => isLoopbackPortName(item.name))) {
    return 'No loopback MIDI port found. Open loopMIDI and create a port named "VoidCTRL".';
  }
  if (config.portName) {
    return `MIDI port "${config.portName}" is not available. Open it or pick another port in Output.`;
  }
  return "No MIDI port is connected. Open loopMIDI or pick a port in Output.";
}

function getLanCandidates(): { address: string; label: string }[] {
  const interfaces = networkInterfaces();
  const found: { address: string; label: string; score: number }[] = [];

  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries ?? []) {
      const family = (entry as { family?: string | number }).family;
      if (family !== "IPv4" && family !== 4) continue;
      if (entry.internal || !entry.address) continue;
      const address = entry.address;
      if (address.startsWith("169.254.")) continue;

      let score = 0;
      if (/^192\.168\./.test(address)) score += 40;
      else if (/^10\./.test(address)) score += 35;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) score += 30;
      else score += 10;

      if (/wi-?fi|wlan|wireless|ethernet|lan/i.test(name)) score += 15;
      if (/virtual|vmware|virtualbox|vbox|hyper-v|vethernet|wsl|docker|tailscale|zerotier|loopback|tunnel|tap|vpn|bluetooth/i.test(name)) {
        score -= 35;
      }
      found.push({ address, label: name, score });
    }
  }

  found.sort((a, b) => b.score - a.score || a.address.localeCompare(b.address));
  const seen = new Set<string>();
  const result: { address: string; label: string }[] = [];
  for (const item of found) {
    if (seen.has(item.address)) continue;
    seen.add(item.address);
    result.push({ address: item.address, label: item.label });
  }
  return result.slice(0, 6);
}

function makeQrSvg(value: string): Promise<string> {
  return QRCode.toString(value, {
    type: "svg",
    margin: 0,
    width: 240,
    errorCorrectionLevel: "M",
    color: { dark: "#0B0D0C", light: "#FFFFFF" },
  });
}

async function refreshPairing(force = false): Promise<boolean> {
  const code = formatCode(config.remoteCode);
  const candidates = getLanCandidates();
  const signature = `${code}|${port}|${candidates.map((item) => `${item.address}:${item.label}`).join(",")}`;
  if (!force && signature === pairingSignature) return false;

  const urls: PairUrl[] = [];
  for (const candidate of candidates) {
    const url = `http://${candidate.address}:${port}/#code=${code}`;
    const apkUrl = `http://${candidate.address}:${port}/VoidCTRL-Android.apk`;
    try {
      const [qrSvg, apkQrSvg] = await Promise.all([makeQrSvg(url), makeQrSvg(apkUrl)]);
      urls.push({ url, apkUrl, label: candidate.label, address: candidate.address, qrSvg, apkQrSvg });
    } catch (error) {
      console.warn("Could not build a QR code for", url, error);
    }
  }

  pairing = { code, urls };
  pairingSignature = signature;
  return true;
}

function startDiscovery(): void {
  const raw = process.env.VOIDCTRL_DISCOVERY_PORT;
  const discoveryPort = raw === undefined ? 4311 : Number(raw);
  if (!Number.isInteger(discoveryPort) || discoveryPort < 1 || discoveryPort > 65535) return;

  const socket = dgram.createSocket("udp4");
  socket.on("error", (error) => {
    console.warn(`Wi-Fi discovery did not start: ${error.message}`);
    try {
      socket.close();
    } catch {
      // Ignore a closed socket.
    }
  });
  socket.on("message", (message, rinfo) => {
    if (message.toString("utf8").trim() !== "VOIDCTRL_DISCOVER") return;
    const first = pairing.urls[0];
    if (!first) return;
    const reply = Buffer.from(
      JSON.stringify({ app: "voidctrl", url: first.url, apkUrl: first.apkUrl, name: hostLabel }),
    );
    socket.send(reply, rinfo.port, rinfo.address);
  });
  socket.bind(discoveryPort, "0.0.0.0");
}

interface IpServer {
  requestIP(request: Request): { address: string } | null;
}

function authorize(request: Request, url: URL, server: IpServer): Auth {
  let address: string | null = null;
  try {
    address = server.requestIP(request)?.address ?? null;
  } catch {
    address = null;
  }
  return authorizeRequest(request, url, address, config.remoteCode);
}

function buildState() {
  const selected = config.portName;
  return {
    hostname: hostLabel,
    startedAt,
    target: config.target,
    protocol: config.protocol,
    templates: LAYOUT_TEMPLATES,
    maxScenes: MAX_SCENES,
    features: { dmx: dmxEnabled },
    destinations: config.destinations,
    decks: config.decks,
    scenes: config.scenes,
    activePads: Object.fromEntries(activePads),
    lastTrigger,
    midi: {
      supported: midi.supported,
      connected: midi.isOpen,
      openPortName: midi.currentName,
      ports: portsCache,
      selectedPortName: selected,
      autoPortName: selected === null ? midi.currentName : null,
      loopbackAvailable: portsCache.some((item) => isLoopbackPortName(item.name)),
      channel: config.channel,
      error: lastMidiError,
    },
    osc: {
      host: config.oscHost,
      port: config.oscPort,
      error: osc.error,
    },
    pairing: {
      code: pairing.code,
      urls: pairing.urls,
    },
    clients: clients.size,
  };
}

function broadcast(message: unknown): void {
  const payload = JSON.stringify(message);
  for (const client of clients) {
    try {
      client.send(payload);
    } catch {
      clients.delete(client);
    }
  }
}

function broadcastState(): void {
  broadcast({ type: "state", state: buildState() });
}

function dmxMessage(): Record<string, unknown> {
  return { type: "dmx", state: dmx.snapshot(), status: dmx.status() };
}

function sendSocketError(ws: Ws, requestId: unknown, error: string, extra?: Record<string, unknown>): void {
  try {
    ws.send(
      JSON.stringify({
        type: "error",
        requestId: typeof requestId === "string" ? requestId : null,
        error,
        ...extra,
      }),
    );
  } catch {
    // The client may have closed already.
  }
}

function sendSocketAck(ws: Ws, requestId: unknown): void {
  if (typeof requestId !== "string" || !requestId) return;
  try {
    ws.send(JSON.stringify({ type: "ack", requestId }));
  } catch {
    // The client may have closed already.
  }
}

function persistNow(): boolean {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  try {
    saveConfigFile(config);
    return true;
  } catch (error) {
    console.error("Could not save config:", error);
    return false;
  }
}

function schedulePersist(): void {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persistNow();
  }, 350);
}

// ---------------------------------------------------------------------------
// Saved projects: Settings -> General -> Projects
// ---------------------------------------------------------------------------

const projectsDir = path.join(dataDir, "projects");
const PROJECT_NAME_MAX = 28;
const PROJECT_NAME_RE = /^[A-Za-z0-9 _-]+$/;

function cleanProjectName(input: unknown): string | null {
  const name = String(input ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, PROJECT_NAME_MAX)
    .trim();
  if (!name || !PROJECT_NAME_RE.test(name)) return null;
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) return null;
  return name;
}

function projectFilePath(name: string): string {
  return path.join(projectsDir, `${name.toLowerCase()}.json`);
}

function projectSnapshot(name: string): Record<string, unknown> {
  return {
    app: "voidctrl",
    kind: "project",
    version: 1,
    name,
    savedAt: new Date().toISOString(),
    target: config.target,
    protocol: config.protocol,
    oscHost: config.oscHost,
    oscPort: config.oscPort,
    decks: config.decks,
    scenes: config.scenes,
    destinations: config.destinations,
  };
}

function listProjects(): Array<{ name: string; savedAt: string }> {
  let files: string[] = [];
  try {
    files = readdirSync(projectsDir).filter((file) => file.toLowerCase().endsWith(".json"));
  } catch {
    files = [];
  }
  const projects: Array<{ name: string; savedAt: string }> = [];
  for (const file of files) {
    try {
      const parsed = JSON.parse(readFileSync(path.join(projectsDir, file), "utf8")) as {
        name?: unknown;
        savedAt?: unknown;
      };
      const name =
        typeof parsed.name === "string" && cleanProjectName(parsed.name)
          ? String(parsed.name)
          : file.replace(/\.json$/i, "");
      projects.push({ name, savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : "" });
    } catch {
      // Skip a project file that cannot be read.
    }
  }
  return projects.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

type ActionError = { ok: false; status: number; error: string };
type ActionResult = { ok: true } | ActionError;

function findControl(deckId: string, controlId: string): { deck: Deck; control: Deck["controls"][number] } | null {
  const deck = config.decks.find((item) => item.id === deckId);
  if (!deck) return null;
  const control = deck.controls.find((item) => item.id === controlId);
  if (!control) return null;
  return { deck, control };
}

function findPadById(controlId: string): { deck: Deck; control: Control } | null {
  for (const deck of config.decks) {
    const control = deck.controls.find((item) => item.id === controlId && item.type === "pad");
    if (control) return { deck, control };
  }
  return null;
}

function controlKind(control: Control): string {
  switch (control.type) {
    case "pad":
      return "pad";
    case "fader":
      return "fader";
    case "knob":
      return "knob";
    case "xy":
      return "XY pad";
    case "toggle":
      return "toggle";
    default:
      return "colour picker";
  }
}

/** Maps a 0..1 value into a message's value range and argument type. */
function toOscValue(normalized: number, message: { type: "f" | "i"; min: number; max: number }): number {
  const clamped = Math.min(1, Math.max(0, normalized));
  const raw = message.min + clamped * (message.max - message.min);
  return message.type === "i" ? Math.round(raw) : raw;
}

/** Host and port for a message: its extra destination, or the main destination. */
function destinationFor(message: { destination?: string }): { host: string; port: number } {
  if (message.destination) {
    const extra = (config.destinations || []).find((item) => item.id === message.destination);
    if (extra) return { host: extra.host, port: extra.port };
  }
  return { host: config.oscHost, port: config.oscPort };
}

/** Sends all OSC messages of a control. Slots are 0..1: [value], [x, y], or [r, g, b]. */
function sendControlOsc(deck: Deck, control: Control, slots: number[]): ActionResult {
  const messages = oscMessagesFor(deck, control);
  const multi = control.type === "xy" || control.type === "color";
  const used = multi ? messages.slice(0, slots.length) : messages;
  for (let index = 0; index < used.length; index += 1) {
    const message = used[index];
    const slot = multi ? (slots[Math.min(index, slots.length - 1)] ?? 0) : (slots[0] ?? 0);
    const target = destinationFor(message);
    const result = osc.send(
      message.address,
      toOscValue(slot, message),
      message.type,
      target.host,
      target.port,
    );
    if (!result.ok) return { ok: false, status: 503, error: result.error };
  }
  return { ok: true };
}

function sendTapTempo(value: number): ActionResult {
  const normalized = Math.min(1, Math.max(0, value));
  const result = osc.send("/voidctrl/taptempo", normalized, "f", config.oscHost, config.oscPort);
  if (!result.ok) {
    broadcastState();
    return { ok: false, status: 503, error: result.error };
  }
  return { ok: true };
}

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  let h = 0;
  if (delta !== 0) {
    if (max === rn) h = ((gn - bn) / delta) % 6;
    else if (max === gn) h = (bn - rn) / delta + 2;
    else h = (rn - gn) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : delta / max;
  return [h / 360, s, max];
}

function colorSlots(control: Control): number[] {
  const rgb = control.rgb ?? [179, 136, 255];
  if (control.colorMode === "hsv") return rgbToHsv(rgb[0], rgb[1], rgb[2]);
  return [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255];
}

function announceFocus(deckIds: string[], deckId: string, controlId: string, at: number): void {
  broadcast({ type: "focus", deckIds, deckId, controlId, at });
}

function triggerPad(deckId: string, controlId: string): ActionResult {
  const found = findControl(deckId, controlId);
  if (!found) return { ok: false, status: 404, error: "That control no longer exists." };
  const { deck, control } = found;
  if (control.type !== "pad" && control.type !== "toggle") {
    return { ok: false, status: 400, error: `That control is a ${controlKind(control)}. Use its own control instead.` };
  }
  const isToggle = control.type === "toggle";
  const nextOn = isToggle ? control.value < 64 : true;

  if (config.protocol === "osc") {
    // Pads latch: send the on value and never send it off on release.
    const action = sendControlOsc(deck, control, [nextOn ? 1 : 0]);
    if (!action.ok) {
      broadcastState();
      return action;
    }
    if (isToggle) {
      control.value = nextOn ? 127 : 0;
      schedulePersist();
      lastTrigger = { deckId, controlId, at: Date.now() };
      broadcastState();
      return { ok: true };
    }
    activePads.set(deckId, controlId);
    lastTrigger = { deckId, controlId, at: Date.now() };
    announceFocus([deckId], deckId, controlId, lastTrigger.at);
    broadcastState();
    return { ok: true };
  }

  if (!midi.isOpen) return { ok: false, status: 409, error: missingPortMessage() };
  if (control.midi === null) return { ok: false, status: 400, error: "That control has no MIDI number." };

  const channel = config.channel;
  if (isToggle) {
    const result = nextOn
      ? midi.sendNoteOn(control.midi, 127, channel)
      : midi.sendNoteOff(control.midi, channel);
    if (!result.ok) {
      lastMidiError = result.error;
      midi.close();
      broadcastState();
      return { ok: false, status: 503, error: result.error };
    }
    control.value = nextOn ? 127 : 0;
    schedulePersist();
    lastTrigger = { deckId, controlId, at: Date.now() };
    broadcastState();
    return { ok: true };
  }

  // Pads latch: send Note On and keep it on after release.
  const result = midi.sendNoteOn(control.midi, 127, channel);
  if (!result.ok) {
    lastMidiError = result.error;
    midi.close();
    broadcastState();
    return { ok: false, status: 503, error: result.error };
  }

  activePads.set(deckId, controlId);
  lastTrigger = { deckId, controlId, at: Date.now() };
  announceFocus([deckId], deckId, controlId, lastTrigger.at);
  broadcastState();
  return { ok: true };
}

function triggerScene(sceneId: string): ActionResult {
  const scene = config.scenes.find((item) => item.id === sceneId);
  if (!scene) return { ok: false, status: 404, error: "That scene no longer exists." };

  const pads: { deck: Deck; control: Control }[] = [];
  for (const padId of scene.padIds) {
    const found = findPadById(padId);
    if (found) pads.push(found);
  }
  // Sliders saved in the scene. A locked slider keeps its value, so it is skipped.
  const sliders: { deck: Deck; control: Control; value: number }[] = [];
  for (const item of scene.sliders || []) {
    const deck = config.decks.find((entry) => entry.id === item.deckId);
    const control = deck?.controls.find((entry) => entry.id === item.controlId);
    if (!deck || !control || (control.type !== "fader" && control.type !== "knob")) continue;
    if (control.locked) continue;
    sliders.push({ deck, control, value: item.value });
  }
  if (pads.length === 0 && sliders.length === 0) {
    return { ok: false, status: 400, error: "This scene has no pads or sliders to fire." };
  }
  const lastPad = pads.length > 0 ? pads[pads.length - 1] : null;
  const lastSaved = sliders.length > 0 ? sliders[sliders.length - 1] : null;
  const focusDeckId = lastPad ? lastPad.deck.id : lastSaved!.deck.id;
  const focusControlId = lastPad ? lastPad.control.id : lastSaved!.control.id;
  const sceneDeckIds = [...new Set([...pads.map((pad) => pad.deck.id), ...sliders.map((item) => item.deck.id)])];
  const movedSliders: { deckId: string; controlId: string; value: number }[] = [];
  const saveMovedSliders = (): void => {
    for (const slider of movedSliders) {
      const deck = config.decks.find((entry) => entry.id === slider.deckId);
      const control = deck?.controls.find((entry) => entry.id === slider.controlId);
      if (control) control.value = slider.value;
    }
    if (movedSliders.length > 0) schedulePersist();
  };

  if (config.protocol === "osc") {
    // A scene sends the latch value 1 for each chosen pad, one after another.
    for (const pad of pads) {
      const result = sendControlOsc(pad.deck, pad.control, [1]);
      if (!result.ok) {
        broadcastState();
        return result;
      }
      activePads.set(pad.deck.id, pad.control.id);
    }
    for (const slider of sliders) {
      const result = sendControlOsc(slider.deck, slider.control, [slider.value / 127]);
      if (!result.ok) {
        saveMovedSliders();
        broadcastState();
        return result;
      }
      if (slider.control.value !== slider.value) {
        movedSliders.push({ deckId: slider.deck.id, controlId: slider.control.id, value: slider.value });
      }
    }
    saveMovedSliders();
    lastTrigger = { deckId: focusDeckId, controlId: focusControlId, at: Date.now() };
    announceFocus(sceneDeckIds, focusDeckId, focusControlId, lastTrigger.at);
    broadcastState();
    return { ok: true };
  }

  if (!midi.isOpen) return { ok: false, status: 409, error: missingPortMessage() };

  const channel = config.channel;
  for (const pad of pads) {
    if (pad.control.midi === null) continue;
    const result = midi.sendNoteOn(pad.control.midi, 127, channel);
    if (!result.ok) {
      lastMidiError = result.error;
      midi.close();
      broadcastState();
      return { ok: false, status: 503, error: result.error };
    }
    activePads.set(pad.deck.id, pad.control.id);
  }
  for (const slider of sliders) {
    if (slider.control.midi === null) continue;
    const result = midi.sendControlChange(slider.control.midi, slider.value, channel);
    if (!result.ok) {
      lastMidiError = result.error;
      midi.close();
      saveMovedSliders();
      broadcastState();
      return { ok: false, status: 503, error: result.error };
    }
    if (slider.control.value !== slider.value) {
      movedSliders.push({ deckId: slider.deck.id, controlId: slider.control.id, value: slider.value });
    }
  }
  saveMovedSliders();
  lastTrigger = { deckId: focusDeckId, controlId: focusControlId, at: Date.now() };
  announceFocus(sceneDeckIds, focusDeckId, focusControlId, lastTrigger.at);
  broadcastState();
  return { ok: true };
}

function setFader(deckId: string, controlId: string, rawValue: unknown): ActionResult {
  const found = findControl(deckId, controlId);
  if (!found) return { ok: false, status: 404, error: "That control no longer exists." };
  const { deck, control } = found;
  if (control.type !== "fader" && control.type !== "knob") {
    return { ok: false, status: 400, error: `That control is a ${controlKind(control)}.` };
  }
  if (control.locked) {
    return { ok: false, status: 409, error: `"${control.label}" is locked. Unlock it to change the value.` };
  }

  const value = Number(rawValue);
  if (!Number.isInteger(value) || value < 0 || value > 127) {
    return { ok: false, status: 400, error: "Slider values must be from 0 to 127." };
  }

  if (config.protocol === "osc") {
    const action = sendControlOsc(deck, control, [value / 127]);
    if (!action.ok) {
      broadcastState();
      return action;
    }
    if (control.value !== value) {
      control.value = value;
      schedulePersist();
      broadcast({ type: "fader", deckId, controlId, value, at: Date.now() });
    }
    return { ok: true };
  }

  if (!midi.isOpen) return { ok: false, status: 409, error: missingPortMessage() };
  if (control.midi === null) return { ok: false, status: 400, error: "That control has no MIDI number." };

  const result = midi.sendControlChange(control.midi, value, config.channel);
  if (!result.ok) {
    lastMidiError = result.error;
    midi.close();
    broadcastState();
    return { ok: false, status: 503, error: result.error };
  }

  if (control.value !== value) {
    control.value = value;
    schedulePersist();
    broadcast({ type: "fader", deckId, controlId, value, at: Date.now() });
  }
  return { ok: true };
}

function setXY(deckId: string, controlId: string, rawX: unknown, rawY: unknown): ActionResult {
  const found = findControl(deckId, controlId);
  if (!found) return { ok: false, status: 404, error: "That XY pad no longer exists." };
  const { deck, control } = found;
  if (control.type !== "xy") return { ok: false, status: 400, error: "That control is not an XY pad." };
  const x = Number(rawX);
  const y = Number(rawY);
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > 127 || y < 0 || y > 127) {
    return { ok: false, status: 400, error: "XY values must be from 0 to 127." };
  }
  if (config.protocol !== "osc") {
    return { ok: false, status: 409, error: "XY pads send OSC only. Choose OSC in Output." };
  }
  const action = sendControlOsc(deck, control, [x / 127, y / 127]);
  if (!action.ok) {
    broadcastState();
    return action;
  }
  if (control.value !== x || control.value2 !== y) {
    control.value = x;
    control.value2 = y;
    schedulePersist();
    broadcast({ type: "xy", deckId, controlId, x, y, at: Date.now() });
  }
  return { ok: true };
}

function setColor(deckId: string, controlId: string, rawRgb: unknown): ActionResult {
  const found = findControl(deckId, controlId);
  if (!found) return { ok: false, status: 404, error: "That colour control no longer exists." };
  const { deck, control } = found;
  if (control.type !== "color") return { ok: false, status: 400, error: "That control is not a colour picker." };
  const source = Array.isArray(rawRgb) ? rawRgb : [];
  const rgb: [number, number, number] = [Number(source[0]), Number(source[1]), Number(source[2])];
  for (const channel of rgb) {
    if (!Number.isInteger(channel) || channel < 0 || channel > 255) {
      return { ok: false, status: 400, error: "Colour values must be from 0 to 255." };
    }
  }
  if (config.protocol !== "osc") {
    return { ok: false, status: 409, error: "The colour picker sends OSC only. Choose OSC in Output." };
  }
  const action = sendControlOsc(deck, control, colorSlots({ ...control, rgb }));
  if (!action.ok) {
    broadcastState();
    return action;
  }
  const prev = control.rgb ?? [0, 0, 0];
  if (prev[0] !== rgb[0] || prev[1] !== rgb[1] || prev[2] !== rgb[2]) {
    control.rgb = rgb;
    schedulePersist();
    broadcast({ type: "color", deckId, controlId, rgb, at: Date.now() });
  }
  return { ok: true };
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

type ReadBody = { ok: true; body: Record<string, unknown> } | { ok: false; error: string };

async function readJsonBody(request: Request): Promise<ReadBody> {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > 256 * 1024) {
    return { ok: false, error: "Request is too large." };
  }
  try {
    const text = await request.text();
    if (text.length > 256 * 1024) return { ok: false, error: "Request is too large." };
    const parsed: unknown = text ? JSON.parse(text) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: "Invalid request body." };
    }
    return { ok: true, body: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, error: "Invalid JSON body." };
  }
}

async function handleConfigPut(request: Request): Promise<Response> {
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return json({ ok: false, error: parsed.error }, 400);
  const body = parsed.body;

  const next: Config = { ...config, decks: config.decks, scenes: config.scenes };

  if ("target" in body) {
    if (!isTargetId(body.target)) {
      return json({ ok: false, error: "Choose Resolume, MadMapper, or Other." }, 400);
    }
    next.target = body.target;
  }

  if ("protocol" in body) {
    if (body.protocol !== "midi" && body.protocol !== "osc") {
      return json({ ok: false, error: "Choose MIDI or OSC." }, 400);
    }
    next.protocol = body.protocol;
  }

  if ("oscHost" in body) {
    if (typeof body.oscHost !== "string") {
      return json({ ok: false, error: "Invalid OSC host." }, 400);
    }
    const host = body.oscHost.trim().slice(0, 100);
    if (!host || /\s/.test(host)) {
      return json({ ok: false, error: "Enter an OSC host such as 127.0.0.1." }, 400);
    }
    next.oscHost = host;
  }

  if ("oscPort" in body) {
    const oscPort = Number(body.oscPort);
    if (!Number.isInteger(oscPort) || oscPort < 1 || oscPort > 65535) {
      return json({ ok: false, error: "Choose an OSC port from 1 to 65535." }, 400);
    }
    next.oscPort = oscPort;
  }

  if ("destinations" in body) {
    const checkedDestinations = validateDestinations(body.destinations);
    if (!checkedDestinations.ok) return json({ ok: false, error: checkedDestinations.error }, 400);
    next.destinations = checkedDestinations.destinations;
  }

  if ("updateUrl" in body) {
    const raw = typeof body.updateUrl === "string" ? body.updateUrl.trim() : "";
    if (!raw) {
      next.updateUrl = DEFAULT_UPDATE_URL;
    } else {
      const link = normalizeUpdateUrl(raw);
      if (!link) {
        return json({ ok: false, error: "Enter a full update link that starts with https:// or http://." }, 400);
      }
      next.updateUrl = link;
    }
  }

  // Resolume listens on port 7000 by default, MadMapper on 8010. Move the port
  // with the target or when OSC is turned on, but keep a custom port as it is.
  const knownDefaults = new Set(Object.values(DEFAULT_OSC_PORTS));
  const targetChanged = next.target !== config.target;
  const protocolNowOsc = next.protocol === "osc" && config.protocol !== "osc";
  if (
    !("oscPort" in body) &&
    (targetChanged || protocolNowOsc) &&
    knownDefaults.has(next.oscPort) &&
    next.oscPort !== defaultOscPort(next.target)
  ) {
    next.oscPort = defaultOscPort(next.target);
  }

  if ("channel" in body) {
    const channel = Number(body.channel);
    if (!Number.isInteger(channel) || channel < 1 || channel > 16) {
      return json({ ok: false, error: "Choose a MIDI channel from 1 to 16." }, 400);
    }
    next.channel = channel;
  }

  if ("portName" in body) {
    if (body.portName !== null && typeof body.portName !== "string") {
      return json({ ok: false, error: "Invalid MIDI port." }, 400);
    }
    const portName = typeof body.portName === "string" ? body.portName.trim().slice(0, 100) : "";
    next.portName = portName || null;
  }

  if ("decks" in body) {
    const checked = validateDecks(body.decks);
    if (!checked.ok) return json({ ok: false, error: checked.error }, 409);
    next.decks = checked.decks;

    // Sliders, knobs, toggles, XY pads, and colours are live controls. Keep
    // their current values when the layout is saved from the editor, even if
    // they changed while the editor was open.
    const liveControls = new Map<string, Control>();
    for (const deck of config.decks) {
      for (const control of deck.controls) {
        liveControls.set(`${deck.id}:${control.id}`, structuredClone(control));
      }
    }
    for (const deck of next.decks) {
      for (const control of deck.controls) {
        const live = liveControls.get(`${deck.id}:${control.id}`);
        if (!live || live.type !== control.type) continue;
        if (control.type === "fader" || control.type === "knob") control.value = live.value;
        else if (control.type === "toggle") control.value = live.value >= 64 ? 127 : 0;
        else if (control.type === "xy") {
          control.value = live.value;
          if (live.value2 !== undefined) control.value2 = live.value2;
        } else if (control.type === "color" && live.rgb) control.rgb = live.rgb;
      }
    }
  }

  if (
    next.target === "madmapper" &&
    !("decks" in body) &&
    !next.decks.some((deck) => deck.template === "madmapper")
  ) {
    const created = createDeckFromTemplate("madmapper", "MadMapper", next.decks);
    if (created.ok) {
      const checked = validateDecks([...next.decks, created.deck]);
      if (checked.ok) next.decks = checked.decks;
    }
  }

  if ("scenes" in body) {
    const checkedScenes = validateScenes(body.scenes, next.decks);
    if (!checkedScenes.ok) return json({ ok: false, error: checkedScenes.error }, 409);
    next.scenes = checkedScenes.scenes;
  } else {
    next.scenes = pruneScenes(next.decks, next.scenes);
  }

  for (const [deckId, controlId] of activePads) {
    const deck = next.decks.find((item) => item.id === deckId);
    if (!deck || !deck.controls.some((item) => item.id === controlId && item.type === "pad")) {
      activePads.delete(deckId);
    }
  }
  if (
    lastTrigger &&
    !next.decks.some(
      (deck) =>
        deck.id === lastTrigger?.deckId &&
        deck.controls.some((item) => item.id === lastTrigger?.controlId),
    )
  ) {
    lastTrigger = null;
  }

  const previous = config;
  config = next;
  if (!persistNow()) {
    config = previous;
    return json({ ok: false, error: "Could not save settings to disk." }, 500);
  }
  refreshMidi();
  broadcastState();
  return json({ ok: true, youAreLocal: true, state: buildState() });
}

async function handleCreateLayout(request: Request): Promise<Response> {
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return json({ ok: false, error: parsed.error }, 400);
  if (!isTemplateId(parsed.body.template)) {
    return json({ ok: false, error: "Choose a layout type." }, 400);
  }

  const created = createDeckFromTemplate(parsed.body.template, parsed.body.name, config.decks);
  if (!created.ok) return json({ ok: false, error: created.error }, 409);

  const checked = validateDecks([...config.decks, created.deck]);
  if (!checked.ok) return json({ ok: false, error: checked.error }, 409);

  const previous = config;
  config = { ...config, decks: checked.decks, scenes: pruneScenes(checked.decks, config.scenes) };
  if (!persistNow()) {
    config = previous;
    return json({ ok: false, error: "Could not save settings to disk." }, 500);
  }
  broadcastState();
  return json({ ok: true, youAreLocal: true, deckId: created.deck.id, state: buildState() });
}

// ---------------------------------------------------------------------------
// Self-update: Settings -> General -> Updates
// ---------------------------------------------------------------------------

// The app window is a separate browser process. Its debug port lets the update close it.
let appWindowPort: number | null = null;
let updateInProgress = false;
let runningHashPromise: Promise<string> | null = null;
// Progress of the current update download or upload, shown in Settings.
const updateDownload = { active: false, received: 0, total: 0 };
const UPDATE_OVERALL_TIMEOUT_MS = 240_000;
const UPDATE_STALL_TIMEOUT_MS = 30_000;

/** Full SHA-256 of the running app file. "Update now" uses it to skip identical files. */
function runningAppHash(): Promise<string> {
  if (!runningHashPromise) {
    runningHashPromise = fileSha256(process.execPath).catch(() => "");
  }
  return runningHashPromise;
}

/** Link used by "Update now": env override, saved setting, or the built-in default. */
function effectiveUpdateUrl(): string {
  return (
    normalizeUpdateUrl(process.env.VOIDCTRL_UPDATE_URL) ??
    normalizeUpdateUrl(config.updateUrl) ??
    DEFAULT_UPDATE_URL
  );
}

/** Small version file next to the exe in the update link (public/latest.json). */
function versionInfoUrl(): string {
  const url = new URL(effectiveUpdateUrl());
  url.pathname = `${url.pathname.replace(/[^/]*$/, "")}latest.json`;
  url.search = `?t=${Date.now()}`;
  return url.toString();
}

function removeFile(filePath: string): void {
  try {
    unlinkSync(filePath);
  } catch {
    // Already gone.
  }
}

async function readPrefix(filePath: string, bytes: number): Promise<Uint8Array> {
  const buffer = Buffer.alloc(bytes);
  const fd = openSync(filePath, "r");
  try {
    readSync(fd, buffer, 0, bytes, 0);
  } finally {
    closeSync(fd);
  }
  return buffer;
}

/** Streams an upload or download to a file, with a size limit. */
async function saveUpdateBody(
  body: ReadableStream<Uint8Array> | null,
  dest: string,
  onProgress?: (received: number) => void,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!body) return { ok: false, error: "The update file is empty." };
  let writer: FileSink;
  try {
    writer = Bun.file(dest).writer();
  } catch {
    return {
      ok: false,
      error: "Could not save the update next to VoidCtrl. Move VoidCtrl to a folder you can write to, for example Documents.",
    };
  }
  const reader = body.getReader();
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_UPDATE_BYTES) {
        try {
          await reader.cancel();
          await writer.end();
        } catch {
          // The sink is already closed.
        }
        removeFile(dest);
        return { ok: false, error: "The update file is too large." };
      }
      await writer.write(value);
      if (onProgress) onProgress(total);
    }
    await writer.end();
  } catch {
    try {
      await reader.cancel();
    } catch {
      // The stream is already closed.
    }
    try {
      await writer.end();
    } catch {
      // The sink is already closed.
    }
    removeFile(dest);
    return {
      ok: false,
      error: "The update stopped before it finished. Check the internet connection and that VoidCtrl can write to its folder, then try again.",
    };
  }
  return { ok: true };
}

async function updateStatusResponse(): Promise<Response> {
  const hash = await runningAppHash();
  return json({
    ok: true,
    packaged,
    version: APP_VERSION,
    build: hash ? hash.slice(0, 8) : "unknown",
    platform: process.platform,
    updateUrl: effectiveUpdateUrl(),
    defaultUpdateUrl: DEFAULT_UPDATE_URL,
    hasPublicFolder: packaged && existsSync(path.join(exeDir, "public")),
    restarting: updateInProgress,
    download: { ...updateDownload },
  });
}

/** Compares the running app file with the version file in the update link. */
async function handleUpdateCheck(): Promise<Response> {
  if (!packaged) {
    return json({ ok: false, error: "Updates only work in the desktop app (VoidCtrl.exe)." }, 400);
  }
  let latest: { version: string; exeSha256: string } | null = null;
  try {
    const response = await fetch(versionInfoUrl(), {
      redirect: "follow",
      signal: AbortSignal.timeout(8000),
      headers: { "user-agent": `VoidCtrl/${APP_VERSION}`, "cache-control": "no-cache" },
      cache: "no-store",
    });
    if (!response.ok) {
      return json({ ok: false, error: `Could not check for updates (HTTP ${response.status}).` }, 502);
    }
    latest = parseLatestInfo(await response.json().catch(() => null));
  } catch {
    return json({ ok: false, error: "Could not check for the latest version. Check the internet connection." }, 502);
  }
  if (!latest) {
    return json({ ok: false, error: "The update version file has an unknown format." }, 502);
  }
  const hash = await runningAppHash();
  const upToDate = hash ? hash === latest.exeSha256 : APP_VERSION === latest.version;
  return json({
    ok: true,
    currentVersion: APP_VERSION,
    currentBuild: hash ? hash.slice(0, 8) : "unknown",
    latestVersion: latest.version,
    upToDate,
  });
}

async function handleUpdateInstall(request: Request): Promise<Response> {
  if (!packaged) {
    return json({ ok: false, error: "Updates only work in the desktop app (VoidCtrl.exe)." }, 400);
  }
  if (updateInProgress) {
    return json({ ok: false, error: "An update is already in progress. VoidCtrl is restarting." }, 409);
  }

  const paths = updatePaths(process.platform, process.execPath);
  const contentType = (request.headers.get("content-type") || "").toLowerCase();
  const fromLink = contentType.includes("application/json");

  if (fromLink) {
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, 400);
    const link = normalizeUpdateUrl(parsed.body.url) ?? effectiveUpdateUrl();
    // A stalled download must not leave the button on "Downloading…" forever.
    const controller = new AbortController();
    const overallTimer = setTimeout(() => controller.abort(), UPDATE_OVERALL_TIMEOUT_MS);
    let stallTimer = setTimeout(() => controller.abort(), UPDATE_STALL_TIMEOUT_MS);
    const touchStall = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => controller.abort(), UPDATE_STALL_TIMEOUT_MS);
    };
    updateDownload.active = true;
    updateDownload.received = 0;
    updateDownload.total = 0;
    try {
      let response: Response;
      try {
        response = await fetch(link, {
          redirect: "follow",
          signal: controller.signal,
          headers: { "user-agent": `VoidCtrl/${APP_VERSION}` },
        });
      } catch {
        return json(
          {
            ok: false,
            error: controller.signal.aborted
              ? "The update link took too long to answer. Check the internet connection and try again."
              : "Could not reach the update link. Check the internet connection and the link.",
          },
          502,
        );
      }
      if (!response.ok) {
        return json(
          { ok: false, error: `The update link did not work (HTTP ${response.status}). Check the update link.` },
          502,
        );
      }
      const declared = Number(response.headers.get("content-length") || "");
      if (Number.isFinite(declared) && declared > MAX_UPDATE_BYTES) {
        try {
          await response.body?.cancel();
        } catch {
          // Nothing to cancel.
        }
        return json({ ok: false, error: "The update file is too large." }, 400);
      }
      if (Number.isFinite(declared) && declared > 0) updateDownload.total = declared;
      touchStall();
      const saved = await saveUpdateBody(response.body, paths.newPath, (received) => {
        updateDownload.received = received;
        touchStall();
      });
      if (!saved.ok) {
        return json(
          {
            ok: false,
            error: controller.signal.aborted
              ? "The download stopped before it finished. Check the internet connection and try again."
              : saved.error,
          },
          502,
        );
      }
    } finally {
      clearTimeout(overallTimer);
      clearTimeout(stallTimer);
      updateDownload.active = false;
    }
  } else {
    const declared = Number(request.headers.get("content-length") || "");
    if (Number.isFinite(declared) && declared > MAX_UPDATE_BYTES) {
      return json({ ok: false, error: "The update file is too large." }, 400);
    }
    updateDownload.active = true;
    updateDownload.received = 0;
    updateDownload.total = Number.isFinite(declared) && declared > 0 ? declared : 0;
    try {
      const saved = await saveUpdateBody(request.body, paths.newPath, (received) => {
        updateDownload.received = received;
      });
      if (!saved.ok) return json({ ok: false, error: saved.error }, 400);
    } finally {
      updateDownload.active = false;
    }
  }

  // The file must look like an app for this computer before it replaces VoidCtrl.
  let size = 0;
  try {
    size = statSync(paths.newPath).size;
  } catch {
    return json({ ok: false, error: "The update file was not saved." }, 500);
  }
  const problem = validateUpdateExecutable(await readPrefix(paths.newPath, 4096), size, process.platform);
  if (problem) {
    removeFile(paths.newPath);
    return json({ ok: false, error: problem }, 400);
  }

  const [nextHash, currentHash] = await Promise.all([fileSha256(paths.newPath), runningAppHash()]);
  if (currentHash && nextHash === currentHash) {
    removeFile(paths.newPath);
    return json({ ok: true, upToDate: true, message: "You already have the latest version." });
  }

  // Linux and macOS need the executable bit on the downloaded file.
  if (process.platform !== "win32") {
    try {
      chmodSync(paths.newPath, 0o755);
    } catch {
      // The start attempt below reports a useful error.
    }
  }

  // The helper waits for this process to exit, swaps the exe, keeps a backup,
  // and starts the new copy. It never touches the data folder.
  const script = buildUpdateScript({
    platform: process.platform,
    pid: process.pid,
    oldPath: process.execPath,
    newPath: paths.newPath,
    backupPath: paths.backupPath,
    scriptPath: paths.scriptPath,
    args: process.argv.slice(2),
  });
  try {
    writeFileSync(paths.scriptPath, script, { encoding: "utf8", mode: 0o755 });
    const helper =
      process.platform === "win32"
        ? Bun.spawn(["wscript.exe", "//B", "//Nologo", paths.scriptPath], {
            stdio: ["ignore", "ignore", "ignore"],
            windowsHide: true,
          })
        : Bun.spawn(["/bin/sh", paths.scriptPath], { stdio: ["ignore", "ignore", "ignore"] });
    helper.unref();
  } catch {
    removeFile(paths.scriptPath);
    removeFile(paths.newPath);
    return json(
      { ok: false, error: "Could not start the update. Move VoidCtrl to a folder you can write to, for example Documents." },
      500,
    );
  }

  updateInProgress = true;
  setTimeout(() => {
    void finishUpdateRestart();
  }, 900);
  return json({
    ok: true,
    restarting: true,
    message: "VoidCtrl is installing the update and will restart in a moment.",
  });
}

/** Closes this app's own app window (Edge/Chrome app mode), when one is open. */
async function closeAppWindow(): Promise<void> {
  if (!appWindowPort) return;
  try {
    const response = await fetch(`http://127.0.0.1:${appWindowPort}/json/list`, {
      signal: AbortSignal.timeout(800),
    });
    const list: unknown = await response.json();
    if (!Array.isArray(list)) return;
    for (const target of list) {
      if (!target || typeof target !== "object") continue;
      const item = target as { type?: unknown; id?: unknown };
      if (item.type !== "page" || typeof item.id !== "string") continue;
      await fetch(`http://127.0.0.1:${appWindowPort}/json/close/${item.id}`, {
        signal: AbortSignal.timeout(800),
      }).catch(() => undefined);
    }
  } catch {
    // The app window may already be closed.
  }
}

async function finishUpdateRestart(): Promise<void> {
  await closeAppWindow();
  shutdown();
}

async function handleApi(request: Request, url: URL, server: IpServer): Promise<Response> {
  const auth = authorize(request, url, server);
  if (!auth.ok) {
    return json({ ok: false, error: "Pairing code needed. Scan the QR code in the desktop app." }, 401);
  }

  const route = `${request.method} ${url.pathname}`;

  if (url.pathname.startsWith("/api/update/")) {
    if (!auth.local) return json({ ok: false, error: "Updates can only be started on the desktop app." }, 403);
    if (route === "GET /api/update/status") return updateStatusResponse();
    if (route === "GET /api/update/check") return handleUpdateCheck();
    if (route === "POST /api/update/install") return handleUpdateInstall(request);
    return json({ ok: false, error: "Not found." }, 404);
  }

  // The DMX API is part of the DMX feature switch. When it is off, these paths do not exist.
  if (!dmxEnabled && url.pathname.startsWith("/api/dmx/")) {
    return json({ ok: false, error: "Not found." }, 404);
  }

  if (route === "GET /api/state") {
    if (url.searchParams.get("refresh") === "1" && auth.local) {
      if (refreshMidi()) broadcastState();
    }
    return json({ ok: true, youAreLocal: auth.local, state: buildState() });
  }

  if (route === "POST /api/midi/refresh") {
    if (!auth.local) return json({ ok: false, error: "Only the desktop app can refresh MIDI ports." }, 403);
    refreshMidi();
    broadcastState();
    return json({ ok: true, youAreLocal: true, state: buildState() });
  }

  // Any paired device may edit layouts, like the pads and faders on the phone remote.
  if (route === "PUT /api/config") {
    return handleConfigPut(request);
  }

  if (route === "GET /api/projects") {
    return json({ ok: true, projects: listProjects() });
  }

  if (
    route === "POST /api/projects/save" ||
    route === "POST /api/projects/open" ||
    route === "POST /api/projects/delete"
  ) {
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, 400);
    const name = cleanProjectName(parsed.body.name);
    if (!name) {
      return json(
        { ok: false, error: "Use letters, numbers, spaces, dashes or underscores in the project name." },
        400,
      );
    }
    const file = projectFilePath(name);
    if (route === "POST /api/projects/save") {
      try {
        mkdirSync(projectsDir, { recursive: true });
        writeFileSync(file, `${JSON.stringify(projectSnapshot(name), null, 2)}\n`, "utf8");
      } catch {
        return json({ ok: false, error: "Could not save the project. Check that the data folder is writable." }, 500);
      }
      return json({ ok: true, projects: listProjects() });
    }
    if (!existsSync(file)) {
      return json({ ok: false, error: `Project "${name}" was not found.` }, 404);
    }
    if (route === "POST /api/projects/delete") {
      try {
        unlinkSync(file);
      } catch {
        return json({ ok: false, error: "Could not delete the project." }, 500);
      }
      return json({ ok: true, projects: listProjects() });
    }
    try {
      const project: unknown = JSON.parse(readFileSync(file, "utf8"));
      return json({ ok: true, project });
    } catch {
      return json({ ok: false, error: "Could not read that project file." }, 500);
    }
  }

  if (route === "POST /api/layouts") {
    return handleCreateLayout(request);
  }

  if (route === "POST /api/trigger") {
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, 400);
    const deckId = typeof parsed.body.deckId === "string" ? parsed.body.deckId : "";
    const controlId = typeof parsed.body.controlId === "string" ? parsed.body.controlId : "";
    const result = triggerPad(deckId, controlId);
    if (!result.ok) return json({ ok: false, error: result.error }, result.status);
    return json({ ok: true, youAreLocal: auth.local, state: buildState() });
  }

  if (route === "POST /api/scene") {
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, 400);
    const sceneId = typeof parsed.body.sceneId === "string" ? parsed.body.sceneId : "";
    const result = triggerScene(sceneId);
    if (!result.ok) return json({ ok: false, error: result.error }, result.status);
    return json({ ok: true, youAreLocal: auth.local, state: buildState() });
  }

  if (route === "POST /api/taptempo") {
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, 400);
    const value = Number(parsed.body.value);
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      return json({ ok: false, error: "Tap tempo value must be from 0 to 1." }, 400);
    }
    const result = sendTapTempo(value);
    if (!result.ok) return json({ ok: false, error: result.error }, result.status);
    return json({ ok: true, youAreLocal: auth.local, state: buildState() });
  }

  if (route === "POST /api/cc") {
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, 400);
    const deckId = typeof parsed.body.deckId === "string" ? parsed.body.deckId : "";
    const controlId = typeof parsed.body.controlId === "string" ? parsed.body.controlId : "";
    const result = setFader(deckId, controlId, parsed.body.value);
    if (!result.ok) return json({ ok: false, error: result.error }, result.status);
    return json({ ok: true, youAreLocal: auth.local, state: buildState() });
  }

  if (route === "POST /api/xy") {
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, 400);
    const deckId = typeof parsed.body.deckId === "string" ? parsed.body.deckId : "";
    const controlId = typeof parsed.body.controlId === "string" ? parsed.body.controlId : "";
    const result = setXY(deckId, controlId, parsed.body.x, parsed.body.y);
    if (!result.ok) return json({ ok: false, error: result.error }, result.status);
    return json({ ok: true, youAreLocal: auth.local, state: buildState() });
  }

  if (route === "POST /api/color") {
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, 400);
    const deckId = typeof parsed.body.deckId === "string" ? parsed.body.deckId : "";
    const controlId = typeof parsed.body.controlId === "string" ? parsed.body.controlId : "";
    const result = setColor(deckId, controlId, parsed.body.rgb);
    if (!result.ok) return json({ ok: false, error: result.error }, result.status);
    return json({ ok: true, youAreLocal: auth.local, state: buildState() });
  }

  if (route === "GET /api/dmx/state") {
    return json({ ok: true, youAreLocal: auth.local, state: dmx.snapshot(), status: dmx.status() });
  }

  if (route === "GET /api/dmx/library") {
    return json({ ok: true, ...fixtureLibraryCatalog() });
  }

  if (route === "POST /api/dmx/action") {
    // Any paired device may operate DMX, like the pads and faders on the phone remote.
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, 400);
    const action = typeof parsed.body.action === "string" ? parsed.body.action : "";
    const payload = { ...parsed.body };
    delete payload.action;
    const result = dmx.applyAction(action, payload);
    if (!result.ok) return json({ ok: false, error: result.error }, 400);
    return json({ ok: true, youAreLocal: true, result, state: dmx.snapshot(), status: dmx.status() });
  }

  return json({ ok: false, error: "Not found." }, 404);
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".apk": "application/vnd.android.package-archive",
  ".exe": "application/vnd.microsoft.portable-executable",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

/** Shown at /dmx when the DMX feature switch is off. It has no external files. */
function dmxDisabledPage(): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>VoidCtrl DMX</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0c10;color:#e9ecf1;font:16px/1.5 system-ui,sans-serif;text-align:center;padding:24px}a{color:#b388ff}h1{font-size:1.4rem;margin:0 0 8px}p{margin:6px 0}</style>
</head>
<body>
<main>
<h1>VoidCtrl DMX is off</h1>
<p>This copy of VoidCtrl has the DMX feature turned off.</p>
<p><a href="/">Back to VoidCtrl</a></p>
</main>
</body>
</html>`;
  return new Response(html, {
    status: 403,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

function serveStatic(pathname: string, method: string): Response {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  if (decoded === "/") decoded = "/index.html";
  if (decoded === "/dmx" || decoded === "/dmx/") decoded = "/dmx.html";

  const filePath = path.resolve(publicDir, `.${decoded}`);
  const rootPrefix = publicDir.endsWith(path.sep) ? publicDir : `${publicDir}${path.sep}`;
  if (filePath !== publicDir && !filePath.startsWith(rootPrefix)) {
    return new Response("Not found", { status: 404 });
  }

  // The DMX page and its files are part of the DMX feature switch.
  // Lowercase so /DMX cannot reach them on Windows.
  if (!dmxEnabled) {
    const lower = decoded.toLowerCase();
    if (lower === "/dmx" || lower === "/dmx/" || lower === "/dmx.html") return dmxDisabledPage();
    if (lower === "/dmx.css" || lower === "/dmx.js") return new Response("Not found", { status: 404 });
  }

  const headers: Record<string, string> = {
    "content-type": MIME_TYPES[path.extname(decoded).toLowerCase()] ?? "application/octet-stream",
    "cache-control": "no-cache",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  };
  if (decoded === "/sw.js") headers["service-worker-allowed"] = "/";
  const extension = path.extname(decoded).toLowerCase();
  if (extension === ".apk") {
    headers["content-disposition"] = 'attachment; filename="VoidCTRL-Android.apk"';
  } else if (extension === ".exe") {
    headers["content-disposition"] = 'attachment; filename="VoidCTRL.exe"';
  }

  // A compiled copy of the app can serve itself, even without a public folder.
  if (packaged && decoded === "/VoidCTRL.exe") {
    const self = Bun.file(process.execPath);
    if (method === "HEAD") {
      headers["content-length"] = String(self.size);
      return new Response(null, { status: 200, headers });
    }
    return new Response(self, { status: 200, headers });
  }

  let file: ReturnType<typeof Bun.file> | null = null;
  let isFile = false;
  try {
    isFile = existsSync(filePath) && statSync(filePath).isFile();
  } catch {
    isFile = false;
  }
  if (isFile) {
    file = Bun.file(filePath);
  } else {
    const embedded = EMBEDDED_PUBLIC[decoded];
    if (embedded) file = Bun.file(embedded);
  }
  if (!file) return new Response("Not found", { status: 404 });

  if (method === "HEAD") {
    headers["content-length"] = String(file.size);
    return new Response(null, { status: 200, headers });
  }
  return new Response(file, { status: 200, headers });
}

function handleSocketMessage(ws: Ws, raw: string | Buffer): void {
  let message: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(String(raw));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
    message = parsed as Record<string, unknown>;
  } catch {
    return;
  }

  const deckId = typeof message.deckId === "string" ? message.deckId : "";
  const controlId = typeof message.controlId === "string" ? message.controlId : "";

  if (message.type === "trigger") {
    const result = triggerPad(deckId, controlId);
    if (!result.ok) sendSocketError(ws, message.requestId, result.error, { kind: "trigger" });
    else sendSocketAck(ws, message.requestId);
    return;
  }

  if (message.type === "scene") {
    const sceneId = typeof message.sceneId === "string" ? message.sceneId : "";
    const result = triggerScene(sceneId);
    if (!result.ok) sendSocketError(ws, message.requestId, result.error, { kind: "scene", sceneId });
    else sendSocketAck(ws, message.requestId);
    return;
  }

  if (message.type === "fader") {
    const result = setFader(deckId, controlId, message.value);
    if (!result.ok) {
      sendSocketError(ws, message.requestId, result.error, { kind: "fader", deckId, controlId });
    }
    return;
  }

  if (message.type === "xy") {
    const result = setXY(deckId, controlId, message.x, message.y);
    if (!result.ok) {
      sendSocketError(ws, message.requestId, result.error, { kind: "xy", deckId, controlId });
    }
    return;
  }

  if (message.type === "color") {
    const result = setColor(deckId, controlId, message.rgb);
    if (!result.ok) {
      sendSocketError(ws, message.requestId, result.error, { kind: "color", deckId, controlId });
    }
    return;
  }

  if (message.type === "ping") {
    try {
      ws.send(JSON.stringify({ type: "pong", at: Date.now() }));
    } catch {
      // Ignore a closed socket.
    }
  }
}

function localUrl(): string {
  if (bindHost === "0.0.0.0" || bindHost === "::") return `http://localhost:${port}`;
  const host = bindHost.includes(":") ? `[${bindHost}]` : bindHost;
  return `http://${host}:${port}`;
}

function findWindowsAppBrowser(): string | null {
  const roots = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA];
  const relativePaths = [
    ["Microsoft", "Edge", "Application", "msedge.exe"],
    ["Google", "Chrome", "Application", "chrome.exe"],
  ];
  for (const root of roots) {
    if (!root) continue;
    for (const parts of relativePaths) {
      const candidate = path.join(root, ...parts);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function pickFreeLocalPort(): number {
  try {
    const probe = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        return new Response("ok");
      },
    });
    const picked = probe.port;
    probe.stop(true);
    if (picked) return picked;
  } catch {
    // Fall through to a fixed fallback port.
  }
  return 4399;
}

// Open VoidCTRL in its own app window, without browser tabs or an address bar.
// Returns the local debug port used to know when the window is still open.
function openBrowser(url: string): number | null {
  if (noOpen) return null;
  try {
    if (process.platform === "win32") {
      const browser = findWindowsAppBrowser();
      if (browser) {
        const profileDir = path.join(dataDir, "app-window");
        mkdirSync(profileDir, { recursive: true });
        const watchPort = pickFreeLocalPort();
        const args = [
          browser,
          `--app=${url}`,
          `--user-data-dir=${profileDir}`,
          "--window-size=1320,880",
          "--no-first-run",
          "--no-default-browser-check",
          "--disable-features=msEdgeOnRamp",
          `--remote-debugging-port=${watchPort}`,
        ];
        Bun.spawn(args, { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
        return watchPort;
      }
      Bun.spawn(["cmd", "/c", "start", "", url], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    } else if (process.platform === "darwin") {
      Bun.spawn(["open", url], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    } else {
      Bun.spawn(["xdg-open", url], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    }
  } catch {
    // The URL is printed in the terminal too.
  }
  return null;
}

async function watchAppWindow(watchPort: number): Promise<void> {
  const isOpen = async (): Promise<boolean> => {
    try {
      const response = await fetch(`http://127.0.0.1:${watchPort}/json/version`, {
        signal: AbortSignal.timeout(800),
      });
      return response.ok;
    } catch {
      return false;
    }
  };

  let started = false;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await Bun.sleep(500);
    if (await isOpen()) {
      started = true;
      break;
    }
  }
  if (!started) return;

  let misses = 0;
  while (!shuttingDown) {
    await Bun.sleep(1500);
    if (await isOpen()) {
      misses = 0;
    } else {
      misses += 1;
      if (misses >= 2) {
        shutdown();
        return;
      }
    }
  }
}

async function isRunningVoidCtrl(targetPort: number): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${targetPort}/`, { signal: AbortSignal.timeout(1000) });
    if (!response.ok) return false;
    const html = await response.text();
    return html.includes("VoidCTRL");
  } catch {
    return false;
  }
}

async function startServer() {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      return Bun.serve<WsData>({
  hostname: bindHost,
  port,
  maxRequestBodySize: MAX_UPDATE_BYTES + 8 * 1024 * 1024,
  async fetch(request, srv) {
    const url = new URL(request.url);

    if (url.pathname === "/ws") {
      const auth = authorize(request, url, srv);
      if (!auth.ok) return new Response("Pairing code needed", { status: 401 });
      const upgraded = srv.upgrade(request, { data: { clientId: crypto.randomUUID() } });
      if (upgraded) return;
      return new Response("WebSocket upgrade failed", { status: 400 });
    }

    if (url.pathname.startsWith("/api/")) {
      return handleApi(request, url, srv);
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
    }

    return serveStatic(url.pathname, request.method);
  },
  websocket: {
    open(ws) {
      clients.add(ws);
      broadcastState();
      if (dmxEnabled) {
        try {
          ws.send(JSON.stringify(dmxMessage()));
        } catch {
          // The client may have closed already.
        }
      }
    },
    close(ws) {
      clients.delete(ws);
      broadcastState();
    },
    message(ws, raw) {
      handleSocketMessage(ws, raw);
    },
  },
  error(error) {
    console.error("Server error:", error);
    return Response.json({ ok: false, error: "Server error." }, { status: 500 });
  },
      });
    } catch (error) {
      const inUse = (error as { code?: string }).code === "EADDRINUSE";
      if (!inUse) throw error;
      if (await isRunningVoidCtrl(port)) {
        console.log(`  VoidCTRL is already running. Opening ${localUrl()} ...`);
        openBrowser(localUrl());
        await Bun.sleep(1500);
        process.exit(0);
      }
      port += 1;
    }
  }
  throw new Error(`Could not find a free port near ${port}.`);
}

const server = await startServer();

if (dmxEnabled) dmx.start();
refreshMidi();
await refreshPairing(true);
if (bindHost === "0.0.0.0" || bindHost === "::") startDiscovery();
broadcastState();

const cardTimer = setInterval(() => {
  if (refreshMidi()) broadcastState();
}, 2000);

const pairingTimer = setInterval(() => {
  void refreshPairing().then((changed) => {
    if (changed) broadcastState();
  });
}, 8000);

console.log("");
console.log("  VOIDCTRL - Build, Map, Control");
console.log(`  This computer: ${localUrl()}`);
if (pairing.urls.length > 0) {
  console.log(`  Phone on the same Wi-Fi: ${pairing.urls[0].url}`);
  console.log(`  Pairing code: ${pairing.code}`);
} else {
  console.log("  Phone remote: connect this computer to Wi-Fi or Ethernet, then reload.");
}
if (config.protocol === "osc") {
  console.log(`  OSC: sending to ${config.oscHost}:${config.oscPort}`);
} else if (midi.isOpen) {
  console.log(`  MIDI: connected to "${midi.currentName}" (channel ${config.channel})`);
} else {
  console.log(`  MIDI: ${missingPortMessage()}`);
}
if (config.protocol === "midi" && midi.supported && !portsCache.some((item) => isLoopbackPortName(item.name))) {
  console.log("  Need a virtual MIDI port? Install loopMIDI: https://www.tobias-erichsen.de/software/loopmidi.html");
}
if (dmxEnabled) {
  console.log(`  VoidCtrl DMX: ${localUrl()}/dmx`);
  if (dmx.state.output.enabled) {
    console.log(
      `  Art-Net: universe ${dmx.state.output.universe + 1}, sending to ${dmx.state.output.host}:${dmx.state.output.port} at ${dmx.state.output.fps} fps`,
    );
  } else {
    console.log("  Art-Net: off. Turn it on in VoidCtrl DMX.");
  }
} else {
  console.log("  VoidCtrl DMX: off (VOIDCTRL_DMX=off or --no-dmx).");
}
console.log("");

setTimeout(() => {
  const watchPort = openBrowser(localUrl());
  appWindowPort = watchPort;
  if (watchPort) {
    // Stop the local server when the user closes the app window.
    void watchAppWindow(watchPort);
  }
}, 350);

let shuttingDown = false;
function shutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(cardTimer);
  clearInterval(pairingTimer);
  persistNow();
  try {
    server.stop(true);
  } catch {
    // Server may already be closed.
  }
  dmx.stop();
  midi.close();
  osc.close();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.on("exit", () => {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  midi.close();
  osc.close();
  dmx.stop();
});
