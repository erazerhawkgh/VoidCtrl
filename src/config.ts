import { DEFAULT_UPDATE_URL, normalizeUpdateUrl } from "./update.ts";

export type ControlType = "pad" | "fader" | "knob" | "xy" | "toggle" | "color";
export type ControlSize = "sm" | "md" | "lg" | "custom";
export type OscArgType = "f" | "i";
export type ColorMode = "rgb" | "hsv";
export type TargetId = "resolume" | "madmapper" | "other";
export const CONTROL_TYPES: ControlType[] = ["pad", "fader", "knob", "xy", "toggle", "color"];
export const OSC_MESSAGE_LIMIT = 6;

/** One OSC message a control sends. Values scale from min (0%) to max (100%). */
export interface OscMessage {
  address: string;
  type: OscArgType;
  min: number;
  max: number;
  /** Extra OSC destination id. Omitted means the main destination. */
  destination?: string;
}

/** An extra app that receives OSC, for example a second visual program on another PC. */
export interface OscDestination {
  id: string;
  name: string;
  host: string;
  port: number;
}
export type OutputProtocol = "midi" | "osc";
export const DEFAULT_OSC_HOST = "127.0.0.1";
export const DEFAULT_OSC_PORT = 8010;
export const DEFAULT_OSC_PORTS: Record<TargetId, number> = {
  resolume: 7000,
  madmapper: 8010,
  other: 8010,
};

export function defaultOscPort(target: TargetId): number {
  return DEFAULT_OSC_PORTS[target];
}
export const DEFAULT_TARGET: TargetId = "other";
export const TARGETS: { id: TargetId; label: string }[] = [
  { id: "resolume", label: "Resolume" },
  { id: "madmapper", label: "MadMapper" },
  { id: "other", label: "Other" },
];

export function isTargetId(value: unknown): value is TargetId {
  return value === "resolume" || value === "madmapper" || value === "other";
}

export interface Control {
  id: string;
  type: ControlType;
  label: string;
  /** MIDI note for pads and toggles, MIDI CC number for sliders and knobs. Null for OSC-only controls. */
  midi: number | null;
  /** Main value, 0-127. XY pads store the X axis here. Always 0 for pads and colours. */
  value: number;
  /** XY Y axis, 0-127. */
  value2?: number;
  /** Colour picker colour in RGB, 0-255 each. */
  rgb?: [number, number, number];
  /** Colour picker output mode. RGB is the default. */
  colorMode?: ColorMode;
  /** Custom OSC output messages. Defaults follow the control type and position. */
  messages?: OscMessage[];
  /** Tile size on the stage. Medium is the default and is not stored. */
  size?: ControlSize;
  /** Custom tile width in pixels, used when size is "custom". */
  width?: number;
  /** Custom tile height in pixels, used when size is "custom". */
  height?: number;
  /** Free position X in pixels from the group start, snapped to the 4 px grid. Used when size is "custom". */
  x?: number;
  /** Free position Y in pixels from the group top, snapped to the 4 px grid. Used when size is "custom". */
  y?: number;
  /** Custom accent colour as #rrggbb. The default colour comes from the control type. */
  accent?: string;
  /** Master controls stay visible on every layout. */
  pinned?: boolean;
  /** A locked slider keeps its value. Changes are rejected until it is unlocked. */
  locked?: boolean;
}

export interface Deck {
  id: string;
  name: string;
  controls: Control[];
  /** Which layout template made this layout, if any. */
  template?: TemplateId;
}

/** A scene fires a chosen set of pads together, for example pads 1, 5, and 9. */
/** A slider value saved in a scene. The scene moves the slider to this value when it fires. */
export interface SceneSlider {
  deckId: string;
  controlId: string;
  /** Saved slider value, 0-127. */
  value: number;
}

export interface Scene {
  id: string;
  name: string;
  padIds: string[];
  /** Sliders that move to a saved value when the scene fires. Locked sliders are skipped. */
  sliders?: SceneSlider[];
}

export interface Config {
  version: 2;
  target: TargetId;
  protocol: OutputProtocol;
  portName: string | null;
  oscHost: string;
  oscPort: number;
  channel: number;
  remoteCode: string;
  decks: Deck[];
  scenes: Scene[];
  /** Extra OSC apps for macros that span several programs. */
  destinations: OscDestination[];
  /** Direct link to the newest VoidCTRL.exe, used by "Update now" in Settings. */
  updateUrl: string;
}

export const MAX_DECKS = 8;
export const MAX_CONTROLS_PER_DECK = 32;
export const MAX_SCENES = 12;
export const MAX_DESTINATIONS = 4;
export const MAX_SCENE_PADS = 32;
export const MAX_SCENE_SLIDERS = 32;
export const LABEL_MAX = 28;
export const DECK_NAME_MAX = 28;
export const SCENE_NAME_MAX = 28;

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ID_RE = /^[A-Za-z0-9_-]{1,48}$/;

export function randomToken(length: number): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const byte of bytes) out += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  return out;
}

export function randomId(prefix: string): string {
  return `${prefix}_${randomToken(8).toLowerCase()}`;
}

export function randomCode(): string {
  return randomToken(8);
}

export function normalizeCode(input: unknown): string {
  return String(input ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function formatCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

export function cleanText(input: unknown, max: number): string {
  return String(input ?? "").replace(/\s+/g, " ").trim().slice(0, max).trim();
}

function validId(value: unknown): value is string {
  return typeof value === "string" && ID_RE.test(value);
}

function intInRange(value: unknown, min: number, max: number): number | null {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

const OSC_ADDRESS_RE = /^\/[^\s\u0000-\u001f\u007f]{0,79}$/;

export function controlNeedsMidi(type: ControlType): boolean {
  return type === "pad" || type === "toggle" || type === "fader" || type === "knob";
}

/** Number of OSC values a control sends: XY uses 2, colour uses 3, others use 1 (or more addresses). */
export function controlValueSlots(type: ControlType): number {
  if (type === "xy") return 2;
  if (type === "color") return 3;
  return 1;
}

/** Default OSC messages for a control, based on its type and place in the layout. */
export function defaultOscMessages(deck: Deck, control: Control): OscMessage[] {
  const kind =
    control.type === "pad"
      ? "cue"
      : control.type === "fader"
        ? "fader"
        : control.type === "knob"
          ? "knob"
          : control.type === "toggle"
            ? "toggle"
            : control.type;
  const sameKind = deck.controls.filter((item) => item.type === control.type);
  const position = Math.max(0, sameKind.findIndex((item) => item.id === control.id)) + 1;
  if (control.type === "xy") {
    return [
      { address: `/voidctrl/xy/${position}/x`, type: "f", min: 0, max: 1 },
      { address: `/voidctrl/xy/${position}/y`, type: "f", min: 0, max: 1 },
    ];
  }
  if (control.type === "color") {
    const channels = control.colorMode === "hsv" ? ["h", "s", "v"] : ["r", "g", "b"];
    return channels.map((channel) => ({
      address: `/voidctrl/color/${position}/${channel}`,
      type: "f" as const,
      min: 0,
      max: 1,
    }));
  }
  if (control.type === "pad") return [{ address: `/voidctrl/${kind}/${position}`, type: "i", min: 1, max: 1 }];
  if (control.type === "toggle") return [{ address: `/voidctrl/${kind}/${position}`, type: "i", min: 0, max: 1 }];
  return [{ address: `/voidctrl/${kind}/${position}`, type: "f", min: 0, max: 1 }];
}

export function validateOscMessages(input: unknown, type: ControlType): OscMessage[] | null {
  if (!Array.isArray(input)) return null;
  if (input.length > OSC_MESSAGE_LIMIT) return null;
  const cleaned: OscMessage[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const source = raw as Record<string, unknown>;
    const address = typeof source.address === "string" ? source.address.trim() : "";
    if (!OSC_ADDRESS_RE.test(address)) return null;
    const msgType: OscArgType = source.type === "i" ? "i" : source.type === "f" ? "f" : ("" as OscArgType);
    if (msgType !== "i" && msgType !== "f") return null;
    const min = Number(source.min ?? 0);
    const max = Number(source.max ?? 1);
    if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
    if (Math.abs(min) > 1e9 || Math.abs(max) > 1e9) return null;
    const message: OscMessage = { address, type: msgType, min, max };
    if (validId(source.destination)) message.destination = source.destination;
    cleaned.push(message);
  }
  if (cleaned.length === 0) return null;
  if (type === "xy" && cleaned.length < 2) return null;
  if (type === "color" && cleaned.length < 3) return null;
  return cleaned;
}

/** Checks extra OSC destinations: name, host, and port. */
export function validateDestinations(
  input: unknown,
): { ok: true; destinations: OscDestination[] } | { ok: false; error: string } {
  if (input === undefined || input === null) return { ok: true, destinations: [] };
  if (!Array.isArray(input)) return { ok: false, error: "Extra apps must be a list." };
  if (input.length > MAX_DESTINATIONS) {
    return { ok: false, error: `You can add up to ${MAX_DESTINATIONS} extra apps.` };
  }
  const seen = new Set<string>();
  const destinations: OscDestination[] = [];
  for (let index = 0; index < input.length; index += 1) {
    const raw = input[index];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { ok: false, error: `Extra app ${index + 1} is not valid.` };
    }
    const source = raw as Record<string, unknown>;
    const name = cleanText(source.name, 20) || `App ${index + 1}`;
    const host = typeof source.host === "string" ? source.host.trim().slice(0, 100) : "";
    if (!host || /\s/.test(host)) {
      return { ok: false, error: `Enter a host for "${name}", for example 192.168.1.30.` };
    }
    const port = intInRange(source.port, 1, 65535);
    if (port === null) {
      return { ok: false, error: `Choose an OSC port from 1 to 65535 for "${name}".` };
    }
    let id = validId(source.id) && !seen.has(source.id) ? source.id : randomId("o");
    while (seen.has(id)) id = randomId("o");
    seen.add(id);
    destinations.push({ id, name, host, port });
  }
  return { ok: true, destinations };
}

/** The OSC messages a control sends right now: custom messages, or the defaults. */
export function oscMessagesFor(deck: Deck, control: Control): OscMessage[] {
  const custom = validateOscMessages(control.messages, control.type);
  return custom ?? defaultOscMessages(deck, control);
}

export function defaultConfig(): Config {
  return {
    version: 2,
    target: DEFAULT_TARGET,
    protocol: "midi",
    portName: null,
    oscHost: DEFAULT_OSC_HOST,
    oscPort: DEFAULT_OSC_PORT,
    channel: 1,
    remoteCode: randomCode(),
    decks: [
      {
        id: "d_cues",
        name: "Cues",
        controls: Array.from({ length: 8 }, (_, i) => ({
          id: `c_cue_${i + 1}`,
          type: "pad" as const,
          label: `Cue ${i + 1}`,
          midi: 36 + i,
          value: 0,
        })),
      },
    ],
    scenes: [],
    destinations: [],
    updateUrl: DEFAULT_UPDATE_URL,
  };
}

export type ValidateDecksResult =
  | { ok: true; decks: Deck[] }
  | { ok: false; error: string };

export function validateDecks(input: unknown): ValidateDecksResult {
  if (!Array.isArray(input) || input.length < 1) {
    return { ok: false, error: "Add at least one layout." };
  }
  if (input.length > MAX_DECKS) {
    return { ok: false, error: `You can have up to ${MAX_DECKS} layouts.` };
  }

  const deckIds = new Set<string>();
  const controlIds = new Set<string>();
  const padNumbers = new Map<number, string>();
  const faderNumbers = new Map<number, string>();
  const decks: Deck[] = [];

  for (let di = 0; di < input.length; di++) {
    const rawDeck = input[di] as Record<string, unknown> | null;
    if (!rawDeck || typeof rawDeck !== "object" || Array.isArray(rawDeck)) {
      return { ok: false, error: `Layout ${di + 1} is not valid.` };
    }

    const name = cleanText(rawDeck.name, DECK_NAME_MAX) || `Layout ${di + 1}`;
    const rawControls = rawDeck.controls;
    if (!Array.isArray(rawControls) || rawControls.length < 1) {
      return { ok: false, error: `"${name}" needs at least one pad or fader.` };
    }
    if (rawControls.length > MAX_CONTROLS_PER_DECK) {
      return {
        ok: false,
        error: `"${name}" has too many controls. The limit is ${MAX_CONTROLS_PER_DECK}.`,
      };
    }

    let deckId = validId(rawDeck.id) && !deckIds.has(rawDeck.id) ? rawDeck.id : randomId("d");
    while (deckIds.has(deckId)) deckId = randomId("d");
    deckIds.add(deckId);

    const controls: Control[] = [];
    for (let ci = 0; ci < rawControls.length; ci++) {
      const raw = rawControls[ci] as Record<string, unknown> | null;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return { ok: false, error: `Control ${ci + 1} in "${name}" is not valid.` };
      }

      const type: ControlType | null = CONTROL_TYPES.includes(raw.type as ControlType)
        ? (raw.type as ControlType)
        : null;
      if (!type) {
        return {
          ok: false,
          error: `Control ${ci + 1} in "${name}" must be a pad, slider, knob, XY pad, toggle, or colour picker.`,
        };
      }

      const defaultWord =
        type === "pad"
          ? "Pad"
          : type === "fader"
            ? "Slider"
            : type === "knob"
              ? "Knob"
              : type === "xy"
                ? "XY"
                : type === "toggle"
                  ? "Toggle"
                  : "Colour";
      const label = cleanText(raw.label, LABEL_MAX) || `${defaultWord} ${ci + 1}`;

      const isNoteType = type === "pad" || type === "toggle";
      let midi: number | null = null;
      if (controlNeedsMidi(type)) {
        const parsedMidi = intInRange(raw.midi, 0, 127);
        if (parsedMidi === null) {
          return {
            ok: false,
            error: `"${label}" needs a ${isNoteType ? "note" : "CC"} number from 0 to 127.`,
          };
        }
        const numbers = isNoteType ? padNumbers : faderNumbers;
        const clash = numbers.get(parsedMidi);
        if (clash) {
          return {
            ok: false,
            error: `${isNoteType ? "Note" : "CC"} ${parsedMidi} is used by both "${clash}" and "${label}". Give each ${isNoteType ? "pad or toggle" : "slider or knob"} its own number.`,
          };
        }
        numbers.set(parsedMidi, label);
        midi = parsedMidi;
      }

      let controlId = validId(raw.id) && !controlIds.has(raw.id) ? raw.id : randomId("c");
      while (controlIds.has(controlId)) controlId = randomId("c");
      controlIds.add(controlId);

      const clampInt = (input: unknown, min: number, max: number, fallback: number): number => {
        const n = Number(input);
        return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
      };

      const control: Control = { id: controlId, type, label, midi, value: 0 };
      if (type === "fader" || type === "knob") {
        control.value = clampInt(raw.value, 0, 127, 0);
      } else if (type === "toggle") {
        control.value = Number(raw.value) >= 64 ? 127 : 0;
      } else if (type === "xy") {
        control.value = clampInt(raw.value, 0, 127, 64);
        control.value2 = clampInt(raw.value2, 0, 127, 64);
      } else if (type === "color") {
        const source = Array.isArray(raw.rgb) ? raw.rgb : [];
        control.rgb = [
          clampInt(source[0], 0, 255, 179),
          clampInt(source[1], 0, 255, 136),
          clampInt(source[2], 0, 255, 255),
        ];
        control.colorMode = raw.colorMode === "hsv" ? "hsv" : "rgb";
      }

      if (raw.messages !== undefined) {
        const checkedMessages = validateOscMessages(raw.messages, type);
        if (!checkedMessages) {
          return {
            ok: false,
            error: `"${label}" has an OSC message that is not valid. Check that the address starts with /, the type, and the value range.`,
          };
        }
        control.messages = checkedMessages;
      }

      if (raw.pinned === true) control.pinned = true;
      if (raw.locked === true && (type === "fader" || type === "knob")) control.locked = true;
      if (raw.size === "sm" || raw.size === "lg" || raw.size === "custom") control.size = raw.size;
      if (control.size === "custom") {
        const sizeDefaults: Record<ControlType, [number, number]> = {
          pad: [160, 120],
          fader: [100, 240],
          knob: [110, 200],
          xy: [240, 240],
          toggle: [190, 60],
          color: [200, 80],
        };
        const [defaultWidth, defaultHeight] = sizeDefaults[type];
        control.width = clampInt(raw.width, 40, 600, defaultWidth);
        control.height = clampInt(raw.height, 40, 600, defaultHeight);
        if (typeof raw.x === "number" && Number.isFinite(raw.x)) control.x = clampInt(raw.x, 0, 4000, 0);
        if (typeof raw.y === "number" && Number.isFinite(raw.y)) control.y = clampInt(raw.y, 0, 4000, 0);
      }
      if (typeof raw.accent === "string" && /^#[0-9a-fA-F]{6}$/.test(raw.accent.trim())) {
        control.accent = raw.accent.trim().toLowerCase();
      }
      controls.push(control);
    }

    const deck: Deck = { id: deckId, name, controls };
    if (isTemplateId(rawDeck.template)) deck.template = rawDeck.template;
    decks.push(deck);
  }

  return { ok: true, decks };
}

export type ValidateScenesResult =
  | { ok: true; scenes: Scene[] }
  | { ok: false; error: string };

export function validateScenes(input: unknown, decks: Deck[]): ValidateScenesResult {
  if (!Array.isArray(input)) {
    return { ok: false, error: "Scenes must be a list." };
  }
  if (input.length > MAX_SCENES) {
    return { ok: false, error: `You can have up to ${MAX_SCENES} scenes.` };
  }

  const padIds = new Set<string>();
  const sliders = new Map<string, Control>();
  for (const deck of decks) {
    for (const control of deck.controls) {
      if (control.type === "pad") padIds.add(control.id);
      if (control.type === "fader" || control.type === "knob") sliders.set(`${deck.id}:${control.id}`, control);
    }
  }

  const sceneIds = new Set<string>();
  const scenes: Scene[] = [];
  for (let si = 0; si < input.length; si++) {
    const raw = input[si] as Record<string, unknown> | null;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { ok: false, error: `Scene ${si + 1} is not valid.` };
    }

    const name = cleanText(raw.name, SCENE_NAME_MAX) || `Scene ${si + 1}`;
    if (raw.padIds !== undefined && !Array.isArray(raw.padIds)) {
      return { ok: false, error: `"${name}" needs at least one pad or slider.` };
    }

    const picked: string[] = [];
    for (const rawId of Array.isArray(raw.padIds) ? raw.padIds : []) {
      if (typeof rawId !== "string" || !padIds.has(rawId)) {
        return { ok: false, error: `"${name}" uses a pad that does not exist. Pick its pads again.` };
      }
      if (!picked.includes(rawId)) picked.push(rawId);
    }
    if (picked.length > MAX_SCENE_PADS) {
      return { ok: false, error: `"${name}" has too many pads. The limit is ${MAX_SCENE_PADS}.` };
    }

    const savedSliders: SceneSlider[] = [];
    if (raw.sliders !== undefined) {
      if (!Array.isArray(raw.sliders)) {
        return { ok: false, error: `"${name}" has an invalid slider list.` };
      }
      for (const rawSlider of raw.sliders) {
        const entry = rawSlider as Record<string, unknown> | null;
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
          return { ok: false, error: `"${name}" has an invalid slider value.` };
        }
        const deckId = typeof entry.deckId === "string" ? entry.deckId : "";
        const controlId = typeof entry.controlId === "string" ? entry.controlId : "";
        if (!sliders.has(`${deckId}:${controlId}`)) {
          return { ok: false, error: `"${name}" uses a slider that does not exist. Pick its sliders again.` };
        }
        const value = Number(entry.value);
        if (!Number.isInteger(value) || value < 0 || value > 127) {
          return { ok: false, error: `"${name}" has a slider value outside 0 to 127.` };
        }
        if (savedSliders.some((item) => item.deckId === deckId && item.controlId === controlId)) continue;
        savedSliders.push({ deckId, controlId, value });
      }
      if (savedSliders.length > MAX_SCENE_SLIDERS) {
        return { ok: false, error: `"${name}" has too many sliders. The limit is ${MAX_SCENE_SLIDERS}.` };
      }
    }

    if (picked.length === 0 && savedSliders.length === 0) {
      return { ok: false, error: `"${name}" needs at least one pad or slider.` };
    }

    let sceneId = validId(raw.id) && !sceneIds.has(raw.id) ? raw.id : randomId("s");
    while (sceneIds.has(sceneId)) sceneId = randomId("s");
    sceneIds.add(sceneId);
    const scene: Scene = { id: sceneId, name, padIds: picked };
    if (savedSliders.length > 0) scene.sliders = savedSliders;
    scenes.push(scene);
  }

  return { ok: true, scenes };
}

/** Remove pads and sliders that no longer exist after a layout change. Scenes left empty are dropped. */
export function pruneScenes(decks: Deck[], scenes: Scene[]): Scene[] {
  const padIds = new Set<string>();
  const sliderKeys = new Set<string>();
  for (const deck of decks) {
    for (const control of deck.controls) {
      if (control.type === "pad") padIds.add(control.id);
      if (control.type === "fader" || control.type === "knob") sliderKeys.add(`${deck.id}:${control.id}`);
    }
  }
  const result: Scene[] = [];
  for (const scene of scenes) {
    const kept = scene.padIds.filter((id) => padIds.has(id));
    const keptSliders = (scene.sliders || []).filter((item) => sliderKeys.has(`${item.deckId}:${item.controlId}`));
    if (kept.length === 0 && keptSliders.length === 0) continue;
    const next: Scene = { ...scene, padIds: kept };
    if (keptSliders.length > 0) next.sliders = keptSliders;
    else delete next.sliders;
    result.push(next);
  }
  return result;
}

export function normalizeStoredConfig(raw: unknown): { config: Config; repaired: boolean } {
  const fallback = defaultConfig();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { config: fallback, repaired: true };
  }

  const source = raw as Record<string, unknown>;
  const target = isTargetId(source.target) ? source.target : fallback.target;
  const protocol: OutputProtocol =
    source.protocol === "osc" || source.protocol === "midi"
      ? source.protocol
      : target === "madmapper"
        ? "osc"
        : "midi";
  const channel = intInRange(source.channel, 1, 16) ?? 1;
  const portNameRaw = typeof source.portName === "string" ? source.portName.trim().slice(0, 100) : "";
  const portName = portNameRaw ? portNameRaw : null;
  const oscHostRaw = typeof source.oscHost === "string" ? source.oscHost.trim().slice(0, 100) : "";
  const oscHost = oscHostRaw && !/\s/.test(oscHostRaw) ? oscHostRaw : DEFAULT_OSC_HOST;
  const oscPort = intInRange(source.oscPort, 1, 65535) ?? defaultOscPort(target);
  const code = normalizeCode(source.remoteCode);
  const remoteCode = code.length === 8 ? code : fallback.remoteCode;
  const checkedDestinations = validateDestinations(source.destinations);
  const destinations = checkedDestinations.ok ? checkedDestinations.destinations : [];
  const updateUrl = normalizeUpdateUrl(source.updateUrl) ?? DEFAULT_UPDATE_URL;

  const checked = validateDecks(source.decks);
  if (!checked.ok) {
    return {
      config: {
        ...fallback,
        target,
        protocol,
        channel,
        portName,
        oscHost,
        oscPort,
        remoteCode,
        destinations,
        updateUrl,
        scenes: [],
      },
      repaired: true,
    };
  }

  let scenes: Scene[] = [];
  let scenesValid = true;
  if (source.scenes !== undefined) {
    const checkedScenes = validateScenes(source.scenes, checked.decks);
    if (checkedScenes.ok) scenes = checkedScenes.scenes;
    else scenesValid = false;
  }

  return {
    config: {
      version: 2,
      target,
      protocol,
      portName,
      oscHost,
      oscPort,
      channel,
      remoteCode,
      decks: checked.decks,
      scenes,
      destinations,
      updateUrl,
    },
    repaired: !scenesValid || !checkedDestinations.ok,
  };
}

const AUTO_PORT_PATTERN = /loop|voidctrl|resolume|arena|madmapper|virtual|iac|through/i;
const TARGET_PORT_PATTERN: Record<TargetId, RegExp> = {
  resolume: /resolume|arena/i,
  madmapper: /madmapper/i,
  other: /voidctrl/i,
};

export function isLoopbackPortName(name: string): boolean {
  return AUTO_PORT_PATTERN.test(name) && !/wavetable/i.test(name);
}

export function pickAutoPort<T extends { name: string }>(ports: T[], target: TargetId): T | undefined {
  const usable = ports.filter((port) => isLoopbackPortName(port.name));
  const preferred = usable.find((port) => TARGET_PORT_PATTERN[target].test(port.name));
  return preferred ?? usable[0];
}

export type TemplateId = "pads8" | "pads16" | "faders8" | "hybrid" | "madmapper";

export interface LayoutTemplate {
  id: TemplateId;
  name: string;
  tagline: string;
  pads: number;
  faders: number;
}

export const LAYOUT_TEMPLATES: LayoutTemplate[] = [
  {
    id: "pads8",
    name: "Cue pads",
    tagline: "8 pads for cues and scenes.",
    pads: 8,
    faders: 0,
  },
  {
    id: "pads16",
    name: "Cue grid",
    tagline: "16 pads for a bigger cue list.",
    pads: 16,
    faders: 0,
  },
  {
    id: "faders8",
    name: "Fader bank",
    tagline: "8 sliders for levels, strobe speed and more.",
    pads: 0,
    faders: 8,
  },
  {
    id: "hybrid",
    name: "Hybrid",
    tagline: "4 pads for cues and 6 sliders for live controls.",
    pads: 4,
    faders: 6,
  },
  {
    id: "madmapper",
    name: "MadMapper",
    tagline: "16 cue pads and 4 knobs for live controls.",
    pads: 16,
    faders: 4,
  },
];

export function isTemplateId(value: unknown): value is TemplateId {
  return LAYOUT_TEMPLATES.some((template) => template.id === value);
}

function takeFreeNumbers(start: number, count: number, used: Set<number>): number[] | null {
  const picked: number[] = [];
  for (let i = 0; i < 128 && picked.length < count; i++) {
    const n = (start + i) % 128;
    if (!used.has(n)) picked.push(n);
  }
  return picked.length === count ? picked : null;
}

function uniqueDeckName(base: string, decks: Deck[]): string {
  const names = new Set(decks.map((deck) => deck.name.toLowerCase()));
  if (!names.has(base.toLowerCase())) return base;
  for (let n = 2; n < 100; n++) {
    const suffix = ` ${n}`;
    const candidate = `${base.slice(0, DECK_NAME_MAX - suffix.length).trim()}${suffix}`;
    if (!names.has(candidate.toLowerCase())) return candidate;
  }
  return `${base.slice(0, DECK_NAME_MAX - 6)} ${randomToken(2)}`;
}

export type CreateDeckResult =
  | { ok: true; deck: Deck }
  | { ok: false; error: string };

export function createDeckFromTemplate(
  templateId: TemplateId,
  requestedName: unknown,
  existingDecks: Deck[],
): CreateDeckResult {
  const template = LAYOUT_TEMPLATES.find((item) => item.id === templateId);
  if (!template) return { ok: false, error: "That layout type does not exist." };
  if (existingDecks.length >= MAX_DECKS) {
    return { ok: false, error: `You can have up to ${MAX_DECKS} layouts. Delete one before adding another.` };
  }

  const usedNotes = new Set<number>();
  const usedCcs = new Set<number>();
  for (const deck of existingDecks) {
    for (const control of deck.controls) {
      if (control.midi === null) continue;
      if (control.type === "pad" || control.type === "toggle") usedNotes.add(control.midi);
      else if (control.type === "fader" || control.type === "knob") usedCcs.add(control.midi);
    }
  }

  const notes = takeFreeNumbers(36, template.pads, usedNotes);
  if (!notes) {
    return { ok: false, error: "There are not enough free MIDI notes left for this layout." };
  }
  const ccs = takeFreeNumbers(1, template.faders, usedCcs);
  if (!ccs) {
    return { ok: false, error: "There are not enough free MIDI CC numbers left for this layout." };
  }

  const padWord = template.id === "pads16" || template.id === "madmapper" ? "Cue" : "Pad";
  const faderWord = template.id === "madmapper" ? "Knob" : "Fader";
  const controls: Control[] = [];
  notes.forEach((midi, index) => {
    controls.push({
      id: randomId("c"),
      type: "pad",
      label: `${padWord} ${index + 1}`,
      midi,
      value: 0,
    });
  });
  ccs.forEach((midi, index) => {
    controls.push({
      id: randomId("c"),
      type: "fader",
      label: `${faderWord} ${index + 1}`,
      midi,
      value: 64,
    });
  });

  const requested = cleanText(requestedName, DECK_NAME_MAX);
  const baseName = requested || template.name;
  const deck: Deck = {
    id: randomId("d"),
    name: uniqueDeckName(baseName, existingDecks),
    controls,
    template: template.id,
  };

  return { ok: true, deck };
}
