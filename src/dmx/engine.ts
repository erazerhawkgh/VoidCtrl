import dgram from "node:dgram";
import { networkInterfaces } from "node:os";
import {
  DMX_CHANNELS,
  MAX_FIXTURES,
  MAX_GROUPS,
  MAX_PROFILE_CHANNELS,
  MAX_PALETTES,
  MAX_SCENES,
  MAX_CLIPS,
  MAX_CLIP_POINTS,
  CLIP_BARS_CHOICES,
  clipLoopBeats,
  BUILTIN_PROFILES,
  CALIBRATION_POINTS,
  QUANTIZE_MODES,
  allProfiles,
  applyFixturePatch,
  applyGroupPatch,
  cleanName,
  createDefaultDmxState,
  defaultColor,
  defaultGroup,
  defaultIntensity,
  defaultMovement,
  dmxId,
  findAddressConflict,
  findProfile,
  hexToRgb,
  isCalibrationReady,
  mapCalibration,
  sanitizePalette,
  sanitizeProfile,
  sceneLayerFromGroup,
  validHost,
  validPort,
  type CalibrationPoint,
  type ChannelRole,
  type ClipPoint,
  type ClipTrack,
  type Distribution,
  type DmxClip,
  type DmxFixture,
  type FixtureCalibration,
  type DmxGroup,
  type DmxScene,
  type DmxState,
  type FixtureProfile,
  type IntensityLayer,
  type ModSource,
  type MovementLayer,
  type Quantize,
  type Result,
  type SceneLayer,
  type WaveCurve,
} from "./model.ts";
import { findLibraryFixture, libraryProfileId } from "./fixture-library.ts";

// ---------------------------------------------------------------------------
// Tempo clock
// ---------------------------------------------------------------------------

/** Beat clock with an anchor, so tempo changes never jump the beat position. */
export class TempoClock {
  bpm: number;
  anchorBeats = 0;
  anchorMs: number;
  running: boolean;

  constructor(bpm: number, now = Date.now(), running = true) {
    this.bpm = bpm;
    this.anchorMs = now;
    this.running = running;
  }

  position(now = Date.now()): number {
    if (!this.running) return this.anchorBeats;
    return this.anchorBeats + ((now - this.anchorMs) * this.bpm) / 60000;
  }

  setBpm(bpm: number, now = Date.now()): void {
    const position = this.position(now);
    this.anchorBeats = position;
    this.anchorMs = now;
    this.bpm = bpm;
  }

  setRunning(running: boolean, now = Date.now()): void {
    if (running === this.running) return;
    if (running) {
      this.anchorMs = now;
    } else {
      this.anchorBeats = this.position(now);
    }
    this.running = running;
  }

  /** Moves the beat grid so the current moment becomes beat 0. */
  resync(now = Date.now()): void {
    this.anchorBeats = 0;
    this.anchorMs = now;
  }
}

export function beatDurationMs(bpm: number): number {
  return 60000 / bpm;
}

export function cycleDurationMs(bpm: number, cycleBeats: number): number {
  return (60000 / bpm) * cycleBeats;
}

/** The absolute beat at which a quantized cue should fire. */
export function nextQuantizedBeat(position: number, quantize: Quantize, beatsPerBar: number): number | null {
  switch (quantize) {
    case "immediate":
      return null;
    case "beat":
      return Math.floor(position + 1e-9) + 1;
    case "bar":
      return (Math.floor(position / beatsPerBar + 1e-9) + 1) * beatsPerBar;
    case "4bars":
      return (Math.floor(position / (beatsPerBar * 4) + 1e-9) + 1) * beatsPerBar * 4;
    case "8bars":
      return (Math.floor(position / (beatsPerBar * 8) + 1e-9) + 1) * beatsPerBar * 8;
    case "16bars":
      return (Math.floor(position / (beatsPerBar * 16) + 1e-9) + 1) * beatsPerBar * 16;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Art-Net
// ---------------------------------------------------------------------------

export function encodeArtNetDmx(frame: Uint8Array, universe = 0, sequence = 1): Uint8Array {
  const packet = new Uint8Array(18 + DMX_CHANNELS);
  const header = "Art-Net\0";
  for (let index = 0; index < header.length; index += 1) packet[index] = header.charCodeAt(index);
  packet[8] = 0x00; // OpCode ArtDmx, low byte
  packet[9] = 0x50; // OpCode ArtDmx, high byte
  packet[10] = 0x00; // Protocol version, high byte
  packet[11] = 0x0e; // Protocol version 14, low byte
  packet[12] = sequence & 0xff;
  packet[13] = 0x00; // Physical
  packet[14] = universe & 0xff; // SubUni
  packet[15] = (universe >> 8) & 0x7f; // Net
  packet[16] = 0x02; // Length, high byte (512)
  packet[17] = 0x00; // Length, low byte
  packet.set(frame.subarray(0, DMX_CHANNELS), 18);
  return packet;
}

export type ArtNetSendResult = { ok: true } | { ok: false; error: string };
export type DmxActionResult = { ok: true; [key: string]: unknown } | { ok: false; error: string };

/** Sends ArtDmx packets over UDP. No driver or DMX interface is needed. */
export class ArtNetOutput {
  private socket: dgram.Socket | null = null;
  lastError: string | null = null;
  packetsSent = 0;
  lastSentAt = 0;
  /** Local UDP port of the send socket. The input listener ignores packets from this port. */
  boundPort: number | null = null;

  /** Opens the UDP socket on the first send, so a stopped engine uses no socket. */
  private openSocket(): boolean {
    if (this.socket) return true;
    try {
      const socket = dgram.createSocket("udp4");
      this.socket = socket;
      socket.on("error", (error) => {
        this.lastError = `Art-Net error: ${error.message}`;
      });
      socket.on("listening", () => {
        if (this.socket !== socket) return;
        const address = socket.address();
        this.boundPort = address && typeof address === "object" ? address.port : null;
      });
      socket.bind(0);
      return true;
    } catch (error) {
      this.lastError = `Could not start Art-Net output: ${error instanceof Error ? error.message : String(error)}`;
      return false;
    }
  }

  send(frame: Uint8Array, host: string, port: number, universe: number, sequence: number): ArtNetSendResult {
    if (!this.openSocket() || !this.socket) {
      return { ok: false, error: this.lastError ?? "Art-Net output is not available." };
    }
    try {
      const packet = encodeArtNetDmx(frame, universe, sequence);
      this.socket.send(packet, port, host, (error) => {
        this.lastError = error ? `Could not send Art-Net to ${host}:${port}: ${error.message}` : null;
      });
      this.packetsSent += 1;
      this.lastSentAt = Date.now();
      return { ok: true };
    } catch (error) {
      this.lastError = `Could not send Art-Net to ${host}:${port}: ${error instanceof Error ? error.message : String(error)}`;
      return { ok: false, error: this.lastError };
    }
  }

  close(): void {
    const socket = this.socket;
    this.socket = null;
    this.boundPort = null;
    if (!socket) return;
    try {
      socket.close();
    } catch {
      // Ignore a closed socket.
    }
  }
}

export interface DecodedArtDmx {
  universe: number;
  sequence: number;
  data: Uint8Array;
}

/** Reads an ArtDmx packet. Returns null for other Art-Net packets or bad data. */
export function decodeArtNetDmx(packet: Uint8Array): DecodedArtDmx | null {
  if (packet.length < 18) return null;
  const header = "Art-Net\0";
  for (let index = 0; index < header.length; index += 1) {
    if (packet[index] !== header.charCodeAt(index)) return null;
  }
  if (packet[8] !== 0x00 || packet[9] !== 0x50) return null;
  const protocol = (packet[10] << 8) | packet[11];
  if (protocol < 14) return null;
  const universe = ((packet[15] & 0x7f) << 8) | packet[14];
  const length = Math.min(DMX_CHANNELS, (packet[16] << 8) | packet[17]);
  if (length < 2) return null;
  const available = Math.min(length, packet.length - 18);
  if (available < 2) return null;
  return { universe, sequence: packet[12], data: packet.subarray(18, 18 + available) };
}

/** Listens for ArtDmx packets on UDP so VoidCtrl can record another controller's output. */
export class ArtNetInput {
  private socket: dgram.Socket | null = null;
  private boundPort: number | null = null;
  listening = false;
  lastError: string | null = null;
  onDmx:
    | ((universe: number, data: Uint8Array, rinfo: { address: string; port: number }, now: number) => void)
    | null = null;
  private readonly now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  open(port: number): void {
    if (this.socket && this.boundPort === port) return;
    this.close();
    try {
      const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
      this.socket = socket;
      this.boundPort = port;
      socket.on("listening", () => {
        if (this.socket !== socket) return;
        this.listening = true;
        this.lastError = null;
      });
      socket.on("error", (error) => {
        if (this.socket !== socket) return;
        this.listening = false;
        this.lastError = `Could not listen on UDP port ${port}: ${error.message}`;
      });
      socket.on("message", (message, rinfo) => {
        if (this.socket !== socket) return;
        const decoded = decodeArtNetDmx(message);
        if (!decoded) return;
        this.onDmx?.(decoded.universe, decoded.data, rinfo, this.now());
      });
      socket.bind(port);
    } catch (error) {
      this.listening = false;
      this.lastError = `Could not listen on UDP port ${port}: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  close(): void {
    const socket = this.socket;
    this.socket = null;
    this.boundPort = null;
    this.listening = false;
    if (!socket) return;
    try {
      socket.close();
    } catch {
      // Ignore a closed socket.
    }
  }
}

/**
 * Writes one recorded loop frame into a DMX frame. Channels with a track replace
 * the engine value; all other channels stay as the engine rendered them.
 */
export function applyClipFrame(frame: Uint8Array, clip: DmxClip, offsetBeats: number): void {
  const loopBeats = clipLoopBeats(clip);
  if (loopBeats <= 0) return;
  const wrapped = ((offsetBeats % loopBeats) + loopBeats) % loopBeats;
  for (const track of clip.tracks) {
    const channel = track.channel - 1;
    if (channel < 0 || channel >= DMX_CHANNELS) continue;
    const points = track.points;
    if (points.length === 0) continue;
    // Find the last point at or before the loop position. Points are sorted by beat.
    let low = 0;
    let high = points.length - 1;
    let found = 0;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (points[middle][0] <= wrapped + 1e-9) {
        found = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }
    frame[channel] = points[found][1];
  }
}

function localIpv4Addresses(): string[] {
  const addresses: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const item of list ?? []) {
      if (item.family === "IPv4") addresses.push(item.address);
    }
  }
  return addresses;
}

// ---------------------------------------------------------------------------
// Effect maths
// ---------------------------------------------------------------------------

export function fract(value: number): number {
  return value - Math.floor(value);
}

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function hashString(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function hash01(value: number): number {
  let x = (value | 0) + 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x21f0aaad);
  x = Math.imul(x ^ (x >>> 15), 0x735a2d97);
  x ^= x >>> 15;
  return (x >>> 0) / 4294967296;
}

function smoothNoise(value: number): number {
  const base = Math.floor(value);
  const t = value - base;
  const s = t * t * (3 - 2 * t);
  const a = hash01(base) * 2 - 1;
  const b = hash01(base + 1) * 2 - 1;
  return a + (b - a) * s;
}

/**
 * Phase offset in cycles for fixture `index` of `count`. `spread` is in degrees.
 * Returned values are fractions of one cycle and may be added to the effect phase.
 */
export function distributionOffset(
  index: number,
  count: number,
  distribution: Distribution,
  spread: number,
  seed = 0,
): number {
  const frac = Math.min(1, Math.max(0, spread / 360));
  if (count <= 1 || frac === 0) return 0;
  const p = index / (count - 1);
  switch (distribution) {
    case "spread":
      // Even spacing around the whole cycle. 360 degrees over 4 fixtures gives 0, 1/4, 2/4, 3/4.
      return (index / count) * frac;
    case "mirror":
      return (1 - Math.abs(2 * p - 1)) * frac;
    case "alternate":
      return (index % 2) * frac;
    case "centerOut":
      return Math.abs(p - 0.5) * 2 * frac;
    case "outsideIn":
      return (1 - Math.abs(p - 0.5) * 2) * frac;
    case "random":
      return hash01(seed + index * 7919) * frac;
    default:
      return 0;
  }
}

/** Shapes a rising 0..1 ramp. */
export function shapeCurve(raw: number, curve: WaveCurve): number {
  const t = clamp01(raw);
  switch (curve) {
    case "step":
      return t >= 0.5 ? 1 : 0;
    case "linear":
      return t;
    case "sine":
      return 0.5 - 0.5 * Math.cos(Math.PI * t);
    case "ease":
      return t * t * (3 - 2 * t);
    case "exponential":
      return t * t * t;
    default:
      return t;
  }
}

/** A bipolar LFO output from -1 to 1. `cycles` is the LFO position in cycles. */
export function oscillator(source: ModSource, cycles: number, seed = 0): number {
  const f = fract(cycles);
  switch (source) {
    case "sine":
      return Math.sin(f * Math.PI * 2);
    case "triangle":
      return 1 - 4 * Math.abs(f - 0.5);
    case "square":
      return f < 0.5 ? 1 : -1;
    case "saw":
      return 2 * f - 1;
    case "noise":
      return smoothNoise(cycles * 4 + seed);
    default:
      return 0;
  }
}

/** Returns the intensity multiplier from 0 to 1 for one fixture. */
export function intensityAt(
  layer: IntensityLayer,
  effectPhase: number,
  seed = 0,
): number {
  const phase = fract(effectPhase);
  let raw = 1;
  switch (layer.mode) {
    case "steady":
      return 1;
    case "breathe":
      raw = 0.5 - 0.5 * Math.cos(phase * Math.PI * 2);
      break;
    case "strobe":
      raw = phase < 0.5 ? 1 : 0;
      break;
    case "chase":
      raw = shapeCurve(1 - phase, layer.curve);
      break;
    case "pulse": {
      const base = 1 - phase;
      raw = shapeCurve(base * base, layer.curve);
      break;
    }
    default:
      raw = 1;
  }
  return clamp01(1 - layer.depth + layer.depth * raw);
}

/** Returns the movement phase in cycles for a fixture. Random movement uses absolute beats. */
function movementPhase(
  layer: MovementLayer,
  beatPosition: number,
  offset: number,
  seed: number,
): { x: number; y: number } {
  const phase = beatPosition / layer.cycleBeats + offset;
  switch (layer.mode) {
    case "circle":
      return { x: Math.cos(phase * Math.PI * 2), y: Math.sin(phase * Math.PI * 2) };
    case "figure8":
      return { x: Math.sin(phase * Math.PI * 2), y: Math.sin(phase * Math.PI * 4) };
    case "sweep": {
      const triangle = 1 - 4 * Math.abs(fract(phase + 0.25) - 0.5);
      return { x: triangle, y: 0 };
    }
    case "random": {
      const absolute = beatPosition / layer.cycleBeats;
      return { x: smoothNoise(absolute + seed * 0.137), y: smoothNoise(absolute * 0.73 + seed * 0.291 + 31.7) };
    }
    default:
      return { x: 0, y: 0 };
  }
}

export interface FixturePreview {
  id: string;
  name: string;
  groupId: string | null;
  address: number;
  color: string;
  level: number;
  dimmer: number;
  pan: number;
  tilt: number;
  zoom: number;
}

interface ComputedFixture {
  dim: number;
  rgb: [number, number, number];
  w: number;
  pan: number;
  tilt: number;
  zoom: number;
}

/**
 * Renders the whole 512-channel universe from the current layers at a beat position.
 * This function is pure: the same state and beat always give the same frame.
 */
const AMBER_GREEN = 0.55;
const ADDITIVE_COLOR_ROLES: ChannelRole[] = ["red", "green", "blue", "white", "amber", "uv", "warmWhite", "coldWhite"];
const CMY_COLOR_ROLES: ChannelRole[] = ["cyan", "magenta", "yellow"];
const COLOR_ROLES: ChannelRole[] = [...ADDITIVE_COLOR_ROLES, ...CMY_COLOR_ROLES];

/** Maps a palette colour to the UV emitter. Blue and violet push it high. */
function uvFromRgb(rgb: [number, number, number]): number {
  return clamp01(0.8 * Math.max(0, rgb[2] - rgb[1]) + 0.2 * Math.max(0, rgb[0] - rgb[1]));
}

/**
 * Renders the whole 512-channel universe from the current layers at a beat position.
 * This function is pure: the same state and beat always give the same frame.
 */
export function evaluateFrame(state: DmxState, beatPosition: number): Uint8Array {
  const frame = new Uint8Array(DMX_CHANNELS);
  const profiles = allProfiles(state.customProfiles);
  const profileMap = new Map(profiles.map((profile) => [profile.id, profile]));
  const modulationSeconds = (beatPosition * 60) / state.bpm;

  for (const group of state.groups) {
    if (!group.enabled) continue;
    const fixtures = state.fixtures.filter((fixture) => fixture.groupId === group.id);
    if (fixtures.length === 0) continue;
    const palette = state.palettes.find((item) => item.id === group.paletteId) ?? state.palettes[0];
    const paletteColors = palette?.colors.length ? palette.colors : ["#ffffff"];
    const seed = hashString(group.id);
    const count = fixtures.length;

    fixtures.forEach((fixture, index) => {
      const profile = profileMap.get(fixture.profileId);
      if (!profile) return;
      const roles = profile.channels;
      const has = (role: ChannelRole) => roles.includes(role);

      // Colour layer.
      let color = paletteColors[0];
      if (group.color.mode === "spread") {
        color = paletteColors[Math.min(paletteColors.length - 1, Math.floor((index * paletteColors.length) / count))];
      } else if (group.color.mode === "cycle") {
        const offset = distributionOffset(index, count, "spread", group.color.phaseSpread, seed + 101);
        const phase = fract(beatPosition / group.color.cycleBeats + offset);
        color = paletteColors[Math.floor(phase * paletteColors.length) % paletteColors.length];
      }
      const [r8, g8, b8] = hexToRgb(color);
      const targetRgb: [number, number, number] = [r8 / 255, g8 / 255, b8 / 255];

      // Intensity layer.
      const intensityOffset = distributionOffset(
        index,
        count,
        group.intensity.distribution,
        group.intensity.phaseSpread,
        seed + 211,
      );
      let dim = intensityAt(group.intensity, beatPosition / group.intensity.cycleBeats + intensityOffset, seed + index);

      // Movement layer. A calibrated head maps room coordinates (0,0 back left,
      // 1,1 front right) into its own area. Other fixtures use the group's
      // raw pan/tilt range.
      const movement = group.movement;
      const moveOffset = distributionOffset(index, count, movement.distribution, movement.phaseSpread, seed + 307);
      const wave = movementPhase(movement, beatPosition, moveOffset, seed + index);
      const calibration = fixture.calibration && isCalibrationReady(fixture.calibration) ? fixture.calibration : null;
      let pan: number;
      let tilt: number;
      if (calibration) {
        pan = 0.5 + 0.5 * movement.amp * wave.x;
        tilt = 0.5 + 0.5 * movement.amp * wave.y;
      } else {
        const centerPan = (movement.panMin + movement.panMax) / 2;
        const centerTilt = (movement.tiltMin + movement.tiltMax) / 2;
        const halfPan = ((movement.panMax - movement.panMin) / 2) * movement.amp;
        const halfTilt = ((movement.tiltMax - movement.tiltMin) / 2) * movement.amp;
        pan = centerPan + halfPan * wave.x;
        tilt = centerTilt + halfTilt * wave.y;
      }
      let zoom = 0.5;

      // Colour mixing for the fixture's colour model.
      const hasRgb = has("red") || has("green") || has("blue");
      const hasCmy = has("cyan") || has("magenta") || has("yellow");
      const hasTunable = has("warmWhite") || has("coldWhite");
      const values: Partial<Record<ChannelRole, number>> = {};

      if (hasRgb) {
        let r = targetRgb[0];
        let g = targetRgb[1];
        let b = targetRgb[2];
        let white = 0;
        let amber = 0;
        let warm = 0;
        let cold = 0;

        // White, warm white, and cold white take the neutral part of the colour.
        if (has("white") || hasTunable) {
          white = Math.min(r, g, b);
          r -= white;
          g -= white;
          b -= white;
        }
        if (has("amber")) {
          amber = clamp01(Math.min(r, g / AMBER_GREEN));
          r -= amber;
          g -= amber * AMBER_GREEN;
        }
        if (has("warmWhite") || has("coldWhite")) {
          const sumRB = targetRgb[0] + targetRgb[2];
          const warmth = sumRB > 0 ? targetRgb[0] / sumRB : 0.5;
          let warmValue = white * warmth;
          let coldValue = white * (1 - warmth);
          if (!has("warmWhite")) {
            coldValue += warmValue;
            warmValue = 0;
          }
          if (!has("coldWhite")) {
            warmValue += coldValue;
            coldValue = 0;
          }
          warm = warmValue;
          cold = coldValue;
          white = 0;
        }

        values.red = r;
        values.green = g;
        values.blue = b;
        values.white = white;
        values.amber = amber;
        values.warmWhite = warm;
        values.coldWhite = cold;
      } else if (hasCmy) {
        // Subtractive mixing: filters remove red, green, and blue light.
        values.cyan = 1 - targetRgb[0];
        values.magenta = 1 - targetRgb[1];
        values.yellow = 1 - targetRgb[2];
      } else if (hasTunable) {
        // Tunable white only: brightness comes from the target, warmth from red/blue balance.
        const peak = Math.max(targetRgb[0], targetRgb[1], targetRgb[2]);
        const sumRB = targetRgb[0] + targetRgb[2];
        const warmth = sumRB > 0 ? targetRgb[0] / sumRB : 0.5;
        let warmValue = peak * warmth;
        let coldValue = peak * (1 - warmth);
        if (!has("warmWhite")) {
          coldValue += warmValue;
          warmValue = 0;
        }
        if (!has("coldWhite")) {
          warmValue += coldValue;
          coldValue = 0;
        }
        values.warmWhite = warmValue;
        values.coldWhite = coldValue;
      }
      if (has("uv") && values.uv === undefined) values.uv = uvFromRgb(targetRgb);

      // Modulation layer: bipolar LFO added to the parameter from the base layers.
      for (const modulator of group.modulators) {
        if (!modulator.enabled) continue;
        const offset = count > 0 ? (index / count) * (modulator.spread / 360) : 0;
        const cycles = modulationSeconds * modulator.speedHz + modulator.phase + offset;
        const delta = oscillator(modulator.source, cycles, hashString(modulator.id) + index * 13) * modulator.depth;
        switch (modulator.target) {
          case "dimmer":
            dim += delta;
            break;
          case "red":
          case "green":
          case "blue":
          case "white":
          case "amber":
          case "uv":
          case "warmWhite":
          case "coldWhite":
          case "cyan":
          case "magenta":
          case "yellow":
            values[modulator.target] = (values[modulator.target] ?? 0) + delta;
            break;
          case "pan":
            pan += delta;
            break;
          case "tilt":
            tilt += delta;
            break;
          case "zoom":
            zoom += delta;
            break;
        }
      }

      dim = clamp01(dim);
      pan = clamp01(pan);
      tilt = clamp01(tilt);
      zoom = clamp01(zoom);
      if (calibration) {
        const mapped = mapCalibration(calibration, pan, tilt);
        pan = clamp01(mapped.pan);
        tilt = clamp01(mapped.tilt);
      }
      for (const role of COLOR_ROLES) values[role] = clamp01(values[role] ?? 0);

      const hasDimmer = has("dimmer");
      const level = dim * state.master;
      const base = fixture.address - 1;
      const put = (role: ChannelRole, value: number) => {
        for (let offset = 0; offset < roles.length; offset += 1) {
          if (roles[offset] !== role) continue;
          const channel = base + offset;
          if (channel >= 0 && channel < DMX_CHANNELS) frame[channel] = Math.round(clamp01(value) * 255);
        }
      };

      if (hasDimmer) put("dimmer", level);
      const colorScale = hasDimmer ? 1 : level;
      for (const role of ADDITIVE_COLOR_ROLES) put(role, (values[role] ?? 0) * colorScale);
      for (const role of CMY_COLOR_ROLES) {
        const filter = values[role] ?? 0;
        // A CMY fixture with no dimmer channel dims by closing all three filters together.
        put(role, hasDimmer ? filter : clamp01(filter + (1 - level)));
      }

      const pan16 = Math.round(pan * 65535);
      const tilt16 = Math.round(tilt * 65535);
      put("pan", (pan16 >> 8) / 255);
      put("panFine", (pan16 & 0xff) / 255);
      put("tilt", (tilt16 >> 8) / 255);
      put("tiltFine", (tilt16 & 0xff) / 255);
      put("zoom", zoom);
      // Strobe is done in software by gating the dimmer, so the fixture's own
      // strobe channel stays at rest. The colour wheel stays at its open slot.
      put("strobe", 0);
      // A shutter channel is held open. Software strobe gates the dimmer instead.
      put("shutter", 1);
      put("colorWheel", 0);
    });
  }

  return frame;
}

/** Applies live overrides to a rendered frame, in place. */
export function applyOverrides(
  frame: Uint8Array,
  state: DmxState,
  overrides: { blackout: boolean; flash: boolean },
): void {
  if (overrides.flash) {
    const profiles = allProfiles(state.customProfiles);
    const profileMap = new Map(profiles.map((profile) => [profile.id, profile]));
    for (const fixture of state.fixtures) {
      const profile = profileMap.get(fixture.profileId);
      if (!profile) continue;
      for (let offset = 0; offset < profile.channels.length; offset += 1) {
        const role = profile.channels[offset];
        const channel = fixture.address - 1 + offset;
        if (channel < 0 || channel >= DMX_CHANNELS) continue;
        if (role === "dimmer" || ADDITIVE_COLOR_ROLES.includes(role)) frame[channel] = 255;
        else if (CMY_COLOR_ROLES.includes(role)) frame[channel] = 0;
      }
    }
  }
  if (overrides.blackout) {
    frame.fill(0);
    // Closing CMY filters blocks light on subtractive fixtures without a dimmer.
    const profiles = allProfiles(state.customProfiles);
    const profileMap = new Map(profiles.map((profile) => [profile.id, profile]));
    for (const fixture of state.fixtures) {
      const profile = profileMap.get(fixture.profileId);
      if (!profile) continue;
      for (let offset = 0; offset < profile.channels.length; offset += 1) {
        if (!CMY_COLOR_ROLES.includes(profile.channels[offset])) continue;
        const channel = fixture.address - 1 + offset;
        if (channel >= 0 && channel < DMX_CHANNELS) frame[channel] = 255;
      }
    }
  }
}

/**
 * Points one fixture by hand while calibration mode is on, in place.
 * The dimmer goes to master level so the beam shows where it points.
 */
export function applyCalibrationOverride(
  frame: Uint8Array,
  state: DmxState,
  session: DmxCalibrationSession | null,
): void {
  if (!session) return;
  const fixture = state.fixtures.find((item) => item.id === session.fixtureId);
  if (!fixture) return;
  const profile = allProfiles(state.customProfiles).find((item) => item.id === fixture.profileId);
  if (!profile) return;
  const put = (role: ChannelRole, value: number) => {
    for (let offset = 0; offset < profile.channels.length; offset += 1) {
      if (profile.channels[offset] !== role) continue;
      const channel = fixture.address - 1 + offset;
      if (channel >= 0 && channel < DMX_CHANNELS) frame[channel] = Math.round(clamp01(value) * 255);
    }
  };
  const pan16 = Math.round(clamp01(session.pan) * 65535);
  const tilt16 = Math.round(clamp01(session.tilt) * 65535);
  put("pan", (pan16 >> 8) / 255);
  put("panFine", (pan16 & 0xff) / 255);
  put("tilt", (tilt16 >> 8) / 255);
  put("tiltFine", (tilt16 & 0xff) / 255);
  put("strobe", 0);
  put("shutter", 1);
  if (profile.channels.includes("dimmer")) {
    put("dimmer", state.master);
  } else {
    // A head without a dimmer channel shows its beam in white at master level.
    for (const role of ADDITIVE_COLOR_ROLES) put(role, state.master);
    for (const role of CMY_COLOR_ROLES) put(role, 1 - state.master);
  }
}

export function buildPreview(state: DmxState, frame: Uint8Array): FixturePreview[] {
  const profiles = allProfiles(state.customProfiles);
  const profileMap = new Map(profiles.map((profile) => [profile.id, profile]));
  return state.fixtures.map((fixture) => {
    const profile = profileMap.get(fixture.profileId);
    const read = (role: ChannelRole): number => {
      if (!profile) return 0;
      const offset = profile.channels.indexOf(role);
      if (offset < 0) return 0;
      return frame[fixture.address - 1 + offset] ?? 0;
    };
    const has = (role: ChannelRole) => Boolean(profile?.channels.includes(role));
    const hasDimmer = has("dimmer");
    const dimmer = hasDimmer ? read("dimmer") : 255;
    const hasRgb = has("red") || has("green") || has("blue");
    const hasCmy = has("cyan") || has("magenta") || has("yellow");
    const hasTunable = has("warmWhite") || has("coldWhite");
    const hasExtra = has("white") || has("amber") || has("uv");
    const hasColor = hasRgb || hasCmy || hasTunable || hasExtra;

    let red: number;
    let green: number;
    let blue: number;
    if (hasRgb) {
      red = read("red") + read("white") + read("amber") + read("warmWhite") + read("coldWhite") * 0.8 + read("uv") * 0.35;
      green = read("green") + read("white") + read("amber") * 0.55 + read("warmWhite") * 0.72 + read("coldWhite") * 0.92 + read("uv") * 0.05;
      blue = read("blue") + read("white") + read("warmWhite") * 0.42 + read("coldWhite") + read("uv") * 0.9;
    } else if (hasCmy) {
      red = 255 - read("cyan");
      green = 255 - read("magenta");
      blue = 255 - read("yellow");
    } else {
      // Tunable white, white, amber, or UV only.
      red = read("white") + read("amber") + read("warmWhite") + read("coldWhite") * 0.8 + read("uv") * 0.35;
      green = read("white") + read("amber") * 0.55 + read("warmWhite") * 0.72 + read("coldWhite") * 0.92 + read("uv") * 0.05;
      blue = read("white") + read("warmWhite") * 0.42 + read("coldWhite") + read("uv") * 0.9;
    }
    const byte = (value: number) => Math.max(0, Math.min(255, Math.round(value)));
    red = byte(red);
    green = byte(green);
    blue = byte(blue);
    const colorMax = Math.max(red, green, blue);
    const level = hasColor ? (colorMax / 255) * (dimmer / 255) : dimmer / 255;
    const color = hasColor ? `#${[red, green, blue].map((part) => part.toString(16).padStart(2, "0")).join("")}` : "#ffffff";
    const pan16 = (read("pan") << 8) | read("panFine");
    const tilt16 = (read("tilt") << 8) | read("tiltFine");
    return {
      id: fixture.id,
      name: fixture.name,
      groupId: fixture.groupId,
      address: fixture.address,
      color,
      level: Math.round(level * 1000) / 1000,
      dimmer: Math.round((dimmer / 255) * 1000) / 1000,
      pan: has("pan") ? Math.round((pan16 / 65535) * 1000) / 1000 : 0.5,
      tilt: has("tilt") ? Math.round((tilt16 / 65535) * 1000) / 1000 : 0.5,
      zoom: Math.round((read("zoom") / 255) * 1000) / 1000,
    };
  });
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

export interface DmxPendingCue {
  sceneId: string;
  sceneName: string;
  quantize: Quantize;
  atBeat: number;
  beatsUntil: number;
}

/** Live aiming position while calibration mode is on. Not saved to dmx.json. */
export interface DmxCalibrationSession {
  fixtureId: string;
  pan: number;
  tilt: number;
}

export interface DmxRecordNote {
  kind: "ok" | "error" | "info";
  text: string;
  at: number;
}

export interface DmxRecorderStatus {
  listening: boolean;
  port: number;
  universe: number;
  error: string | null;
  receiving: boolean;
  source: string | null;
  packets: number;
  recording: {
    name: string;
    bars: number;
    beatsPerBar: number;
    loopBeats: number;
    elapsedBeats: number;
    progress: number;
    remainingBeats: number;
    secondsLeft: number;
    points: number;
    channels: number;
    universe: number;
  } | null;
  note: DmxRecordNote | null;
}

export interface DmxClipStatus {
  clipId: string;
  name: string;
  bars: number;
  loopBeats: number;
  /** True once the loop start beat has arrived. */
  playing: boolean;
  /** True while the loop waits for the next bar (beat 1). */
  waitingForBar: boolean;
  beatsUntil: number;
  positionBeats: number;
}

export interface DmxStatus {
  at: number;
  rev: number;
  bpm: number;
  beatPosition: number;
  bar: number;
  beatInBar: number;
  beatsPerBar: number;
  beatDurationMs: number;
  cycleMs: number;
  running: boolean;
  frozen: boolean;
  blackout: boolean;
  flash: boolean;
  master: number;
  activeSceneId: string | null;
  queuedCue: DmxPendingCue | null;
  transition: { progress: number; remainingBeats: number } | null;
  calibration: DmxCalibrationSession | null;
  clip: DmxClipStatus | null;
  recorder: DmxRecorderStatus;
  artnet: {
    enabled: boolean;
    host: string;
    port: number;
    fps: number;
    universe: number;
    packetsSent: number;
    lastSentAt: number;
    error: string | null;
  };
  preview: FixturePreview[];
  channels: number[];
}

export interface DmxEngineOptions {
  state?: DmxState;
  output?: ArtNetOutput;
  save?: (state: DmxState) => void;
  onConfig?: (state: DmxState) => void;
  onStatus?: (status: DmxStatus) => void;
  now?: () => number;
  /** Status callback rate. The engine still evaluates at 60 Hz. */
  statusHz?: number;
}

interface TransitionState {
  from: Uint8Array;
  startBeat: number;
  durationBeats: number;
}

interface ActiveRecording {
  startBeat: number;
  bars: number;
  beatsPerBar: number;
  loopBeats: number;
  universe: number;
  name: string;
  values: Uint8Array;
  tracks: Map<number, ClipPoint[]>;
  points: number;
  received: number;
  firstSample: boolean;
  capped: boolean;
}

const MAX_CUSTOM_PROFILES = 64;

export class DmxEngine {
  state: DmxState;
  clock: TempoClock;
  readonly output: ArtNetOutput;
  readonly input: ArtNetInput;
  private readonly save?: (state: DmxState) => void;
  private readonly onConfig?: (state: DmxState) => void;
  private readonly onStatus?: (status: DmxStatus) => void;
  private readonly now: () => number;
  private readonly statusIntervalMs: number;

  private timer: ReturnType<typeof setInterval> | null = null;
  private baseFrame: Uint8Array<ArrayBufferLike> = new Uint8Array(DMX_CHANNELS);
  private frame: Uint8Array<ArrayBufferLike> = new Uint8Array(DMX_CHANNELS);
  private preview: FixturePreview[] = [];
  private lastSentAt = 0;
  private lastStatusAt = 0;
  private sequence = 0;
  private reportedOutputError: string | null = null;

  private overrides = { blackout: false, flash: false, frozen: false };
  private calibration: DmxCalibrationSession | null = null;
  private recording: ActiveRecording | null = null;
  private recordNote: DmxRecordNote | null = null;
  private clipPlayback: { clipId: string; startBeat: number } | null = null;
  private inputPackets = 0;
  private inputLastAt = 0;
  private inputLastSource: string | null = null;
  private wasRunningBeforeFreeze = true;
  private pending: { sceneId: string; atBeat: number; quantize: Quantize } | null = null;
  private transition: TransitionState | null = null;
  private activeSceneId: string | null = null;
  private tapTimes: number[] = [];

  constructor(options: DmxEngineOptions = {}) {
    this.state = options.state ?? createDefaultDmxState();
    this.output = options.output ?? new ArtNetOutput();
    this.save = options.save;
    this.onConfig = options.onConfig;
    this.onStatus = options.onStatus;
    this.now = options.now ?? (() => Date.now());
    this.statusIntervalMs = 1000 / Math.min(30, Math.max(1, options.statusHz ?? 12));
    this.clock = new TempoClock(this.state.bpm, this.now(), this.state.running);
    this.input = new ArtNetInput(this.now);
    this.input.onDmx = (universe, data, rinfo, now) => {
      this.ingestArtNet(universe, data, now, rinfo);
    };
    this.render(this.now(), false);
  }

  // ----- Lifecycle ---------------------------------------------------------

  start(): void {
    if (this.timer) return;
    const now = this.now();
    this.lastSentAt = 0;
    this.lastStatusAt = 0;
    if (this.state.input.enabled) this.input.open(this.state.input.port);
    this.timer = setInterval(() => this.tick(), 1000 / 60);
    this.tick(now);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.output.close();
    this.input.close();
    this.recording = null;
  }

  /** Advances the engine by one 60 Hz step. Tests can call this directly. */
  tick(now = this.now()): void {
    if (this.overrides.frozen) {
      this.sendFrame(now);
      this.emitStatus(now, true);
      return;
    }

    const beatPosition = this.clock.position(now);
    if (this.pending && this.clock.running && beatPosition >= this.pending.atBeat) {
      const scene = this.state.scenes.find((item) => item.id === this.pending?.sceneId);
      this.pending = null;
      if (scene) {
        this.applySceneNow(scene, beatPosition);
        this.activeSceneId = scene.id;
        this.commit();
      } else {
        // The scene was removed while it was queued.
        this.emitConfig();
      }
    }

    if (this.recording && beatPosition - this.recording.startBeat >= this.recording.loopBeats) {
      this.finishRecording(now, false);
    }

    this.render(now, true);
  }

  private render(now: number, send: boolean): void {
    const beatPosition = this.clock.position(now);
    let target = evaluateFrame(this.state, beatPosition);

    if (this.transition) {
      if (this.transition.durationBeats <= 0 || !this.clock.running) {
        this.transition = null;
      } else {
        const progress = (beatPosition - this.transition.startBeat) / this.transition.durationBeats;
        if (progress >= 1) {
          this.transition = null;
        } else {
          const t = clamp01(progress);
          const from = this.transition.from;
          for (let index = 0; index < DMX_CHANNELS; index += 1) {
            target[index] = Math.round(from[index] + (target[index] - from[index]) * t);
          }
        }
      }
    }

    if (this.clipPlayback) {
      const playback = this.clipPlayback;
      const clip = this.state.clips.find((item) => item.id === playback.clipId);
      if (!clip) {
        this.clipPlayback = null;
      } else if (beatPosition >= playback.startBeat - 1e-9) {
        applyClipFrame(target, clip, beatPosition - playback.startBeat);
      }
    }

    this.baseFrame = target;
    this.frame = new Uint8Array(target);
    applyCalibrationOverride(this.frame, this.state, this.calibration);
    applyOverrides(this.frame, this.state, this.overrides);
    this.preview = buildPreview(this.state, this.frame);
    if (send) {
      this.sendFrame(now);
      this.emitStatus(now, false);
    }
  }

  private sendFrame(now: number): void {
    const output = this.state.output;
    const interval = 1000 / output.fps;
    if (!output.enabled) return;
    if (this.lastSentAt && now - this.lastSentAt < interval - 1) return;
    this.lastSentAt = now;
    this.sequence = (this.sequence % 255) + 1;
    const result = this.output.send(this.frame, output.host, output.port, output.universe, this.sequence);
    if (!result.ok) this.output.lastError = result.error;
    const error = this.output.lastError;
    if (error !== this.reportedOutputError) {
      this.reportedOutputError = error;
      this.emitConfig();
    }
  }

  private emitStatus(now: number, force: boolean): void {
    if (!this.onStatus) return;
    if (!force && this.lastStatusAt && now - this.lastStatusAt < this.statusIntervalMs) return;
    this.lastStatusAt = now;
    this.onStatus(this.status(now));
  }

  private emitConfig(): void {
    this.onConfig?.(this.state);
  }

  private commit(): void {
    this.state.rev += 1;
    this.save?.(this.state);
    this.onConfig?.(this.state);
  }

  // ----- Status ------------------------------------------------------------

  status(now = this.now()): DmxStatus {
    const beatPosition = this.clock.position(now);
    const bar = Math.floor(beatPosition / this.state.beatsPerBar) + 1;
    const beatInBar = Math.floor(beatPosition % this.state.beatsPerBar) + 1;
    let queuedCue: DmxPendingCue | null = null;
    if (this.pending) {
      const scene = this.state.scenes.find((item) => item.id === this.pending?.sceneId);
      queuedCue = {
        sceneId: this.pending.sceneId,
        sceneName: scene?.name ?? "Removed scene",
        quantize: this.pending.quantize,
        atBeat: this.pending.atBeat,
        beatsUntil: Math.max(0, this.pending.atBeat - beatPosition),
      };
    }
    let transition: DmxStatus["transition"] = null;
    if (this.transition) {
      const elapsed = beatPosition - this.transition.startBeat;
      const progress = clamp01(elapsed / this.transition.durationBeats);
      transition = {
        progress: Math.round(progress * 1000) / 1000,
        remainingBeats: Math.max(0, Math.round((this.transition.durationBeats - elapsed) * 1000) / 1000),
      };
    }
    let clipStatus: DmxClipStatus | null = null;
    if (this.clipPlayback) {
      const clip = this.state.clips.find((item) => item.id === this.clipPlayback?.clipId);
      if (!clip) {
        this.clipPlayback = null;
      } else {
        const loopBeats = clipLoopBeats(clip);
        const waiting = beatPosition < this.clipPlayback.startBeat - 1e-9;
        const elapsed = beatPosition - this.clipPlayback.startBeat;
        const offset = waiting || loopBeats <= 0 ? 0 : ((elapsed % loopBeats) + loopBeats) % loopBeats;
        clipStatus = {
          clipId: clip.id,
          name: clip.name,
          bars: clip.bars,
          loopBeats,
          playing: !waiting,
          waitingForBar: waiting,
          beatsUntil: waiting ? Math.max(0, this.clipPlayback.startBeat - beatPosition) : 0,
          positionBeats: Math.round(offset * 1000) / 1000,
        };
      }
    }
    const recording = this.recording;
    let recordingStatus: DmxRecorderStatus["recording"] = null;
    if (recording) {
      const elapsed = Math.min(recording.loopBeats, Math.max(0, beatPosition - recording.startBeat));
      const remaining = Math.max(0, recording.loopBeats - elapsed);
      recordingStatus = {
        name: recording.name,
        bars: recording.bars,
        beatsPerBar: recording.beatsPerBar,
        loopBeats: recording.loopBeats,
        elapsedBeats: Math.round(elapsed * 1000) / 1000,
        progress: recording.loopBeats > 0 ? Math.round((elapsed / recording.loopBeats) * 1000) / 1000 : 0,
        remainingBeats: Math.round(remaining * 1000) / 1000,
        secondsLeft: Math.round(((remaining * 60000) / Math.max(1, this.state.bpm)) * 10) / 10,
        points: recording.points,
        channels: recording.tracks.size,
        universe: recording.universe,
      };
    }
    const recorder: DmxRecorderStatus = {
      listening: this.input.listening,
      port: this.state.input.port,
      universe: this.state.input.universe,
      error: this.input.lastError,
      receiving: this.inputLastAt > 0 && now - this.inputLastAt < 2000,
      source: this.inputLastSource,
      packets: this.inputPackets,
      recording: recordingStatus,
      note: this.recordNote,
    };
    return {
      at: now,
      rev: this.state.rev,
      bpm: this.state.bpm,
      beatPosition,
      bar,
      beatInBar,
      beatsPerBar: this.state.beatsPerBar,
      beatDurationMs: beatDurationMs(this.state.bpm),
      cycleMs: cycleDurationMs(this.state.bpm, this.state.transitionBeats || 1),
      running: this.state.running && !this.overrides.frozen,
      frozen: this.overrides.frozen,
      blackout: this.overrides.blackout,
      flash: this.overrides.flash,
      master: this.state.master,
      activeSceneId: this.activeSceneId,
      queuedCue,
      transition,
      calibration: this.calibration ? { ...this.calibration } : null,
      clip: clipStatus,
      recorder,
      artnet: {
        enabled: this.state.output.enabled,
        host: this.state.output.host,
        port: this.state.output.port,
        fps: this.state.output.fps,
        universe: this.state.output.universe,
        packetsSent: this.output.packetsSent,
        lastSentAt: this.output.lastSentAt,
        error: this.output.lastError,
      },
      preview: this.preview,
      channels: Array.from(this.frame),
    };
  }

  snapshot(): DmxState {
    return this.state;
  }

  groupFixtures(groupId: string): DmxFixture[] {
    return this.state.fixtures.filter((fixture) => fixture.groupId === groupId);
  }

  // ----- Action dispatch ---------------------------------------------------

  applyAction(action: string, body: Record<string, unknown> = {}): DmxActionResult {
    const now = this.now();
    switch (action) {
      case "setBpm":
        return this.setBpm(body.bpm);
      case "tap":
        return this.tap(now);
      case "resync":
        return this.resync(now);
      case "setRunning":
        return this.setRunning(body.running === true, now);
      case "setTransport":
        return this.setTransport(body, now);
      case "setOutput":
        return this.setOutput(body);
      case "setInput":
        return this.setInput(body);
      case "recordClip":
        return this.recordClip(body, now);
      case "cancelRecord":
        return this.cancelRecord(now);
      case "playClip":
        return this.playClip(body, now);
      case "stopClip":
        return this.stopClip(now);
      case "renameClip":
        return this.renameClip(body);
      case "removeClip":
        return this.removeClip(body, now);
      case "addGroup":
        return this.addGroup(body);
      case "updateGroup":
        return this.updateGroup(body);
      case "removeGroup":
        return this.removeGroup(body);
      case "addFixture":
        return this.addFixture(body);
      case "addLibraryFixture":
        return this.addLibraryFixture(body);
      case "updateFixture":
        return this.updateFixture(body);
      case "removeFixture":
        return this.removeFixture(body);
      case "startCalibration":
        return this.startCalibration(body, now);
      case "moveCalibration":
        return this.moveCalibration(body, now);
      case "saveCalibrationPoint":
        return this.saveCalibrationPoint(body, now);
      case "clearCalibration":
        return this.clearCalibration(body);
      case "stopCalibration":
        return this.stopCalibration(now);
      case "saveProfile":
        return this.saveProfile(body);
      case "removeProfile":
        return this.removeProfile(body);
      case "savePalette":
        return this.savePalette(body);
      case "removePalette":
        return this.removePalette(body);
      case "captureScene":
        return this.captureScene(body);
      case "renameScene":
        return this.renameScene(body);
      case "removeScene":
        return this.removeScene(body);
      case "triggerScene":
        return this.triggerScene(body, now);
      default:
        return { ok: false, error: "Unknown DMX action." };
    }
  }

  // ----- Clock and transport ----------------------------------------------

  private setBpm(raw: unknown): DmxActionResult {
    const bpm = Number(raw);
    if (!Number.isFinite(bpm) || bpm < 30 || bpm > 300) {
      return { ok: false, error: "BPM must be from 30 to 300." };
    }
    this.clock.setBpm(bpm, this.now());
    this.state.bpm = Math.round(bpm * 100) / 100;
    this.tapTimes = [];
    this.commit();
    return { ok: true };
  }

  private tap(now: number): DmxActionResult {
    const last = this.tapTimes[this.tapTimes.length - 1];
    if (last !== undefined && now - last > 2500) this.tapTimes = [];
    this.tapTimes.push(now);
    if (this.tapTimes.length > 6) this.tapTimes.shift();
    if (this.tapTimes.length < 2) {
      this.emitConfig();
      return { ok: true, taps: 1 };
    }
    let total = 0;
    for (let index = 1; index < this.tapTimes.length; index += 1) total += this.tapTimes[index] - this.tapTimes[index - 1];
    const average = total / (this.tapTimes.length - 1);
    const bpm = Math.min(300, Math.max(30, 60000 / average));
    this.clock.setBpm(bpm, now);
    this.state.bpm = Math.round(bpm * 100) / 100;
    this.commit();
    return { ok: true, taps: this.tapTimes.length };
  }

  private resync(now: number): DmxActionResult {
    this.clock.resync(now);
    this.pending = null;
    this.transition = null;
    this.tapTimes = [];
    this.emitConfig();
    return { ok: true };
  }

  private setRunning(running: boolean, now: number): DmxActionResult {
    this.state.running = running;
    if (!this.overrides.frozen) this.clock.setRunning(running, now);
    this.wasRunningBeforeFreeze = running;
    this.commit();
    return { ok: true };
  }

  private setTransport(body: Record<string, unknown>, now: number): DmxActionResult {
    let stateChanged = false;

    if ("master" in body) {
      const master = Number(body.master);
      if (!Number.isFinite(master) || master < 0 || master > 1) {
        return { ok: false, error: "Master intensity must be from 0 to 1." };
      }
      const rounded = Math.round(master * 1000) / 1000;
      if (rounded !== this.state.master) {
        this.state.master = rounded;
        stateChanged = true;
      }
    }
    if ("quantize" in body) {
      const quantize = QUANTIZE_MODES.find((item) => item === body.quantize);
      if (!quantize) return { ok: false, error: "Choose a valid quantize mode." };
      if (quantize !== this.state.quantize) {
        this.state.quantize = quantize;
        stateChanged = true;
      }
    }
    if ("transitionBeats" in body) {
      const beats = Number(body.transitionBeats);
      if (!Number.isFinite(beats) || beats < 0 || beats > 32) {
        return { ok: false, error: "Transition length must be from 0 to 32 beats." };
      }
      const rounded = Math.round(beats * 100) / 100;
      if (rounded !== this.state.transitionBeats) {
        this.state.transitionBeats = rounded;
        stateChanged = true;
      }
    }
    if ("blackout" in body) this.overrides.blackout = body.blackout === true;
    if ("flash" in body) this.overrides.flash = body.flash === true;
    if ("freeze" in body) {
      const freeze = body.freeze === true;
      if (freeze !== this.overrides.frozen) {
        if (freeze) {
          this.wasRunningBeforeFreeze = this.state.running;
          this.clock.setRunning(false, now);
          this.overrides.frozen = true;
        } else {
          this.overrides.frozen = false;
          this.clock.setRunning(this.wasRunningBeforeFreeze && this.state.running, now);
        }
      }
    }

    if (stateChanged) this.commit();
    else this.emitConfig();
    // Re-render at once so the API reply and the first status frame after a
    // flash, blackout, or freeze release never show the old override.
    this.tick(now);
    return { ok: true };
  }

  private setOutput(body: Record<string, unknown>): DmxActionResult {
    const next = { ...this.state.output };
    if ("enabled" in body) next.enabled = body.enabled === true;
    if ("host" in body) {
      const host = validHost(body.host);
      if (!host) return { ok: false, error: "Enter an Art-Net host such as 127.0.0.1 or 192.168.1.50." };
      next.host = host;
    }
    if ("port" in body) {
      const port = validPort(body.port);
      if (port === null) return { ok: false, error: "Choose an Art-Net port from 1 to 65535." };
      next.port = port;
    }
    if ("fps" in body) {
      const fps = Number(body.fps);
      if (!Number.isInteger(fps) || fps < 20 || fps > 60) {
        return { ok: false, error: "Frame rate must be from 20 to 60 frames per second." };
      }
      next.fps = fps;
    }
    if ("universe" in body) {
      const universe = Number(body.universe);
      if (!Number.isInteger(universe) || universe < 0 || universe > 15) {
        return { ok: false, error: "Universe must be from 1 to 16." };
      }
      next.universe = universe;
    }
    this.state.output = next;
    this.lastSentAt = 0;
    this.commit();
    return { ok: true };
  }

  // ----- Art-Net input and recorded loops ----------------------------------

  private syncInputSocket(): void {
    if (!this.state.input.enabled) {
      this.input.close();
      return;
    }
    this.input.open(this.state.input.port);
  }

  private resetInputStats(): void {
    this.inputPackets = 0;
    this.inputLastAt = 0;
    this.inputLastSource = null;
  }

  /** True when a received packet came from our own Art-Net output socket. */
  private isOwnOutput(rinfo: { address: string; port: number }): boolean {
    if (!this.output.boundPort || rinfo.port !== this.output.boundPort) return false;
    if (rinfo.address.startsWith("127.")) return true;
    return localIpv4Addresses().includes(rinfo.address);
  }

  private setInput(body: Record<string, unknown>): DmxActionResult {
    if (this.recording) return { ok: false, error: "Stop the recording before you change Art-Net input." };
    const next = { ...this.state.input };
    if ("enabled" in body) next.enabled = body.enabled === true;
    if ("port" in body) {
      const port = validPort(body.port);
      if (port === null) return { ok: false, error: "Choose an Art-Net input port from 1 to 65535." };
      next.port = port;
    }
    if ("universe" in body) {
      const universe = Number(body.universe);
      if (!Number.isInteger(universe) || universe < 0 || universe > 15) {
        return { ok: false, error: "Universe must be from 1 to 16." };
      }
      next.universe = universe;
    }
    const changed = next.enabled !== this.state.input.enabled || next.port !== this.state.input.port || next.universe !== this.state.input.universe;
    this.state.input = next;
    if (changed) {
      this.resetInputStats();
      this.syncInputSocket();
    }
    this.commit();
    this.emitStatus(this.now(), true);
    return { ok: true };
  }

  /** Feeds one ArtDmx packet into the recorder. The UDP listener calls this; tests call it directly. */
  ingestArtNet(
    universe: number,
    data: Uint8Array,
    now = this.now(),
    rinfo?: { address?: string; port?: number },
  ): void {
    if (rinfo?.address !== undefined && rinfo.port !== undefined && this.isOwnOutput({ address: rinfo.address, port: rinfo.port })) {
      return;
    }
    if (universe !== this.state.input.universe) return;
    this.inputPackets += 1;
    this.inputLastAt = now;
    if (rinfo?.address) this.inputLastSource = rinfo.address;
    const recording = this.recording;
    if (!recording || universe !== recording.universe) return;
    const beat = this.clock.position(now) - recording.startBeat;
    if (beat < 0 || beat >= recording.loopBeats) return;
    recording.received += 1;
    // The first packet defines the start of the loop, so its values sit at beat 0.
    const offset = recording.firstSample ? 0 : beat;
    recording.firstSample = false;
    const count = Math.min(DMX_CHANNELS, data.length);
    for (let channel = 0; channel < count; channel += 1) {
      const value = data[channel];
      if (value === recording.values[channel]) continue;
      recording.values[channel] = value;
      if (recording.points >= MAX_CLIP_POINTS) {
        recording.capped = true;
        continue;
      }
      let track = recording.tracks.get(channel);
      if (!track) {
        track = [];
        if (offset > 0) {
          track.push([0, 0]);
          recording.points += 1;
        }
        recording.tracks.set(channel, track);
      }
      const beatOffset = Math.round(offset * 1000) / 1000;
      const last = track[track.length - 1];
      if (last && beatOffset <= last[0]) {
        last[1] = value;
      } else {
        track.push([beatOffset, value]);
        recording.points += 1;
      }
    }
  }

  private recordClip(body: Record<string, unknown>, now: number): DmxActionResult {
    if (this.recording) return { ok: false, error: "A recording is already running." };
    if (this.state.clips.length >= MAX_CLIPS) {
      return { ok: false, error: `You can have up to ${MAX_CLIPS} recorded loops. Delete one first.` };
    }
    const bars = Number(body.bars);
    if (!Number.isInteger(bars) || !CLIP_BARS_CHOICES.includes(bars)) {
      return { ok: false, error: "Choose a loop length of 1, 2, 4, 8, or 16 bars." };
    }
    if (!this.clock.running || this.overrides.frozen) {
      return { ok: false, error: "Start the clock before you record a loop." };
    }
    const name = cleanName(body.name, 28) || `Loop ${this.state.clips.length + 1}`;
    let configChanged = false;
    if (!this.state.input.enabled) {
      // Recording turns the listener on, so one press is enough.
      this.state.input = { ...this.state.input, enabled: true };
      configChanged = true;
    }
    this.syncInputSocket();
    const beatsPerBar = this.state.beatsPerBar;
    const loopBeats = bars * beatsPerBar;
    this.recording = {
      startBeat: this.clock.position(now),
      bars,
      beatsPerBar,
      loopBeats,
      universe: this.state.input.universe,
      name,
      values: new Uint8Array(DMX_CHANNELS),
      tracks: new Map(),
      points: 0,
      received: 0,
      firstSample: true,
      capped: false,
    };
    this.recordNote = null;
    if (configChanged) this.commit();
    else this.emitConfig();
    this.emitStatus(now, true);
    return { ok: true, loopBeats };
  }

  private cancelRecord(now: number): DmxActionResult {
    if (!this.recording) return { ok: true };
    this.finishRecording(now, true);
    return { ok: true };
  }

  /** Saves the running recording as a loop, or reports why it could not be saved. */
  private finishRecording(now: number, cancelled: boolean): void {
    const recording = this.recording;
    if (!recording) return;
    this.recording = null;
    if (cancelled) {
      this.recordNote = { kind: "info", text: "Recording cancelled.", at: now };
      this.emitStatus(now, true);
      return;
    }
    if (recording.received === 0 || recording.tracks.size === 0) {
      const text =
        recording.received === 0
          ? `No Art-Net packets arrived on universe ${recording.universe + 1} (UDP ${this.state.input.port}). Check that MadMapper sends Art-Net to this computer.`
          : "The loop was empty: every channel stayed at zero.";
      this.recordNote = { kind: "error", text, at: now };
      this.emitStatus(now, true);
      return;
    }
    const tracks: ClipTrack[] = [...recording.tracks.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([channel, points]) => ({ channel: channel + 1, points }));
    const clip: DmxClip = {
      id: dmxId("c"),
      name: recording.name,
      bars: recording.bars,
      beatsPerBar: recording.beatsPerBar,
      universe: recording.universe,
      tracks,
    };
    this.state.clips = [...this.state.clips, clip];
    let text = `Loop "${clip.name}" saved · ${clip.bars} bar${clip.bars === 1 ? "" : "s"} · ${tracks.length} channel${tracks.length === 1 ? "" : "s"}.`;
    if (recording.capped) text += " The loop was full, so some late changes were skipped.";
    this.recordNote = { kind: "ok", text, at: now };
    this.commit();
    this.emitStatus(now, true);
  }

  private playClip(body: Record<string, unknown>, now: number): DmxActionResult {
    const clipId = typeof body.clipId === "string" ? body.clipId : "";
    const clip = this.state.clips.find((item) => item.id === clipId);
    if (!clip) return { ok: false, error: "That loop does not exist." };
    const beatPosition = this.clock.position(now);
    const beatsPerBar = this.state.beatsPerBar;
    let startBeat = beatPosition;
    let queued = false;
    if (this.clock.running && !this.overrides.frozen) {
      const remainder = beatPosition % beatsPerBar;
      const atBarStart = remainder < 0.02 || beatsPerBar - remainder < 0.02;
      if (!atBarStart) {
        startBeat = nextQuantizedBeat(beatPosition, "bar", beatsPerBar) ?? beatPosition;
        queued = true;
      }
    }
    this.clipPlayback = { clipId, startBeat };
    this.render(now, true);
    this.emitStatus(now, true);
    return { ok: true, queued };
  }

  private stopClip(now: number): DmxActionResult {
    if (!this.clipPlayback) return { ok: true };
    this.clipPlayback = null;
    this.render(now, true);
    this.emitStatus(now, true);
    return { ok: true };
  }

  private renameClip(body: Record<string, unknown>): DmxActionResult {
    const clipId = typeof body.clipId === "string" ? body.clipId : "";
    const clip = this.state.clips.find((item) => item.id === clipId);
    if (!clip) return { ok: false, error: "That loop does not exist." };
    const name = cleanName(body.name, 28);
    if (!name) return { ok: false, error: "Give the loop a name." };
    clip.name = name;
    this.commit();
    return { ok: true };
  }

  private removeClip(body: Record<string, unknown>, now: number): DmxActionResult {
    const clipId = typeof body.clipId === "string" ? body.clipId : "";
    if (!this.state.clips.some((clip) => clip.id === clipId)) {
      return { ok: false, error: "That loop does not exist." };
    }
    this.state.clips = this.state.clips.filter((clip) => clip.id !== clipId);
    if (this.clipPlayback?.clipId === clipId) this.clipPlayback = null;
    this.commit();
    this.render(now, true);
    this.emitStatus(now, true);
    return { ok: true };
  }

  // ----- Groups ------------------------------------------------------------

  private paletteIds(): Set<string> {
    return new Set(this.state.palettes.map((palette) => palette.id));
  }

  private addGroup(body: Record<string, unknown>): DmxActionResult {
    if (this.state.groups.length >= MAX_GROUPS) {
      return { ok: false, error: `You can have up to ${MAX_GROUPS} groups.` };
    }
    let id = dmxId("g");
    while (this.state.groups.some((group) => group.id === id)) id = dmxId("g");
    const name = cleanName(body.name, 28) || `Group ${this.state.groups.length + 1}`;
    const group = defaultGroup(id, name);
    group.paletteId = this.state.palettes[0]?.id ?? null;
    this.state.groups.push(group);
    this.commit();
    return { ok: true, groupId: id };
  }

  private updateGroup(body: Record<string, unknown>): DmxActionResult {
    const groupId = typeof body.groupId === "string" ? body.groupId : "";
    const group = this.state.groups.find((item) => item.id === groupId);
    if (!group) return { ok: false, error: "That group does not exist." };
    const checked = applyGroupPatch(group, body.patch, { paletteIds: this.paletteIds() });
    if (!checked.ok) return checked;
    const index = this.state.groups.findIndex((item) => item.id === groupId);
    this.state.groups[index] = checked.group;
    this.commit();
    return { ok: true };
  }

  private removeGroup(body: Record<string, unknown>): DmxActionResult {
    const groupId = typeof body.groupId === "string" ? body.groupId : "";
    if (!this.state.groups.some((group) => group.id === groupId)) {
      return { ok: false, error: "That group does not exist." };
    }
    this.state.groups = this.state.groups.filter((group) => group.id !== groupId);
    for (const fixture of this.state.fixtures) {
      if (fixture.groupId === groupId) fixture.groupId = null;
    }
    for (const scene of this.state.scenes) delete scene.layers[groupId];
    this.commit();
    return { ok: true };
  }

  // ----- Fixtures and profiles --------------------------------------------

  private checkFixtureSet(fixtures: DmxFixture[], profiles: FixtureProfile[]): DmxActionResult {
    for (let index = 0; index < fixtures.length; index += 1) {
      const fixture = fixtures[index];
      const profile = profiles.find((item) => item.id === fixture.profileId);
      if (!profile) return { ok: false, error: `${fixture.name} uses a profile that does not exist.` };
      const conflict = findAddressConflict(fixtures, profiles, fixture.address, profile.channels.length, fixture.id);
      if (conflict) {
        return {
          ok: false,
          error: `${fixture.name} at address ${fixture.address} overlaps ${conflict.name} at address ${conflict.address}.`,
        };
      }
    }
    return { ok: true };
  }

  private addFixture(body: Record<string, unknown>): DmxActionResult {
    if (this.state.fixtures.length >= MAX_FIXTURES) {
      return { ok: false, error: `You can have up to ${MAX_FIXTURES} fixtures.` };
    }
    const profiles = allProfiles(this.state.customProfiles);
    const profileId = typeof body.profileId === "string" ? body.profileId : "";
    const profile = profiles.find((item) => item.id === profileId);
    if (!profile) return { ok: false, error: "Choose a fixture profile." };
    const raw = {
      name: cleanName(body.name, 40) || `Fixture ${this.state.fixtures.length + 1}`,
      profileId,
      address: body.address,
      groupId: body.groupId ?? null,
    };
    const base: DmxFixture = { id: dmxId("f"), name: raw.name, profileId, address: 1, groupId: null };
    const checked = applyFixturePatch(
      base,
      raw,
      profiles,
      new Set(this.state.groups.map((group) => group.id)),
    );
    if (!checked.ok) return checked;
    const next = [...this.state.fixtures, checked.fixture];
    const conflict = this.checkFixtureSet(next, profiles);
    if (!conflict.ok) return conflict;
    this.state.fixtures = next;
    this.commit();
    return { ok: true, fixtureId: checked.fixture.id };
  }

  private findFreeAddress(channelCount: number): number | null {
    const profiles = allProfiles(this.state.customProfiles);
    const used = new Uint8Array(DMX_CHANNELS + 1);
    for (const fixture of this.state.fixtures) {
      const profile = profiles.find((item) => item.id === fixture.profileId);
      const length = profile?.channels.length ?? 0;
      for (let offset = 0; offset < length; offset += 1) {
        const channel = fixture.address + offset;
        if (channel >= 1 && channel <= DMX_CHANNELS) used[channel] = 1;
      }
    }
    for (let start = 1; start + channelCount - 1 <= DMX_CHANNELS; start += 1) {
      let free = true;
      for (let offset = 0; offset < channelCount; offset += 1) {
        if (used[start + offset]) {
          free = false;
          break;
        }
      }
      if (free) return start;
    }
    return null;
  }

  private addLibraryFixture(body: Record<string, unknown>): DmxActionResult {
    if (this.state.fixtures.length >= MAX_FIXTURES) {
      return { ok: false, error: `You can have up to ${MAX_FIXTURES} fixtures.` };
    }
    const libraryId = typeof body.libraryId === "string" ? body.libraryId : "";
    const entry = findLibraryFixture(libraryId);
    if (!entry) return { ok: false, error: "Pick a lamp from the fixture library." };
    const modeIndex = Number(body.modeIndex);
    const mode = Number.isInteger(modeIndex) ? entry.modes[modeIndex] : undefined;
    if (!mode) return { ok: false, error: "Pick a channel mode for this lamp." };
    if (mode.channels.length < 1 || mode.channels.length > MAX_PROFILE_CHANNELS) {
      return { ok: false, error: `This mode needs 1 to ${MAX_PROFILE_CHANNELS} channels.` };
    }

    const profileId = libraryProfileId(entry.id, modeIndex);
    const existingProfile = this.state.customProfiles.find((profile) => profile.id === profileId);
    let nextProfiles = this.state.customProfiles;
    if (!existingProfile) {
      if (this.state.customProfiles.length >= MAX_CUSTOM_PROFILES) {
        return { ok: false, error: `You can have up to ${MAX_CUSTOM_PROFILES} profiles.` };
      }
      const checked = sanitizeProfile(
        {
          name: `${entry.manufacturer} ${entry.model} (${mode.name})`,
          channels: mode.channels,
        },
        profileId,
      );
      if (!checked.ok) return checked;
      nextProfiles = [...this.state.customProfiles, checked.profile];
    }
    const profiles = allProfiles(nextProfiles);

    let name = cleanName(body.name, 40);
    if (!name) {
      const base = cleanName(entry.model, 36) || "Library fixture";
      name = base;
      let copy = 2;
      while (this.state.fixtures.some((fixture) => fixture.name.toLowerCase() === name.toLowerCase())) {
        name = `${base} ${copy}`;
        copy += 1;
      }
    }

    const autoAddress = body.address === undefined || body.address === null || String(body.address).trim() === "";
    let address: unknown = body.address;
    if (autoAddress) {
      const free = this.findFreeAddress(mode.channels.length);
      if (free === null) {
        return { ok: false, error: `No free block of ${mode.channels.length} channels is left in this universe.` };
      }
      address = free;
    }

    const groupId = body.groupId ?? null;
    const base: DmxFixture = { id: dmxId("f"), name, profileId, address: 1, groupId: null };
    const checked = applyFixturePatch(
      base,
      { name, profileId, address, groupId },
      profiles,
      new Set(this.state.groups.map((group) => group.id)),
    );
    if (!checked.ok) return checked;
    const next = [...this.state.fixtures, checked.fixture];
    const conflict = this.checkFixtureSet(next, profiles);
    if (!conflict.ok) return conflict;

    this.state.customProfiles = nextProfiles;
    this.state.fixtures = next;
    this.commit();
    return { ok: true, fixtureId: checked.fixture.id, profileId, address: checked.fixture.address, name: checked.fixture.name };
  }

  private updateFixture(body: Record<string, unknown>): DmxActionResult {
    const fixtureId = typeof body.fixtureId === "string" ? body.fixtureId : "";
    const index = this.state.fixtures.findIndex((fixture) => fixture.id === fixtureId);
    if (index < 0) return { ok: false, error: "That fixture does not exist." };
    const profiles = allProfiles(this.state.customProfiles);
    const checked = applyFixturePatch(
      this.state.fixtures[index],
      body.patch,
      profiles,
      new Set(this.state.groups.map((group) => group.id)),
    );
    if (!checked.ok) return checked;
    const next = this.state.fixtures.map((fixture, itemIndex) => (itemIndex === index ? checked.fixture : fixture));
    const conflict = this.checkFixtureSet(next, profiles);
    if (!conflict.ok) return conflict;
    this.state.fixtures = next;
    this.commit();
    return { ok: true };
  }

  private removeFixture(body: Record<string, unknown>): DmxActionResult {
    const fixtureId = typeof body.fixtureId === "string" ? body.fixtureId : "";
    const removed = this.state.fixtures.find((fixture) => fixture.id === fixtureId);
    if (!removed) {
      return { ok: false, error: "That fixture does not exist." };
    }
    this.state.fixtures = this.state.fixtures.filter((fixture) => fixture.id !== fixtureId);
    if (this.calibration?.fixtureId === fixtureId) this.calibration = null;
    // Library profiles are generated on demand. Drop one when its last fixture goes.
    if (removed.profileId.startsWith("lib_") && !this.state.fixtures.some((fixture) => fixture.profileId === removed.profileId)) {
      this.state.customProfiles = this.state.customProfiles.filter((profile) => profile.id !== removed.profileId);
    }
    this.commit();
    return { ok: true };
  }

  // ----- Moving-head calibration --------------------------------------------

  /** Turns calibration mode on for one moving head and points it at its saved middle or the group's centre. */
  private startCalibration(body: Record<string, unknown>, now: number): DmxActionResult {
    const fixtureId = typeof body.fixtureId === "string" ? body.fixtureId : "";
    const fixture = this.state.fixtures.find((item) => item.id === fixtureId);
    if (!fixture) return { ok: false, error: "That fixture does not exist." };
    const profile = findProfile(fixture.profileId, this.state.customProfiles);
    if (!profile || !profile.channels.includes("pan") || !profile.channels.includes("tilt")) {
      return { ok: false, error: "Only a moving head with pan and tilt can be calibrated." };
    }
    const group = this.state.groups.find((item) => item.id === fixture.groupId);
    let pan = group ? (group.movement.panMin + group.movement.panMax) / 2 : 0.5;
    let tilt = group ? (group.movement.tiltMin + group.movement.tiltMax) / 2 : 0.5;
    const calibration = fixture.calibration;
    if (calibration && isCalibrationReady(calibration)) {
      const middle = calibration.center ?? mapCalibration(calibration, 0.5, 0.5);
      pan = middle.pan;
      tilt = middle.tilt;
    } else if (calibration?.center) {
      pan = calibration.center.pan;
      tilt = calibration.center.tilt;
    }
    this.calibration = {
      fixtureId,
      pan: Math.round(clamp01(pan) * 100000) / 100000,
      tilt: Math.round(clamp01(tilt) * 100000) / 100000,
    };
    this.render(now, true);
    this.emitStatus(now, true);
    return { ok: true };
  }

  /** Moves the calibrated head by hand. This replaces the movement layer for that head. */
  private moveCalibration(body: Record<string, unknown>, now: number): DmxActionResult {
    const fixtureId = typeof body.fixtureId === "string" ? body.fixtureId : "";
    if (!this.calibration || this.calibration.fixtureId !== fixtureId) {
      const started = this.startCalibration({ fixtureId }, now);
      if (!started.ok) return started;
    }
    const session = this.calibration as DmxCalibrationSession;
    const pan = "pan" in body ? Number(body.pan) : session.pan;
    const tilt = "tilt" in body ? Number(body.tilt) : session.tilt;
    if (!Number.isFinite(pan) || !Number.isFinite(tilt)) {
      return { ok: false, error: "Pan and tilt must be numbers from 0 to 1." };
    }
    this.calibration = {
      fixtureId,
      pan: Math.round(clamp01(pan) * 100000) / 100000,
      tilt: Math.round(clamp01(tilt) * 100000) / 100000,
    };
    this.render(now, true);
    this.emitStatus(now, true);
    return { ok: true };
  }

  /** Saves the current aiming position as a corner or the middle of the room area. */
  private saveCalibrationPoint(body: Record<string, unknown>, now: number): DmxActionResult {
    const fixtureId = typeof body.fixtureId === "string" ? body.fixtureId : "";
    const rawPoint = typeof body.point === "string" ? body.point : "";
    const point = (CALIBRATION_POINTS as readonly string[]).includes(rawPoint) ? (rawPoint as CalibrationPoint) : null;
    if (!point) return { ok: false, error: "Choose a calibration point." };
    const index = this.state.fixtures.findIndex((fixture) => fixture.id === fixtureId);
    if (index < 0) return { ok: false, error: "That fixture does not exist." };
    if (!this.calibration || this.calibration.fixtureId !== fixtureId) {
      const started = this.startCalibration({ fixtureId }, now);
      if (!started.ok) return started;
    }
    const session = this.calibration as DmxCalibrationSession;
    const calibration: FixtureCalibration = { ...(this.state.fixtures[index].calibration ?? {}) };
    calibration[point] = { pan: session.pan, tilt: session.tilt };
    this.state.fixtures = this.state.fixtures.map((fixture, itemIndex) =>
      itemIndex === index ? { ...fixture, calibration } : fixture,
    );
    this.commit();
    this.emitStatus(now, true);
    return { ok: true, point, calibrationReady: isCalibrationReady(calibration) };
  }

  /** Removes the saved room area for one head. */
  private clearCalibration(body: Record<string, unknown>): DmxActionResult {
    const fixtureId = typeof body.fixtureId === "string" ? body.fixtureId : "";
    const index = this.state.fixtures.findIndex((fixture) => fixture.id === fixtureId);
    if (index < 0) return { ok: false, error: "That fixture does not exist." };
    if (!this.state.fixtures[index].calibration) return { ok: true };
    this.state.fixtures = this.state.fixtures.map((fixture, itemIndex) => {
      if (itemIndex !== index) return fixture;
      const cleared = { ...fixture };
      delete cleared.calibration;
      return cleared;
    });
    this.commit();
    return { ok: true };
  }

  /** Leaves calibration mode. The saved room areas stay. */
  private stopCalibration(now: number): DmxActionResult {
    if (!this.calibration) return { ok: true };
    this.calibration = null;
    this.render(now, true);
    this.emitStatus(now, true);
    return { ok: true };
  }

  private saveProfile(body: Record<string, unknown>): DmxActionResult {
    const input = body.profile;
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return { ok: false, error: "The profile is not valid." };
    }
    const raw = input as Record<string, unknown>;
    const rawId = typeof raw.id === "string" ? raw.id : "";
    const builtIn = BUILTIN_PROFILES.some((profile) => profile.id === rawId);
    if (builtIn) return { ok: false, error: "Built-in profiles cannot be changed. Make a custom profile instead." };
    const existing = this.state.customProfiles.find((profile) => profile.id === rawId);
    if (!existing && this.state.customProfiles.length >= MAX_CUSTOM_PROFILES) {
      return { ok: false, error: `You can have up to ${MAX_CUSTOM_PROFILES} custom profiles.` };
    }
    let id = existing?.id ?? rawId;
    if (id && !existing) {
      if (!/^[A-Za-z0-9_-]{1,48}$/.test(id)) id = dmxId("p");
      while (findProfile(id, this.state.customProfiles) || this.state.customProfiles.some((profile) => profile.id === id)) {
        id = dmxId("p");
      }
    } else if (!id) {
      id = dmxId("p");
      while (this.state.customProfiles.some((profile) => profile.id === id)) id = dmxId("p");
    }
    const checked = sanitizeProfile(raw, existing?.id ?? id);
    if (!checked.ok) return checked;
    const nextProfiles = existing
      ? this.state.customProfiles.map((profile) => (profile.id === existing.id ? checked.profile : profile))
      : [...this.state.customProfiles, checked.profile];
    if (!existing) checked.profile.id = id;

    // A changed channel count can make existing fixtures overlap. Check before saving.
    const all = allProfiles(nextProfiles);
    const conflict = this.checkFixtureSet(this.state.fixtures, all);
    if (!conflict.ok) return conflict;

    this.state.customProfiles = nextProfiles;
    this.commit();
    return { ok: true, profileId: checked.profile.id };
  }

  private removeProfile(body: Record<string, unknown>): DmxActionResult {
    const profileId = typeof body.profileId === "string" ? body.profileId : "";
    if (BUILTIN_PROFILES.some((profile) => profile.id === profileId)) {
      return { ok: false, error: "Built-in profiles cannot be removed." };
    }
    if (!this.state.customProfiles.some((profile) => profile.id === profileId)) {
      return { ok: false, error: "That custom profile does not exist." };
    }
    const used = this.state.fixtures.find((fixture) => fixture.profileId === profileId);
    if (used) return { ok: false, error: `${used.name} uses this profile. Change that fixture first.` };
    this.state.customProfiles = this.state.customProfiles.filter((profile) => profile.id !== profileId);
    this.commit();
    return { ok: true };
  }

  // ----- Palettes ----------------------------------------------------------

  private savePalette(body: Record<string, unknown>): DmxActionResult {
    const input = body.palette;
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return { ok: false, error: "The palette is not valid." };
    }
    const raw = input as Record<string, unknown>;
    const rawId = typeof raw.id === "string" ? raw.id : "";
    const existing = this.state.palettes.find((palette) => palette.id === rawId);
    const checked = sanitizePalette(raw, existing?.id, this.state.palettes.length);
    if (!checked.ok) return checked;
    if (existing) {
      this.state.palettes = this.state.palettes.map((palette) => (palette.id === existing.id ? checked.palette : palette));
    } else {
      let id = rawId;
      if (!id || !/^[A-Za-z0-9_-]{1,48}$/.test(id) || this.state.palettes.some((palette) => palette.id === id)) {
        id = dmxId("pal");
      }
      while (this.state.palettes.some((palette) => palette.id === id)) id = dmxId("pal");
      checked.palette.id = id;
      this.state.palettes.push(checked.palette);
    }
    this.commit();
    return { ok: true, paletteId: checked.palette.id };
  }

  private removePalette(body: Record<string, unknown>): DmxActionResult {
    const paletteId = typeof body.paletteId === "string" ? body.paletteId : "";
    const palette = this.state.palettes.find((item) => item.id === paletteId);
    if (!palette) return { ok: false, error: "That palette does not exist." };
    if (this.state.palettes.length <= 1) return { ok: false, error: "Keep at least one palette." };
    const group = this.state.groups.find((item) => item.paletteId === paletteId);
    if (group) {
      return { ok: false, error: `"${palette.name}" is used by ${group.name}. Pick another palette for that group first.` };
    }
    const scene = this.state.scenes.find((item) => Object.values(item.layers).some((layer) => layer.paletteId === paletteId));
    if (scene) {
      return { ok: false, error: `"${palette.name}" is used by scene "${scene.name}". Capture the scene again first.` };
    }
    this.state.palettes = this.state.palettes.filter((item) => item.id !== paletteId);
    this.commit();
    return { ok: true };
  }

  // ----- Scenes ------------------------------------------------------------

  private captureScene(body: Record<string, unknown>): DmxActionResult {
    if (this.state.scenes.length >= MAX_SCENES) {
      return { ok: false, error: `You can have up to ${MAX_SCENES} scenes.` };
    }
    const layers: Record<string, SceneLayer> = {};
    for (const group of this.state.groups) layers[group.id] = sceneLayerFromGroup(group);
    const id = dmxId("s");
    const name = cleanName(body.name, 28) || `Scene ${this.state.scenes.length + 1}`;
    this.state.scenes.push({ id, name, layers });
    this.commit();
    return { ok: true, sceneId: id };
  }

  private renameScene(body: Record<string, unknown>): DmxActionResult {
    const sceneId = typeof body.sceneId === "string" ? body.sceneId : "";
    const scene = this.state.scenes.find((item) => item.id === sceneId);
    if (!scene) return { ok: false, error: "That scene does not exist." };
    const name = cleanName(body.name, 28);
    if (!name) return { ok: false, error: "Give the scene a name." };
    scene.name = name;
    this.commit();
    return { ok: true };
  }

  private removeScene(body: Record<string, unknown>): DmxActionResult {
    const sceneId = typeof body.sceneId === "string" ? body.sceneId : "";
    if (!this.state.scenes.some((scene) => scene.id === sceneId)) {
      return { ok: false, error: "That scene does not exist." };
    }
    this.state.scenes = this.state.scenes.filter((scene) => scene.id !== sceneId);
    if (this.pending?.sceneId === sceneId) this.pending = null;
    if (this.activeSceneId === sceneId) this.activeSceneId = null;
    this.commit();
    return { ok: true };
  }

  private triggerScene(body: Record<string, unknown>, now: number): DmxActionResult {
    const sceneId = typeof body.sceneId === "string" ? body.sceneId : "";
    const scene = this.state.scenes.find((item) => item.id === sceneId);
    if (!scene) return { ok: false, error: "That scene does not exist." };

    let configChanged = false;
    let quantize = this.state.quantize;
    if ("quantize" in body) {
      const requested = QUANTIZE_MODES.find((item) => item === body.quantize);
      if (!requested) return { ok: false, error: "Choose a valid quantize mode." };
      quantize = requested;
      if (quantize !== this.state.quantize) {
        this.state.quantize = quantize;
        configChanged = true;
      }
    }
    if ("transitionBeats" in body) {
      const beats = Number(body.transitionBeats);
      if (!Number.isFinite(beats) || beats < 0 || beats > 32) {
        return { ok: false, error: "Transition length must be from 0 to 32 beats." };
      }
      const rounded = Math.round(beats * 100) / 100;
      if (rounded !== this.state.transitionBeats) {
        this.state.transitionBeats = rounded;
        configChanged = true;
      }
    }

    const beatPosition = this.clock.position(now);
    if (quantize === "immediate") {
      this.pending = null;
      this.applySceneNow(scene, beatPosition);
      this.activeSceneId = scene.id;
      this.commit();
      this.tick(now);
      return { ok: true, queued: false };
    }

    if (!this.clock.running) {
      // Keep the cue until the clock runs again. The beat target is relative to the paused grid.
      const atBeat = nextQuantizedBeat(beatPosition, quantize, this.state.beatsPerBar) ?? beatPosition;
      this.pending = { sceneId: scene.id, atBeat, quantize };
      if (configChanged) this.commit();
      else this.emitConfig();
      this.tick(now);
      return { ok: true, queued: true };
    }

    const atBeat = nextQuantizedBeat(beatPosition, quantize, this.state.beatsPerBar) ?? beatPosition;
    this.pending = { sceneId: scene.id, atBeat, quantize };
    if (configChanged) this.commit();
    else this.emitConfig();
    this.tick(now);
    return { ok: true, queued: true };
  }

  /** Applies scene layers to the live groups. The caller commits and sets activeSceneId. */
  private applySceneNow(scene: DmxScene, beatPosition: number): void {
    const from = new Uint8Array(this.baseFrame);
    const paletteIds = this.paletteIds();
    for (const group of this.state.groups) {
      const layer = scene.layers[group.id];
      if (!layer) continue;
      group.enabled = layer.enabled;
      if (layer.paletteId === null || paletteIds.has(layer.paletteId)) group.paletteId = layer.paletteId;
      group.color = { ...defaultColor(), ...layer.color };
      group.movement = { ...defaultMovement(), ...layer.movement };
      group.intensity = { ...defaultIntensity(), ...layer.intensity };
      group.modulators = layer.modulators.map((modulator) => ({ ...modulator }));
    }
    const duration = this.state.transitionBeats;
    if (duration > 0 && this.clock.running && !this.overrides.frozen) {
      this.transition = { from, startBeat: beatPosition, durationBeats: duration };
    } else {
      this.transition = null;
    }
  }
}
