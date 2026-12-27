// Data model for VoidCtrl DMX. Everything here is plain data so it can be
// stored in data/dmx.json, sent to the browser, and tested without sockets.

export const DMX_CHANNELS = 512;
export const MAX_FIXTURES = 64;
export const MAX_GROUPS = 16;
export const MAX_PALETTES = 24;
export const MAX_SCENES = 24;
export const MAX_CLIPS = 16;
export const MAX_CLIP_POINTS = 400_000;
export const CLIP_BARS_CHOICES = [1, 2, 4, 8, 16];
export const MAX_MODULATORS = 8;
export const MAX_PROFILE_CHANNELS = 64;
export const MAX_PALETTE_COLORS = 8;
export const MAX_CYCLE_BEATS = 64;

export type ChannelRole =
  | "unused"
  | "dimmer"
  | "red"
  | "green"
  | "blue"
  | "white"
  | "amber"
  | "uv"
  | "warmWhite"
  | "coldWhite"
  | "cyan"
  | "magenta"
  | "yellow"
  | "pan"
  | "panFine"
  | "tilt"
  | "tiltFine"
  | "zoom"
  | "strobe"
  | "shutter"
  | "colorWheel";

export const CHANNEL_ROLES: ChannelRole[] = [
  "unused",
  "dimmer",
  "red",
  "green",
  "blue",
  "white",
  "amber",
  "uv",
  "warmWhite",
  "coldWhite",
  "cyan",
  "magenta",
  "yellow",
  "pan",
  "panFine",
  "tilt",
  "tiltFine",
  "zoom",
  "strobe",
  "shutter",
  "colorWheel",
];

export type MovementMode = "none" | "circle" | "figure8" | "sweep" | "random";
export type IntensityMode = "steady" | "breathe" | "strobe" | "chase" | "pulse";
export type WaveCurve = "step" | "linear" | "sine" | "ease" | "exponential";
export type Distribution = "spread" | "mirror" | "alternate" | "centerOut" | "outsideIn" | "random";
export type ColorMode = "solid" | "spread" | "cycle";
export type ModSource = "sine" | "triangle" | "square" | "saw" | "noise";
export type ModTarget =
  | "dimmer"
  | "red"
  | "green"
  | "blue"
  | "white"
  | "amber"
  | "uv"
  | "warmWhite"
  | "coldWhite"
  | "cyan"
  | "magenta"
  | "yellow"
  | "pan"
  | "tilt"
  | "zoom";
export type Quantize = "immediate" | "beat" | "bar" | "4bars" | "8bars" | "16bars";

export const MOVEMENT_MODES: MovementMode[] = ["none", "circle", "figure8", "sweep", "random"];
export const INTENSITY_MODES: IntensityMode[] = ["steady", "breathe", "strobe", "chase", "pulse"];
export const WAVE_CURVES: WaveCurve[] = ["step", "linear", "sine", "ease", "exponential"];
export const DISTRIBUTIONS: Distribution[] = ["spread", "mirror", "alternate", "centerOut", "outsideIn", "random"];
export const COLOR_MODES: ColorMode[] = ["solid", "spread", "cycle"];
export const MOD_SOURCES: ModSource[] = ["sine", "triangle", "square", "saw", "noise"];
export const MOD_TARGETS: ModTarget[] = [
  "dimmer",
  "red",
  "green",
  "blue",
  "white",
  "amber",
  "uv",
  "warmWhite",
  "coldWhite",
  "cyan",
  "magenta",
  "yellow",
  "pan",
  "tilt",
  "zoom",
];
export const QUANTIZE_MODES: Quantize[] = ["immediate", "beat", "bar", "4bars", "8bars", "16bars"];
export const CYCLE_CHOICES = [0.25, 0.5, 1, 2, 4, 8, 16, 32];
export const TRANSITION_CHOICES = [0, 1, 2, 4, 8];

export interface FixtureProfile {
  id: string;
  name: string;
  channels: ChannelRole[];
  builtIn?: boolean;
}

export const BUILTIN_PROFILES: FixtureProfile[] = [
  {
    id: "rgb-par",
    name: "RGB PAR (3 ch)",
    builtIn: true,
    channels: ["red", "green", "blue"],
  },
  {
    id: "rgbw-par",
    name: "RGBW PAR (4 ch)",
    builtIn: true,
    channels: ["red", "green", "blue", "white"],
  },
  {
    id: "rgba-par",
    name: "RGBA PAR (4 ch)",
    builtIn: true,
    channels: ["red", "green", "blue", "amber"],
  },
  {
    id: "rgbwa-par",
    name: "RGBWA PAR (5 ch)",
    builtIn: true,
    channels: ["red", "green", "blue", "white", "amber"],
  },
  {
    id: "rgbwa-uv-par",
    name: "RGBWA+UV hex PAR (6 ch)",
    builtIn: true,
    channels: ["red", "green", "blue", "white", "amber", "uv"],
  },
  {
    id: "rgb-uv-par",
    name: "RGB+UV PAR (4 ch)",
    builtIn: true,
    channels: ["red", "green", "blue", "uv"],
  },
  {
    id: "rgb-cct-par",
    name: "RGB+CCT PAR (5 ch)",
    builtIn: true,
    channels: ["red", "green", "blue", "warmWhite", "coldWhite"],
  },
  {
    id: "cmy-3ch",
    name: "CMY colour module (3 ch)",
    builtIn: true,
    channels: ["cyan", "magenta", "yellow"],
  },
  {
    id: "ww-cw-2ch",
    name: "WW/CW tunable white (2 ch)",
    builtIn: true,
    channels: ["warmWhite", "coldWhite"],
  },
  {
    id: "dimmer-par",
    name: "Dimmer PAR (1 ch)",
    builtIn: true,
    channels: ["dimmer"],
  },
  {
    id: "moving-head-12ch",
    name: "Moving head RGBW (12 ch)",
    builtIn: true,
    channels: [
      "pan",
      "panFine",
      "tilt",
      "tiltFine",
      "dimmer",
      "red",
      "green",
      "blue",
      "white",
      "zoom",
      "strobe",
      "colorWheel",
    ],
  },
];

export type CalibrationPoint = "tl" | "tr" | "br" | "bl" | "center";
export const CALIBRATION_POINTS: readonly CalibrationPoint[] = ["tl", "tr", "br", "bl", "center"];

/** A pan/tilt position, 0 to 1. These are the coarse channel values; fine channels follow them. */
export interface PanTiltPoint {
  pan: number;
  tilt: number;
}

/**
 * Room-area calibration for one moving head.
 * tl, tr, br, and bl are the corners of the area the head may use, seen from
 * the back of the room: tl = back left, br = front right. center is optional.
 */
export interface FixtureCalibration {
  tl?: PanTiltPoint;
  tr?: PanTiltPoint;
  br?: PanTiltPoint;
  bl?: PanTiltPoint;
  center?: PanTiltPoint;
}

export interface DmxFixture {
  id: string;
  name: string;
  profileId: string;
  /** DMX start address, 1 to 512. */
  address: number;
  groupId: string | null;
  /** Room-area calibration, set in calibration mode. */
  calibration?: FixtureCalibration;
}

export interface Modulator {
  id: string;
  source: ModSource;
  target: ModTarget;
  speedHz: number;
  depth: number;
  /** Phase offset in cycles, 0 to 1. */
  phase: number;
  /** Phase spread across the fixtures in the group, 0 to 360 degrees. */
  spread: number;
  enabled: boolean;
}

export interface ColorLayer {
  mode: ColorMode;
  /** Palette steps per cycle when mode is "cycle". */
  cycleBeats: number;
  /** Phase spread across the fixtures in the group, 0 to 360 degrees. */
  phaseSpread: number;
}

export interface MovementLayer {
  mode: MovementMode;
  /** One full movement cycle every N beats. */
  cycleBeats: number;
  /** Movement size, 0 to 1, as a share of the allowed pan/tilt range. */
  amp: number;
  phaseSpread: number;
  distribution: Distribution;
  panMin: number;
  panMax: number;
  tiltMin: number;
  tiltMax: number;
}

export interface IntensityLayer {
  mode: IntensityMode;
  cycleBeats: number;
  /** 0 = no effect, 1 = full effect. */
  depth: number;
  phaseSpread: number;
  distribution: Distribution;
  curve: WaveCurve;
}

export interface DmxGroup {
  id: string;
  name: string;
  enabled: boolean;
  paletteId: string | null;
  color: ColorLayer;
  movement: MovementLayer;
  intensity: IntensityLayer;
  modulators: Modulator[];
}

export interface DmxPalette {
  id: string;
  name: string;
  colors: string[];
}

/** The layer settings a scene restores. Fixtures and groups keep their identity. */
export interface SceneLayer {
  enabled: boolean;
  paletteId: string | null;
  color: ColorLayer;
  movement: MovementLayer;
  intensity: IntensityLayer;
  modulators: Modulator[];
}

export interface DmxScene {
  id: string;
  name: string;
  layers: Record<string, SceneLayer>;
}

export interface DmxOutputSettings {
  enabled: boolean;
  host: string;
  port: number;
  fps: number;
  /** Art-Net port address, 0 to 15. This is the universe number shown as 1 to 16. */
  universe: number;
}

export interface DmxInputSettings {
  enabled: boolean;
  port: number;
  /** Art-Net input universe, 0 to 15. */
  universe: number;
}

/** One recorded value change: [beat offset from loop start, DMX value 0 to 255]. */
export type ClipPoint = [number, number];

export interface ClipTrack {
  /** DMX channel, 1 to 512. */
  channel: number;
  /** Sorted by beat. A saved loop always starts at beat 0. */
  points: ClipPoint[];
}

/** A loop recorded from Art-Net input. Each channel holds its value between points. */
export interface DmxClip {
  id: string;
  name: string;
  bars: number;
  beatsPerBar: number;
  /** Art-Net universe that was recorded, 0 to 15. */
  universe: number;
  tracks: ClipTrack[];
}

export interface DmxState {
  version: 1;
  rev: number;
  bpm: number;
  running: boolean;
  beatsPerBar: number;
  master: number;
  quantize: Quantize;
  transitionBeats: number;
  output: DmxOutputSettings;
  input: DmxInputSettings;
  fixtures: DmxFixture[];
  customProfiles: FixtureProfile[];
  groups: DmxGroup[];
  palettes: DmxPalette[];
  scenes: DmxScene[];
  clips: DmxClip[];
}

export type Result<T> = { ok: true } & T | { ok: false; error: string };

const ID_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

export function dmxId(prefix: string): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let suffix = "";
  for (const byte of bytes) suffix += ID_ALPHABET[byte % ID_ALPHABET.length];
  return `${prefix}_${suffix}`;
}

function cleanName(value: unknown, max: number): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max).trim();
}

const HEX_COLOR_RE = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/** Returns a lower-case #rrggbb colour, or null when the text is not a hex colour. */
export function normalizeHexColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = HEX_COLOR_RE.exec(value.trim());
  if (!match) return null;
  let hex = match[1].toLowerCase();
  if (hex.length === 3) hex = hex.split("").map((part) => part + part).join("");
  return `#${hex}`;
}

export function clipLoopBeats(clip: Pick<DmxClip, "bars" | "beatsPerBar">): number {
  return clip.bars * clip.beatsPerBar;
}

export function hexToRgb(hex: string): [number, number, number] {
  const match = HEX_COLOR_RE.exec(hex);
  if (!match) return [255, 255, 255];
  let value = match[1];
  if (value.length === 3) value = value.split("").map((part) => part + part).join("");
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

export function allProfiles(customProfiles: FixtureProfile[]): FixtureProfile[] {
  return [...BUILTIN_PROFILES, ...customProfiles];
}

export function findProfile(profileId: string, customProfiles: FixtureProfile[]): FixtureProfile | null {
  return allProfiles(customProfiles).find((profile) => profile.id === profileId) ?? null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function oneOf<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return typeof value === "string" && (options as readonly string[]).includes(value) ? (value as T) : fallback;
}

function numberIn(value: unknown, min: number, max: number, fallback: number): number {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function round(value: number, places = 4): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

function freshModulator(): Modulator {
  return {
    id: dmxId("m"),
    source: "sine",
    target: "dimmer",
    speedHz: 1.5,
    depth: 0.4,
    phase: 0,
    spread: 0,
    enabled: true,
  };
}

export function defaultMovement(): MovementLayer {
  return {
    mode: "none",
    cycleBeats: 4,
    amp: 0.6,
    phaseSpread: 180,
    distribution: "spread",
    panMin: 0.1,
    panMax: 0.9,
    tiltMin: 0.2,
    tiltMax: 0.8,
  };
}

export function defaultIntensity(): IntensityLayer {
  return {
    mode: "steady",
    cycleBeats: 2,
    depth: 0.7,
    phaseSpread: 180,
    distribution: "spread",
    curve: "sine",
  };
}

export function defaultColor(): ColorLayer {
  return { mode: "spread", cycleBeats: 4, phaseSpread: 0 };
}

export function defaultGroup(id: string, name: string): DmxGroup {
  return {
    id,
    name,
    enabled: true,
    paletteId: "pal_ultraviolet",
    color: defaultColor(),
    movement: defaultMovement(),
    intensity: defaultIntensity(),
    modulators: [],
  };
}

export function createDefaultDmxState(): DmxState {
  const palettes: DmxPalette[] = [
    { id: "pal_ultraviolet", name: "Ultraviolet", colors: ["#7c3cff", "#b388ff", "#2de2e6", "#ff4ecd"] },
    { id: "pal_ember", name: "Ember", colors: ["#ff5a1f", "#ff2d55", "#ffd166", "#ff3c00"] },
    { id: "pal_ice", name: "Ice", colors: ["#3a7bff", "#00e5ff", "#7cf7ff", "#ffffff"] },
    { id: "pal_acid", name: "Acid", colors: ["#a6ff00", "#00ff9d", "#f7ff00", "#00d4ff"] },
    { id: "pal_white", name: "White", colors: ["#ffffff"] },
  ];

  const wash = defaultGroup("g_wash", "Wash");
  wash.paletteId = "pal_ultraviolet";
  wash.color = { mode: "spread", cycleBeats: 4, phaseSpread: 0 };
  wash.intensity = {
    mode: "breathe",
    cycleBeats: 4,
    depth: 0.65,
    phaseSpread: 180,
    distribution: "spread",
    curve: "sine",
  };

  const spots = defaultGroup("g_spots", "Spots");
  spots.paletteId = "pal_ember";
  spots.color = { mode: "spread", cycleBeats: 4, phaseSpread: 0 };
  spots.movement = {
    mode: "circle",
    cycleBeats: 4,
    amp: 0.7,
    phaseSpread: 180,
    distribution: "spread",
    panMin: 0.15,
    panMax: 0.85,
    tiltMin: 0.25,
    tiltMax: 0.85,
  };
  spots.intensity = {
    mode: "steady",
    cycleBeats: 2,
    depth: 0.5,
    phaseSpread: 180,
    distribution: "spread",
    curve: "sine",
  };
  spots.modulators = [
    {
      id: "m_gentle_sine",
      source: "sine",
      target: "dimmer",
      speedHz: 1.5,
      depth: 0.25,
      phase: 0,
      spread: 180,
      enabled: true,
    },
  ];

  const fixtures: DmxFixture[] = [
    ...Array.from({ length: 4 }, (_, index): DmxFixture => ({
      id: `f_wash_${index + 1}`,
      name: `Wash ${index + 1}`,
      profileId: "rgb-par",
      address: 1 + index * 3,
      groupId: wash.id,
    })),
    ...Array.from({ length: 4 }, (_, index): DmxFixture => ({
      id: `f_spot_${index + 1}`,
      name: `Spot ${index + 1}`,
      profileId: "moving-head-12ch",
      address: 101 + index * 12,
      groupId: spots.id,
    })),
  ];

  return {
    version: 1,
    rev: 1,
    bpm: 148,
    running: true,
    beatsPerBar: 4,
    master: 1,
    quantize: "bar",
    transitionBeats: 2,
    output: { enabled: false, host: "127.0.0.1", port: 6454, fps: 40, universe: 0 },
    input: { enabled: false, port: 6454, universe: 0 },
    fixtures,
    customProfiles: [],
    groups: [wash, spots],
    palettes,
    scenes: [],
    clips: [],
  };
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export function sanitizeProfile(input: unknown, existingId?: string): Result<{ profile: FixtureProfile }> {
  if (!isRecord(input)) return { ok: false, error: "The profile is not valid." };
  const name = cleanName(input.name, 48);
  if (!name) return { ok: false, error: "Give the profile a name." };
  if (BUILTIN_PROFILES.some((item) => item.id === existingId)) {
    return { ok: false, error: "Built-in profiles cannot be changed. Make a custom profile instead." };
  }
  if (!Array.isArray(input.channels) || input.channels.length < 1 || input.channels.length > MAX_PROFILE_CHANNELS) {
    return { ok: false, error: `A profile needs 1 to ${MAX_PROFILE_CHANNELS} channels.` };
  }
  const channels: ChannelRole[] = [];
  for (const raw of input.channels) {
    if (typeof raw !== "string" || !(CHANNEL_ROLES as string[]).includes(raw)) {
      return { ok: false, error: "Choose a valid role for every channel." };
    }
    channels.push(raw as ChannelRole);
  }
  if (channels.every((role) => role === "unused")) {
    return { ok: false, error: "Set at least one channel role." };
  }
  const id = existingId ?? dmxId("p");
  return { ok: true, profile: { id, name, channels } };
}

export function sanitizePalette(
  input: unknown,
  existingId?: string,
  existingCount = 0,
): Result<{ palette: DmxPalette }> {
  if (!isRecord(input)) return { ok: false, error: "The palette is not valid." };
  const name = cleanName(input.name, 24);
  if (!name) return { ok: false, error: "Give the palette a name." };
  if (!existingId && existingCount >= MAX_PALETTES) {
    return { ok: false, error: `You can have up to ${MAX_PALETTES} palettes.` };
  }
  if (!Array.isArray(input.colors) || input.colors.length < 1 || input.colors.length > MAX_PALETTE_COLORS) {
    return { ok: false, error: `A palette needs 1 to ${MAX_PALETTE_COLORS} colours.` };
  }
  const colors: string[] = [];
  for (const raw of input.colors) {
    const color = normalizeHexColor(raw);
    if (!color) return { ok: false, error: "Use hex colours such as #b388ff." };
    colors.push(color);
  }
  return { ok: true, palette: { id: existingId ?? dmxId("p"), name, colors } };
}

function sanitizeModulator(input: unknown, fallbackId: string): Result<{ modulator: Modulator }> {
  if (!isRecord(input)) return { ok: false, error: "The modulator is not valid." };
  const speedHz = numberIn(input.speedHz, 0.05, 20, 1.5);
  if (input.speedHz !== undefined && (Number(input.speedHz) < 0.05 || Number(input.speedHz) > 20)) {
    return { ok: false, error: "Modulator speed must be from 0.05 to 20 Hz." };
  }
  return {
    ok: true,
    modulator: {
      id: typeof input.id === "string" && /^[A-Za-z0-9_-]{1,48}$/.test(input.id) ? input.id : fallbackId,
      source: oneOf(input.source, MOD_SOURCES, "sine"),
      target: oneOf(input.target, MOD_TARGETS, "dimmer"),
      speedHz: round(speedHz, 3),
      depth: round(numberIn(input.depth, 0, 1, 0.4), 3),
      phase: round(numberIn(input.phase, 0, 1, 0), 3),
      spread: round(numberIn(input.spread, 0, 360, 0), 1),
      enabled: input.enabled !== false,
    },
  };
}

export function sanitizeColorLayer(input: unknown, base: ColorLayer): Result<{ color: ColorLayer }> {
  if (!isRecord(input)) return { ok: false, error: "The colour layer is not valid." };
  return {
    ok: true,
    color: {
      mode: oneOf(input.mode, COLOR_MODES, base.mode),
      cycleBeats: round(numberIn(input.cycleBeats, 0.0625, MAX_CYCLE_BEATS, base.cycleBeats), 4),
      phaseSpread: round(numberIn(input.phaseSpread, 0, 360, base.phaseSpread), 1),
    },
  };
}

export function sanitizeMovementLayer(input: unknown, base: MovementLayer): Result<{ movement: MovementLayer }> {
  if (!isRecord(input)) return { ok: false, error: "The movement layer is not valid." };
  const panMin = numberIn(input.panMin, 0, 1, base.panMin);
  const panMax = numberIn(input.panMax, 0, 1, base.panMax);
  const tiltMin = numberIn(input.tiltMin, 0, 1, base.tiltMin);
  const tiltMax = numberIn(input.tiltMax, 0, 1, base.tiltMax);
  if (panMin > panMax) return { ok: false, error: "Pan minimum must not be above pan maximum." };
  if (tiltMin > tiltMax) return { ok: false, error: "Tilt minimum must not be above tilt maximum." };
  return {
    ok: true,
    movement: {
      mode: oneOf(input.mode, MOVEMENT_MODES, base.mode),
      cycleBeats: round(numberIn(input.cycleBeats, 0.0625, MAX_CYCLE_BEATS, base.cycleBeats), 4),
      amp: round(numberIn(input.amp, 0, 1, base.amp), 3),
      phaseSpread: round(numberIn(input.phaseSpread, 0, 360, base.phaseSpread), 1),
      distribution: oneOf(input.distribution, DISTRIBUTIONS, base.distribution),
      panMin: round(panMin, 3),
      panMax: round(panMax, 3),
      tiltMin: round(tiltMin, 3),
      tiltMax: round(tiltMax, 3),
    },
  };
}

export function sanitizeIntensityLayer(input: unknown, base: IntensityLayer): Result<{ intensity: IntensityLayer }> {
  if (!isRecord(input)) return { ok: false, error: "The intensity layer is not valid." };
  return {
    ok: true,
    intensity: {
      mode: oneOf(input.mode, INTENSITY_MODES, base.mode),
      cycleBeats: round(numberIn(input.cycleBeats, 0.0625, MAX_CYCLE_BEATS, base.cycleBeats), 4),
      depth: round(numberIn(input.depth, 0, 1, base.depth), 3),
      phaseSpread: round(numberIn(input.phaseSpread, 0, 360, base.phaseSpread), 1),
      distribution: oneOf(input.distribution, DISTRIBUTIONS, base.distribution),
      curve: oneOf(input.curve, WAVE_CURVES, base.curve),
    },
  };
}

export interface GroupContext {
  paletteIds: Set<string>;
}

/** Merges a partial group edit into a base group and validates the result. */
export function applyGroupPatch(base: DmxGroup, patch: unknown, context: GroupContext): Result<{ group: DmxGroup }> {
  if (!isRecord(patch)) return { ok: false, error: "The group update is not valid." };
  const next: DmxGroup = structuredClone(base);

  if ("name" in patch) {
    const name = cleanName(patch.name, 28);
    if (!name) return { ok: false, error: "Give the group a name." };
    next.name = name;
  }
  if ("enabled" in patch) next.enabled = patch.enabled !== false;
  if ("paletteId" in patch) {
    if (patch.paletteId === null) next.paletteId = null;
    else if (typeof patch.paletteId === "string" && context.paletteIds.has(patch.paletteId)) next.paletteId = patch.paletteId;
    else return { ok: false, error: "That palette does not exist." };
  }
  if ("color" in patch) {
    if (!isRecord(patch.color)) return { ok: false, error: "The colour layer is not valid." };
    const checked = sanitizeColorLayer({ ...base.color, ...patch.color }, base.color);
    if (!checked.ok) return checked;
    next.color = checked.color;
  }
  if ("movement" in patch) {
    if (!isRecord(patch.movement)) return { ok: false, error: "The movement layer is not valid." };
    const checked = sanitizeMovementLayer({ ...base.movement, ...patch.movement }, base.movement);
    if (!checked.ok) return checked;
    next.movement = checked.movement;
  }
  if ("intensity" in patch) {
    if (!isRecord(patch.intensity)) return { ok: false, error: "The intensity layer is not valid." };
    const checked = sanitizeIntensityLayer({ ...base.intensity, ...patch.intensity }, base.intensity);
    if (!checked.ok) return checked;
    next.intensity = checked.intensity;
  }
  if ("modulators" in patch) {
    if (!Array.isArray(patch.modulators)) return { ok: false, error: "The modulator list is not valid." };
    if (patch.modulators.length > MAX_MODULATORS) {
      return { ok: false, error: `A group can have up to ${MAX_MODULATORS} modulators.` };
    }
    const seen = new Set<string>();
    const modulators: Modulator[] = [];
    for (const raw of patch.modulators) {
      const checked = sanitizeModulator(raw, dmxId("m"));
      if (!checked.ok) return checked;
      let id = checked.modulator.id;
      while (seen.has(id)) id = dmxId("m");
      seen.add(id);
      modulators.push({ ...checked.modulator, id });
    }
    next.modulators = modulators;
  }
  return { ok: true, group: next };
}

export function sceneLayerFromGroup(group: DmxGroup): SceneLayer {
  return {
    enabled: group.enabled,
    paletteId: group.paletteId,
    color: { ...group.color },
    movement: { ...group.movement },
    intensity: { ...group.intensity },
    modulators: group.modulators.map((modulator) => ({ ...modulator })),
  };
}

export function sanitizeFixtureAddressRange(
  address: unknown,
  channelCount: number,
): Result<{ address: number }> {
  const parsed = typeof address === "number" ? address : Number(address);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed + channelCount - 1 > DMX_CHANNELS) {
    return { ok: false, error: `The address must be between 1 and ${DMX_CHANNELS - channelCount + 1}.` };
  }
  return { ok: true, address: parsed };
}

function sanitizePanTiltPoint(input: unknown): PanTiltPoint | null {
  if (!isRecord(input)) return null;
  const pan = Number(input.pan);
  const tilt = Number(input.tilt);
  if (!Number.isFinite(pan) || !Number.isFinite(tilt)) return null;
  return { pan: round(Math.min(1, Math.max(0, pan)), 5), tilt: round(Math.min(1, Math.max(0, tilt)), 5) };
}

/** Checks a saved recorded loop. Invalid tracks and points are skipped. */
export function sanitizeClip(input: unknown, existingId?: string): Result<{ clip: DmxClip }> {
  if (!isRecord(input)) return { ok: false, error: "The loop is not valid." };
  const name = cleanName(input.name, 28);
  if (!name) return { ok: false, error: "Give the loop a name." };
  const bars = Integer(input.bars);
  if (bars === null || !CLIP_BARS_CHOICES.includes(bars)) {
    return { ok: false, error: "Loop length must be 1, 2, 4, 8, or 16 bars." };
  }
  const beatsPerBar = Integer(input.beatsPerBar) ?? 4;
  if (beatsPerBar < 1 || beatsPerBar > 16) return { ok: false, error: "Beats per bar must be from 1 to 16." };
  const universe = Integer(input.universe) ?? 0;
  if (universe < 0 || universe > 15) return { ok: false, error: "Universe must be from 1 to 16." };
  const loopBeats = bars * beatsPerBar;
  const tracks: ClipTrack[] = [];
  let totalPoints = 0;
  if (Array.isArray(input.tracks)) {
    for (const raw of input.tracks) {
      if (!isRecord(raw) || tracks.length >= DMX_CHANNELS) continue;
      const channel = Integer(raw.channel);
      if (channel === null || channel < 1 || channel > DMX_CHANNELS) continue;
      if (tracks.some((track) => track.channel === channel)) continue;
      if (!Array.isArray(raw.points)) continue;
      const points: ClipPoint[] = [];
      for (const rawPoint of raw.points) {
        if (!Array.isArray(rawPoint) || rawPoint.length < 2) continue;
        const beat = Number(rawPoint[0]);
        const value = Number(rawPoint[1]);
        if (!Number.isFinite(beat) || !Number.isFinite(value) || beat < 0 || beat >= loopBeats) continue;
        const point: ClipPoint = [round(beat, 3), Math.min(255, Math.max(0, Math.round(value)))];
        const last = points[points.length - 1];
        if (last && point[0] < last[0]) continue;
        if (last && last[0] === point[0]) {
          last[1] = point[1];
          continue;
        }
        points.push(point);
        totalPoints += 1;
        if (totalPoints >= MAX_CLIP_POINTS) break;
      }
      if (points.length > 0 && points[0][0] > 0) points.unshift([0, 0]);
      if (points.length > 0) tracks.push({ channel, points });
      if (totalPoints >= MAX_CLIP_POINTS) break;
    }
  }
  tracks.sort((a, b) => a.channel - b.channel);
  return { ok: true, clip: { id: existingId ?? dmxId("c"), name, bars, beatsPerBar, universe, tracks } };
}

/** Checks a calibration object. null or an empty object clears the calibration. */
export function sanitizeCalibration(input: unknown): Result<{ calibration: FixtureCalibration | null }> {
  if (input === null || input === undefined) return { ok: true, calibration: null };
  if (!isRecord(input)) return { ok: false, error: "The calibration is not valid." };
  const calibration: FixtureCalibration = {};
  for (const point of CALIBRATION_POINTS) {
    const raw = input[point];
    if (raw === undefined || raw === null) continue;
    const parsed = sanitizePanTiltPoint(raw);
    if (!parsed) return { ok: false, error: "The calibration is not valid." };
    calibration[point] = parsed;
  }
  return { ok: true, calibration: Object.keys(calibration).length > 0 ? calibration : null };
}

/** True when all four corners are set, so movement can map into the room area. */
export function isCalibrationReady(calibration: FixtureCalibration | null | undefined): boolean {
  return Boolean(calibration && calibration.tl && calibration.tr && calibration.br && calibration.bl);
}

function bilinearQuad(
  tl: PanTiltPoint,
  tr: PanTiltPoint,
  br: PanTiltPoint,
  bl: PanTiltPoint,
  u: number,
  v: number,
): PanTiltPoint {
  const wTL = (1 - u) * (1 - v);
  const wTR = u * (1 - v);
  const wBR = u * v;
  const wBL = (1 - u) * v;
  return {
    pan: tl.pan * wTL + tr.pan * wTR + br.pan * wBR + bl.pan * wBL,
    tilt: tl.tilt * wTL + tr.tilt * wTR + br.tilt * wBR + bl.tilt * wBL,
  };
}

/**
 * Maps room coordinates to pan/tilt. u runs left to right and v runs back to
 * front, both 0 to 1. Four corners give a bilinear area. When the measured
 * middle is also set, the area is split into four patches through that middle,
 * so 0.5, 0.5 lands on the measured middle of the room.
 */
export function mapCalibration(calibration: FixtureCalibration, u: number, v: number): PanTiltPoint {
  const x = Math.min(1, Math.max(0, u));
  const y = Math.min(1, Math.max(0, v));
  const tl = calibration.tl as PanTiltPoint;
  const tr = calibration.tr as PanTiltPoint;
  const br = calibration.br as PanTiltPoint;
  const bl = calibration.bl as PanTiltPoint;
  const center = calibration.center;
  if (!center) return bilinearQuad(tl, tr, br, bl, x, y);
  const mid = (a: PanTiltPoint, b: PanTiltPoint): PanTiltPoint => ({ pan: (a.pan + b.pan) / 2, tilt: (a.tilt + b.tilt) / 2 });
  const top = mid(tl, tr);
  const right = mid(tr, br);
  const bottom = mid(bl, br);
  const left = mid(tl, bl);
  const localU = x < 0.5 ? x * 2 : (x - 0.5) * 2;
  const localV = y < 0.5 ? y * 2 : (y - 0.5) * 2;
  if (y < 0.5) {
    return x < 0.5
      ? bilinearQuad(tl, top, center, left, localU, localV)
      : bilinearQuad(top, tr, right, center, localU, localV);
  }
  return x < 0.5
    ? bilinearQuad(left, center, bottom, bl, localU, localV)
    : bilinearQuad(center, right, br, bottom, localU, localV);
}

/** Merges a partial fixture edit. Profile and address checks happen here; overlap is checked by the engine. */
export function applyFixturePatch(
  base: DmxFixture,
  patch: unknown,
  profiles: FixtureProfile[],
  groupIds: Set<string>,
): Result<{ fixture: DmxFixture }> {
  if (!isRecord(patch)) return { ok: false, error: "The fixture update is not valid." };
  const next: DmxFixture = { ...base };
  if ("name" in patch) {
    const name = cleanName(patch.name, 40);
    if (!name) return { ok: false, error: "Give the fixture a name." };
    next.name = name;
  }
  if ("profileId" in patch) {
    if (typeof patch.profileId !== "string" || !profiles.some((profile) => profile.id === patch.profileId)) {
      return { ok: false, error: "That fixture profile does not exist." };
    }
    next.profileId = patch.profileId;
  }
  if ("address" in patch) {
    const profile = profiles.find((item) => item.id === next.profileId);
    if (!profile) return { ok: false, error: "That fixture profile does not exist." };
    const checked = sanitizeFixtureAddressRange(patch.address, profile.channels.length);
    if (!checked.ok) return checked;
    next.address = checked.address;
  }
  if ("groupId" in patch) {
    if (patch.groupId === null || patch.groupId === "") next.groupId = null;
    else if (typeof patch.groupId === "string" && groupIds.has(patch.groupId)) next.groupId = patch.groupId;
    else return { ok: false, error: "That group does not exist." };
  }
  if ("calibration" in patch) {
    const checked = sanitizeCalibration(patch.calibration);
    if (!checked.ok) return checked;
    if (checked.calibration) next.calibration = checked.calibration;
    else delete next.calibration;
  }
  return { ok: true, fixture: next };
}

/** Finds a fixture that would overlap the given channel range. */
export function findAddressConflict(
  fixtures: DmxFixture[],
  profiles: FixtureProfile[],
  address: number,
  channelCount: number,
  ignoreFixtureId?: string,
): DmxFixture | null {
  const end = address + channelCount - 1;
  for (const fixture of fixtures) {
    if (fixture.id === ignoreFixtureId) continue;
    const profile = profiles.find((item) => item.id === fixture.profileId);
    if (!profile) continue;
    const otherEnd = fixture.address + profile.channels.length - 1;
    if (address <= otherEnd && end >= fixture.address) return fixture;
  }
  return null;
}

/** Reads a saved dmx.json. Invalid parts fall back to the defaults. */
export function normalizeDmxState(input: unknown): DmxState {
  const defaults = createDefaultDmxState();
  if (!isRecord(input)) return defaults;

  const state: DmxState = structuredClone(defaults);
  state.rev = Math.max(1, Integer(input.rev) ?? 1);
  state.bpm = round(numberIn(input.bpm, 30, 300, defaults.bpm), 2);
  state.running = input.running !== false;
  state.master = round(numberIn(input.master, 0, 1, defaults.master), 3);
  state.quantize = oneOf(input.quantize, QUANTIZE_MODES, defaults.quantize);
  state.transitionBeats = numberIn(input.transitionBeats, 0, 32, defaults.transitionBeats);

  if (isRecord(input.output)) {
    state.output = {
      enabled: input.output.enabled !== false,
      host: validHost(input.output.host) ?? defaults.output.host,
      port: validPort(input.output.port) ?? defaults.output.port,
      fps: Math.round(numberIn(input.output.fps, 20, 60, defaults.output.fps)),
      universe: Math.round(numberIn(input.output.universe, 0, 15, defaults.output.universe)),
    };
  }

  if (isRecord(input.input)) {
    state.input = {
      enabled: input.input.enabled === true,
      port: validPort(input.input.port) ?? defaults.input.port,
      universe: Math.round(numberIn(input.input.universe, 0, 15, defaults.input.universe)),
    };
  }

  // Recorded loops are independent of the rig, so they survive a reset of the rig section.
  const clips: DmxClip[] = [];
  if (Array.isArray(input.clips)) {
    for (const raw of input.clips) {
      if (!isRecord(raw) || clips.length >= MAX_CLIPS) continue;
      const rawId =
        typeof raw.id === "string" && /^[A-Za-z0-9_-]{1,48}$/.test(raw.id) && !clips.some((clip) => clip.id === raw.id)
          ? raw.id
          : dmxId("c");
      const checked = sanitizeClip(raw, rawId);
      if (checked.ok) clips.push(checked.clip);
    }
  }
  state.clips = clips;

  // Custom profiles. Keep built-in ids reserved.
  const customProfiles: FixtureProfile[] = [];
  if (Array.isArray(input.customProfiles)) {
    for (const raw of input.customProfiles) {
      if (!isRecord(raw) || typeof raw.id !== "string") continue;
      if (BUILTIN_PROFILES.some((item) => item.id === raw.id)) continue;
      if (customProfiles.some((item) => item.id === raw.id)) continue;
      const checked = sanitizeProfile(raw, raw.id);
      if (checked.ok) customProfiles.push(checked.profile);
    }
  }
  state.customProfiles = customProfiles;
  const profiles = allProfiles(customProfiles);

  // Palettes.
  const palettes: DmxPalette[] = [];
  if (Array.isArray(input.palettes)) {
    for (const raw of input.palettes) {
      if (!isRecord(raw) || typeof raw.id !== "string") continue;
      if (palettes.some((item) => item.id === raw.id)) continue;
      const checked = sanitizePalette(raw, raw.id);
      if (checked.ok) palettes.push(checked.palette);
    }
  }
  state.palettes = palettes.length > 0 ? palettes : defaults.palettes;

  // A missing or corrupt rig section falls back to the demo rig as one piece,
  // so fixtures never point at groups or palettes that do not exist.
  if (!Array.isArray(input.groups) || !Array.isArray(input.fixtures)) {
    state.palettes = structuredClone(defaults.palettes);
    state.groups = structuredClone(defaults.groups);
    state.fixtures = structuredClone(defaults.fixtures);
    state.scenes = [];
    return state;
  }
  const paletteIds = new Set(state.palettes.map((palette) => palette.id));

  // Groups. A group without a matching palette falls back to the first palette.
  const groups: DmxGroup[] = [];
  const rawGroups = Array.isArray(input.groups) ? input.groups : [];
  for (const raw of rawGroups) {
    if (!isRecord(raw)) continue;
    const id = typeof raw.id === "string" && /^[A-Za-z0-9_-]{1,48}$/.test(raw.id) ? raw.id : dmxId("g");
    if (groups.some((item) => item.id === id) || groups.length >= MAX_GROUPS) continue;
    const group = defaultGroup(id, cleanName(raw.name, 28) || `Group ${groups.length + 1}`);
    group.paletteId = typeof raw.paletteId === "string" && paletteIds.has(raw.paletteId) ? raw.paletteId : state.palettes[0].id;
    const palettePatch = { ...raw, paletteId: group.paletteId, name: group.name };
    const checked = applyGroupPatch(group, palettePatch, { paletteIds });
    groups.push(checked.ok ? checked.group : group);
  }
  state.groups = groups;
  const groupIds = new Set(groups.map((group) => group.id));

  // Fixtures. Address conflicts are skipped so the universe stays predictable.
  const fixtures: DmxFixture[] = [];
  const rawFixtures = Array.isArray(input.fixtures) ? input.fixtures : [];
  for (const raw of rawFixtures) {
    if (!isRecord(raw) || fixtures.length >= MAX_FIXTURES) continue;
    const profileId = typeof raw.profileId === "string" ? raw.profileId : "";
    const profile = profiles.find((item) => item.id === profileId);
    const address = Number(raw.address);
    if (!profile) continue;
    if (!Number.isInteger(address) || address < 1 || address + profile.channels.length - 1 > DMX_CHANNELS) continue;
    if (findAddressConflict(fixtures, profiles, address, profile.channels.length)) continue;
    const id = typeof raw.id === "string" && /^[A-Za-z0-9_-]{1,48}$/.test(raw.id) && !fixtures.some((f) => f.id === raw.id)
      ? raw.id
      : dmxId("f");
    const fixture: DmxFixture = {
      id,
      name: cleanName(raw.name, 40) || `Fixture ${fixtures.length + 1}`,
      profileId,
      address,
      groupId: typeof raw.groupId === "string" && groupIds.has(raw.groupId) ? raw.groupId : null,
    };
    if ("calibration" in raw) {
      const checkedCalibration = sanitizeCalibration(raw.calibration);
      if (checkedCalibration.ok && checkedCalibration.calibration) fixture.calibration = checkedCalibration.calibration;
    }
    fixtures.push(fixture);
  }
  state.fixtures = fixtures;

  // Scenes: keep only layers that still pass validation against current groups/palettes.
  const scenes: DmxScene[] = [];
  if (Array.isArray(input.scenes)) {
    for (const raw of input.scenes) {
      if (!isRecord(raw) || scenes.length >= MAX_SCENES) continue;
      const name = cleanName(raw.name, 28);
      if (!name) continue;
      const id = typeof raw.id === "string" && /^[A-Za-z0-9_-]{1,48}$/.test(raw.id) && !scenes.some((s) => s.id === raw.id)
        ? raw.id
        : dmxId("s");
      const layers: Record<string, SceneLayer> = {};
      if (isRecord(raw.layers)) {
        for (const [groupId, layer] of Object.entries(raw.layers)) {
          const group = groups.find((item) => item.id === groupId);
          if (!group || !isRecord(layer)) continue;
          const checked = applyGroupPatch(
            group,
            {
              ...layer,
              name: group.name,
              paletteId:
                typeof layer.paletteId === "string" && paletteIds.has(layer.paletteId) ? layer.paletteId : group.paletteId,
            },
            { paletteIds },
          );
          if (checked.ok) layers[groupId] = sceneLayerFromGroup(checked.group);
        }
      }
      scenes.push({ id, name, layers });
    }
  }
  state.scenes = scenes;
  return state;
}

function Integer(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : null;
}

function validHost(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const host = value.trim().slice(0, 100);
  if (!host || /\s/.test(host)) return null;
  return host;
}

function validPort(value: unknown): number | null {
  const port = Integer(value);
  return port !== null && port >= 1 && port <= 65535 ? port : null;
}

export { validHost, validPort, cleanName };
