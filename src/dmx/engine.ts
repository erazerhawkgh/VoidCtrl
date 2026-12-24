// @ts-nocheck
import dgram from "node:dgram";
import { findLibraryFixture, libraryProfileId } from "./fixture-library.ts";
import {
  DMX_CHANNELS,
  MAX_FIXTURES,
  MAX_GROUPS,
  MAX_SCENES,
  MAX_PROFILE_CHANNELS,
  QUANTIZE_MODES,
  BUILTIN_PROFILES,
  CALIBRATION_POINTS,
  dmxId,
  cleanName,
  hexToRgb,
  allProfiles,
  findProfile,
  round,
  defaultMovement,
  defaultIntensity,
  defaultColor,
  defaultGroup,
  createDefaultDmxState,
  sanitizeProfile,
  sanitizePalette,
  applyGroupPatch,
  sceneLayerFromGroup,
  isCalibrationReady,
  mapCalibration,
  applyFixturePatch,
  findAddressConflict,
  validHost,
  validPort,
} from "./model.ts";

class TempoClock {
  bpm;
  anchorBeats = 0;
  anchorMs;
  running;
  constructor(bpm, now = Date.now(), running = true) {
    this.bpm = bpm;
    this.anchorMs = now;
    this.running = running;
  }
  position(now = Date.now()) {
    if (!this.running)
      return this.anchorBeats;
    return this.anchorBeats + (now - this.anchorMs) * this.bpm / 60000;
  }
  setBpm(bpm, now = Date.now()) {
    const position = this.position(now);
    this.anchorBeats = position;
    this.anchorMs = now;
    this.bpm = bpm;
  }
  setRunning(running, now = Date.now()) {
    if (running === this.running)
      return;
    if (running) {
      this.anchorMs = now;
    } else {
      this.anchorBeats = this.position(now);
    }
    this.running = running;
  }
  resync(now = Date.now()) {
    this.anchorBeats = 0;
    this.anchorMs = now;
  }
}
function beatDurationMs(bpm) {
  return 60000 / bpm;
}
function cycleDurationMs(bpm, cycleBeats) {
  return 60000 / bpm * cycleBeats;
}
function nextQuantizedBeat(position, quantize, beatsPerBar) {
  switch (quantize) {
    case "immediate":
      return null;
    case "beat":
      return Math.floor(position + 0.000000001) + 1;
    case "bar":
      return (Math.floor(position / beatsPerBar + 0.000000001) + 1) * beatsPerBar;
    case "4bars":
      return (Math.floor(position / (beatsPerBar * 4) + 0.000000001) + 1) * beatsPerBar * 4;
    case "8bars":
      return (Math.floor(position / (beatsPerBar * 8) + 0.000000001) + 1) * beatsPerBar * 8;
    case "16bars":
      return (Math.floor(position / (beatsPerBar * 16) + 0.000000001) + 1) * beatsPerBar * 16;
    default:
      return null;
  }
}
function encodeArtNetDmx(frame, universe = 0, sequence = 1) {
  const packet = new Uint8Array(18 + DMX_CHANNELS);
  const header = "Art-Net\x00";
  for (let index = 0;index < header.length; index += 1)
    packet[index] = header.charCodeAt(index);
  packet[8] = 0;
  packet[9] = 80;
  packet[10] = 0;
  packet[11] = 14;
  packet[12] = sequence & 255;
  packet[13] = 0;
  packet[14] = universe & 255;
  packet[15] = universe >> 8 & 127;
  packet[16] = 2;
  packet[17] = 0;
  packet.set(frame.subarray(0, DMX_CHANNELS), 18);
  return packet;
}

class ArtNetOutput {
  socket = null;
  lastError = null;
  packetsSent = 0;
  lastSentAt = 0;
  openSocket() {
    if (this.socket)
      return true;
    try {
      this.socket = dgram.createSocket("udp4");
      this.socket.on("error", (error) => {
        this.lastError = `Art-Net error: ${error.message}`;
      });
      return true;
    } catch (error) {
      this.lastError = `Could not start Art-Net output: ${error instanceof Error ? error.message : String(error)}`;
      return false;
    }
  }
  send(frame, host, port, universe, sequence) {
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
  close() {
    const socket = this.socket;
    this.socket = null;
    if (!socket)
      return;
    try {
      socket.close();
    } catch {}
  }
}
function fract(value) {
  return value - Math.floor(value);
}
function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}
function hashString(text) {
  let hash = 2166136261;
  for (let index = 0;index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
function hash01(value) {
  let x = (value | 0) + 2654435769;
  x = Math.imul(x ^ x >>> 16, 569420461);
  x = Math.imul(x ^ x >>> 15, 1935289751);
  x ^= x >>> 15;
  return (x >>> 0) / 4294967296;
}
function smoothNoise(value) {
  const base = Math.floor(value);
  const t = value - base;
  const s = t * t * (3 - 2 * t);
  const a = hash01(base) * 2 - 1;
  const b = hash01(base + 1) * 2 - 1;
  return a + (b - a) * s;
}
function distributionOffset(index, count, distribution, spread, seed = 0) {
  const frac = Math.min(1, Math.max(0, spread / 360));
  if (count <= 1 || frac === 0)
    return 0;
  const p = index / (count - 1);
  switch (distribution) {
    case "spread":
      return index / count * frac;
    case "mirror":
      return (1 - Math.abs(2 * p - 1)) * frac;
    case "alternate":
      return index % 2 * frac;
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
function shapeCurve(raw, curve) {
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
function oscillator(source, cycles, seed = 0) {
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
function intensityAt(layer, effectPhase, seed = 0) {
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
function movementPhase(layer, beatPosition, offset, seed) {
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
var AMBER_GREEN = 0.55;
var ADDITIVE_COLOR_ROLES = ["red", "green", "blue", "white", "amber", "uv", "warmWhite", "coldWhite"];
var CMY_COLOR_ROLES = ["cyan", "magenta", "yellow"];
var COLOR_ROLES = [...ADDITIVE_COLOR_ROLES, ...CMY_COLOR_ROLES];
function uvFromRgb(rgb) {
  return clamp01(0.8 * Math.max(0, rgb[2] - rgb[1]) + 0.2 * Math.max(0, rgb[0] - rgb[1]));
}
function evaluateFrame(state, beatPosition) {
  const frame = new Uint8Array(DMX_CHANNELS);
  const profiles = allProfiles(state.customProfiles);
  const profileMap = new Map(profiles.map((profile) => [profile.id, profile]));
  const modulationSeconds = beatPosition * 60 / state.bpm;
  for (const group of state.groups) {
    if (!group.enabled)
      continue;
    const fixtures = state.fixtures.filter((fixture) => fixture.groupId === group.id);
    if (fixtures.length === 0)
      continue;
    const palette = state.palettes.find((item) => item.id === group.paletteId) ?? state.palettes[0];
    const paletteColors = palette?.colors.length ? palette.colors : ["#ffffff"];
    const seed = hashString(group.id);
    const count = fixtures.length;
    fixtures.forEach((fixture, index) => {
      const profile = profileMap.get(fixture.profileId);
      if (!profile)
        return;
      const roles = profile.channels;
      const has = (role) => roles.includes(role);
      let color = paletteColors[0];
      if (group.color.mode === "spread") {
        color = paletteColors[Math.min(paletteColors.length - 1, Math.floor(index * paletteColors.length / count))];
      } else if (group.color.mode === "cycle") {
        const offset = distributionOffset(index, count, "spread", group.color.phaseSpread, seed + 101);
        const phase = fract(beatPosition / group.color.cycleBeats + offset);
        color = paletteColors[Math.floor(phase * paletteColors.length) % paletteColors.length];
      }
      const [r8, g8, b8] = hexToRgb(color);
      const targetRgb = [r8 / 255, g8 / 255, b8 / 255];
      const intensityOffset = distributionOffset(index, count, group.intensity.distribution, group.intensity.phaseSpread, seed + 211);
      let dim = intensityAt(group.intensity, beatPosition / group.intensity.cycleBeats + intensityOffset, seed + index);
      const movement = group.movement;
      const moveOffset = distributionOffset(index, count, movement.distribution, movement.phaseSpread, seed + 307);
      const wave = movementPhase(movement, beatPosition, moveOffset, seed + index);
      const calibration = fixture.calibration && isCalibrationReady(fixture.calibration) ? fixture.calibration : null;
      let pan;
      let tilt;
      if (calibration) {
        pan = 0.5 + 0.5 * movement.amp * wave.x;
        tilt = 0.5 + 0.5 * movement.amp * wave.y;
      } else {
        const centerPan = (movement.panMin + movement.panMax) / 2;
        const centerTilt = (movement.tiltMin + movement.tiltMax) / 2;
        const halfPan = (movement.panMax - movement.panMin) / 2 * movement.amp;
        const halfTilt = (movement.tiltMax - movement.tiltMin) / 2 * movement.amp;
        pan = centerPan + halfPan * wave.x;
        tilt = centerTilt + halfTilt * wave.y;
      }
      let zoom = 0.5;
      const hasRgb = has("red") || has("green") || has("blue");
      const hasCmy = has("cyan") || has("magenta") || has("yellow");
      const hasTunable = has("warmWhite") || has("coldWhite");
      const values = {};
      if (hasRgb) {
        let r = targetRgb[0];
        let g = targetRgb[1];
        let b = targetRgb[2];
        let white = 0;
        let amber = 0;
        let warm = 0;
        let cold = 0;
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
        values.cyan = 1 - targetRgb[0];
        values.magenta = 1 - targetRgb[1];
        values.yellow = 1 - targetRgb[2];
      } else if (hasTunable) {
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
      if (has("uv") && values.uv === undefined)
        values.uv = uvFromRgb(targetRgb);
      for (const modulator of group.modulators) {
        if (!modulator.enabled)
          continue;
        const offset = count > 0 ? index / count * (modulator.spread / 360) : 0;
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
      for (const role of COLOR_ROLES)
        values[role] = clamp01(values[role] ?? 0);
      const hasDimmer = has("dimmer");
      const level = dim * state.master;
      const base = fixture.address - 1;
      const put = (role, value) => {
        for (let offset = 0;offset < roles.length; offset += 1) {
          if (roles[offset] !== role)
            continue;
          const channel = base + offset;
          if (channel >= 0 && channel < DMX_CHANNELS)
            frame[channel] = Math.round(clamp01(value) * 255);
        }
      };
      if (hasDimmer)
        put("dimmer", level);
      const colorScale = hasDimmer ? 1 : level;
      for (const role of ADDITIVE_COLOR_ROLES)
        put(role, (values[role] ?? 0) * colorScale);
      for (const role of CMY_COLOR_ROLES) {
        const filter = values[role] ?? 0;
        put(role, hasDimmer ? filter : clamp01(filter + (1 - level)));
      }
      const pan16 = Math.round(pan * 65535);
      const tilt16 = Math.round(tilt * 65535);
      put("pan", (pan16 >> 8) / 255);
      put("panFine", (pan16 & 255) / 255);
      put("tilt", (tilt16 >> 8) / 255);
      put("tiltFine", (tilt16 & 255) / 255);
      put("zoom", zoom);
      put("strobe", 0);
      put("shutter", 1);
      put("colorWheel", 0);
    });
  }
  return frame;
}
function applyOverrides(frame, state, overrides) {
  if (overrides.flash) {
    const profiles = allProfiles(state.customProfiles);
    const profileMap = new Map(profiles.map((profile) => [profile.id, profile]));
    for (const fixture of state.fixtures) {
      const profile = profileMap.get(fixture.profileId);
      if (!profile)
        continue;
      for (let offset = 0;offset < profile.channels.length; offset += 1) {
        const role = profile.channels[offset];
        const channel = fixture.address - 1 + offset;
        if (channel < 0 || channel >= DMX_CHANNELS)
          continue;
        if (role === "dimmer" || ADDITIVE_COLOR_ROLES.includes(role))
          frame[channel] = 255;
        else if (CMY_COLOR_ROLES.includes(role))
          frame[channel] = 0;
      }
    }
  }
  if (overrides.blackout) {
    frame.fill(0);
    const profiles = allProfiles(state.customProfiles);
    const profileMap = new Map(profiles.map((profile) => [profile.id, profile]));
    for (const fixture of state.fixtures) {
      const profile = profileMap.get(fixture.profileId);
      if (!profile)
        continue;
      for (let offset = 0;offset < profile.channels.length; offset += 1) {
        if (!CMY_COLOR_ROLES.includes(profile.channels[offset]))
          continue;
        const channel = fixture.address - 1 + offset;
        if (channel >= 0 && channel < DMX_CHANNELS)
          frame[channel] = 255;
      }
    }
  }
}
function applyCalibrationOverride(frame, state, session) {
  if (!session)
    return;
  const fixture = state.fixtures.find((item) => item.id === session.fixtureId);
  if (!fixture)
    return;
  const profile = allProfiles(state.customProfiles).find((item) => item.id === fixture.profileId);
  if (!profile)
    return;
  const put = (role, value) => {
    for (let offset = 0;offset < profile.channels.length; offset += 1) {
      if (profile.channels[offset] !== role)
        continue;
      const channel = fixture.address - 1 + offset;
      if (channel >= 0 && channel < DMX_CHANNELS)
        frame[channel] = Math.round(clamp01(value) * 255);
    }
  };
  const pan16 = Math.round(clamp01(session.pan) * 65535);
  const tilt16 = Math.round(clamp01(session.tilt) * 65535);
  put("pan", (pan16 >> 8) / 255);
  put("panFine", (pan16 & 255) / 255);
  put("tilt", (tilt16 >> 8) / 255);
  put("tiltFine", (tilt16 & 255) / 255);
  put("strobe", 0);
  put("shutter", 1);
  if (profile.channels.includes("dimmer")) {
    put("dimmer", state.master);
  } else {
    for (const role of ADDITIVE_COLOR_ROLES)
      put(role, state.master);
    for (const role of CMY_COLOR_ROLES)
      put(role, 1 - state.master);
  }
}
function buildPreview(state, frame) {
  const profiles = allProfiles(state.customProfiles);
  const profileMap = new Map(profiles.map((profile) => [profile.id, profile]));
  return state.fixtures.map((fixture) => {
    const profile = profileMap.get(fixture.profileId);
    const read = (role) => {
      if (!profile)
        return 0;
      const offset = profile.channels.indexOf(role);
      if (offset < 0)
        return 0;
      return frame[fixture.address - 1 + offset] ?? 0;
    };
    const has = (role) => Boolean(profile?.channels.includes(role));
    const hasDimmer = has("dimmer");
    const dimmer = hasDimmer ? read("dimmer") : 255;
    const hasRgb = has("red") || has("green") || has("blue");
    const hasCmy = has("cyan") || has("magenta") || has("yellow");
    const hasTunable = has("warmWhite") || has("coldWhite");
    const hasExtra = has("white") || has("amber") || has("uv");
    const hasColor = hasRgb || hasCmy || hasTunable || hasExtra;
    let red;
    let green;
    let blue;
    if (hasRgb) {
      red = read("red") + read("white") + read("amber") + read("warmWhite") + read("coldWhite") * 0.8 + read("uv") * 0.35;
      green = read("green") + read("white") + read("amber") * 0.55 + read("warmWhite") * 0.72 + read("coldWhite") * 0.92 + read("uv") * 0.05;
      blue = read("blue") + read("white") + read("warmWhite") * 0.42 + read("coldWhite") + read("uv") * 0.9;
    } else if (hasCmy) {
      red = 255 - read("cyan");
      green = 255 - read("magenta");
      blue = 255 - read("yellow");
    } else {
      red = read("white") + read("amber") + read("warmWhite") + read("coldWhite") * 0.8 + read("uv") * 0.35;
      green = read("white") + read("amber") * 0.55 + read("warmWhite") * 0.72 + read("coldWhite") * 0.92 + read("uv") * 0.05;
      blue = read("white") + read("warmWhite") * 0.42 + read("coldWhite") + read("uv") * 0.9;
    }
    const byte = (value) => Math.max(0, Math.min(255, Math.round(value)));
    red = byte(red);
    green = byte(green);
    blue = byte(blue);
    const colorMax = Math.max(red, green, blue);
    const level = hasColor ? colorMax / 255 * (dimmer / 255) : dimmer / 255;
    const color = hasColor ? `#${[red, green, blue].map((part) => part.toString(16).padStart(2, "0")).join("")}` : "#ffffff";
    const pan16 = read("pan") << 8 | read("panFine");
    const tilt16 = read("tilt") << 8 | read("tiltFine");
    return {
      id: fixture.id,
      name: fixture.name,
      groupId: fixture.groupId,
      address: fixture.address,
      color,
      level: Math.round(level * 1000) / 1000,
      dimmer: Math.round(dimmer / 255 * 1000) / 1000,
      pan: has("pan") ? Math.round(pan16 / 65535 * 1000) / 1000 : 0.5,
      tilt: has("tilt") ? Math.round(tilt16 / 65535 * 1000) / 1000 : 0.5,
      zoom: Math.round(read("zoom") / 255 * 1000) / 1000
    };
  });
}
var MAX_CUSTOM_PROFILES = 64;

export class DmxEngine {
  state;
  clock;
  output;
  save;
  onConfig;
  onStatus;
  now;
  statusIntervalMs;
  timer = null;
  baseFrame = new Uint8Array(DMX_CHANNELS);
  frame = new Uint8Array(DMX_CHANNELS);
  preview = [];
  lastSentAt = 0;
  lastStatusAt = 0;
  sequence = 0;
  reportedOutputError = null;
  overrides = { blackout: false, flash: false, frozen: false };
  calibration = null;
  wasRunningBeforeFreeze = true;
  pending = null;
  transition = null;
  activeSceneId = null;
  tapTimes = [];
  constructor(options = {}) {
    this.state = options.state ?? createDefaultDmxState();
    this.output = options.output ?? new ArtNetOutput;
    this.save = options.save;
    this.onConfig = options.onConfig;
    this.onStatus = options.onStatus;
    this.now = options.now ?? (() => Date.now());
    this.statusIntervalMs = 1000 / Math.min(30, Math.max(1, options.statusHz ?? 12));
    this.clock = new TempoClock(this.state.bpm, this.now(), this.state.running);
    this.render(this.now(), false);
  }
  start() {
    if (this.timer)
      return;
    const now = this.now();
    this.lastSentAt = 0;
    this.lastStatusAt = 0;
    this.timer = setInterval(() => this.tick(), 1000 / 60);
    this.tick(now);
  }
  stop() {
    if (this.timer)
      clearInterval(this.timer);
    this.timer = null;
    this.output.close();
  }
  tick(now = this.now()) {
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
        this.emitConfig();
      }
    }
    this.render(now, true);
  }
  render(now, send) {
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
          for (let index = 0;index < DMX_CHANNELS; index += 1) {
            target[index] = Math.round(from[index] + (target[index] - from[index]) * t);
          }
        }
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
  sendFrame(now) {
    const output = this.state.output;
    const interval = 1000 / output.fps;
    if (!output.enabled)
      return;
    if (this.lastSentAt && now - this.lastSentAt < interval - 1)
      return;
    this.lastSentAt = now;
    this.sequence = this.sequence % 255 + 1;
    const result = this.output.send(this.frame, output.host, output.port, output.universe, this.sequence);
    if (!result.ok)
      this.output.lastError = result.error;
    const error = this.output.lastError;
    if (error !== this.reportedOutputError) {
      this.reportedOutputError = error;
      this.emitConfig();
    }
  }
  emitStatus(now, force) {
    if (!this.onStatus)
      return;
    if (!force && this.lastStatusAt && now - this.lastStatusAt < this.statusIntervalMs)
      return;
    this.lastStatusAt = now;
    this.onStatus(this.status(now));
  }
  emitConfig() {
    this.onConfig?.(this.state);
  }
  commit() {
    this.state.rev += 1;
    this.save?.(this.state);
    this.onConfig?.(this.state);
  }
  status(now = this.now()) {
    const beatPosition = this.clock.position(now);
    const bar = Math.floor(beatPosition / this.state.beatsPerBar) + 1;
    const beatInBar = Math.floor(beatPosition % this.state.beatsPerBar) + 1;
    let queuedCue = null;
    if (this.pending) {
      const scene = this.state.scenes.find((item) => item.id === this.pending?.sceneId);
      queuedCue = {
        sceneId: this.pending.sceneId,
        sceneName: scene?.name ?? "Removed scene",
        quantize: this.pending.quantize,
        atBeat: this.pending.atBeat,
        beatsUntil: Math.max(0, this.pending.atBeat - beatPosition)
      };
    }
    let transition = null;
    if (this.transition) {
      const elapsed = beatPosition - this.transition.startBeat;
      const progress = clamp01(elapsed / this.transition.durationBeats);
      transition = {
        progress: Math.round(progress * 1000) / 1000,
        remainingBeats: Math.max(0, Math.round((this.transition.durationBeats - elapsed) * 1000) / 1000)
      };
    }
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
      artnet: {
        enabled: this.state.output.enabled,
        host: this.state.output.host,
        port: this.state.output.port,
        fps: this.state.output.fps,
        universe: this.state.output.universe,
        packetsSent: this.output.packetsSent,
        lastSentAt: this.output.lastSentAt,
        error: this.output.lastError
      },
      preview: this.preview,
      channels: Array.from(this.frame)
    };
  }
  snapshot() {
    return this.state;
  }
  groupFixtures(groupId) {
    return this.state.fixtures.filter((fixture) => fixture.groupId === groupId);
  }
  applyAction(action, body = {}) {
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
  setBpm(raw) {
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
  tap(now) {
    const last = this.tapTimes[this.tapTimes.length - 1];
    if (last !== undefined && now - last > 2500)
      this.tapTimes = [];
    this.tapTimes.push(now);
    if (this.tapTimes.length > 6)
      this.tapTimes.shift();
    if (this.tapTimes.length < 2) {
      this.emitConfig();
      return { ok: true, taps: 1 };
    }
    let total = 0;
    for (let index = 1;index < this.tapTimes.length; index += 1)
      total += this.tapTimes[index] - this.tapTimes[index - 1];
    const average = total / (this.tapTimes.length - 1);
    const bpm = Math.min(300, Math.max(30, 60000 / average));
    this.clock.setBpm(bpm, now);
    this.state.bpm = Math.round(bpm * 100) / 100;
    this.commit();
    return { ok: true, taps: this.tapTimes.length };
  }
  resync(now) {
    this.clock.resync(now);
    this.pending = null;
    this.transition = null;
    this.tapTimes = [];
    this.emitConfig();
    return { ok: true };
  }
  setRunning(running, now) {
    this.state.running = running;
    if (!this.overrides.frozen)
      this.clock.setRunning(running, now);
    this.wasRunningBeforeFreeze = running;
    this.commit();
    return { ok: true };
  }
  setTransport(body, now) {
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
      if (!quantize)
        return { ok: false, error: "Choose a valid quantize mode." };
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
    if ("blackout" in body)
      this.overrides.blackout = body.blackout === true;
    if ("flash" in body)
      this.overrides.flash = body.flash === true;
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
    if (stateChanged)
      this.commit();
    else
      this.emitConfig();
    this.tick(now);
    return { ok: true };
  }
  setOutput(body) {
    const next = { ...this.state.output };
    if ("enabled" in body)
      next.enabled = body.enabled === true;
    if ("host" in body) {
      const host = validHost(body.host);
      if (!host)
        return { ok: false, error: "Enter an Art-Net host such as 127.0.0.1 or 192.168.1.50." };
      next.host = host;
    }
    if ("port" in body) {
      const port = validPort(body.port);
      if (port === null)
        return { ok: false, error: "Choose an Art-Net port from 1 to 65535." };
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
  paletteIds() {
    return new Set(this.state.palettes.map((palette) => palette.id));
  }
  addGroup(body) {
    if (this.state.groups.length >= MAX_GROUPS) {
      return { ok: false, error: `You can have up to ${MAX_GROUPS} groups.` };
    }
    let id = dmxId("g");
    while (this.state.groups.some((group2) => group2.id === id))
      id = dmxId("g");
    const name = cleanName(body.name, 28) || `Group ${this.state.groups.length + 1}`;
    const group = defaultGroup(id, name);
    group.paletteId = this.state.palettes[0]?.id ?? null;
    this.state.groups.push(group);
    this.commit();
    return { ok: true, groupId: id };
  }
  updateGroup(body) {
    const groupId = typeof body.groupId === "string" ? body.groupId : "";
    const group = this.state.groups.find((item) => item.id === groupId);
    if (!group)
      return { ok: false, error: "That group does not exist." };
    const checked = applyGroupPatch(group, body.patch, { paletteIds: this.paletteIds() });
    if (!checked.ok)
      return checked;
    const index = this.state.groups.findIndex((item) => item.id === groupId);
    this.state.groups[index] = checked.group;
    this.commit();
    return { ok: true };
  }
  removeGroup(body) {
    const groupId = typeof body.groupId === "string" ? body.groupId : "";
    if (!this.state.groups.some((group) => group.id === groupId)) {
      return { ok: false, error: "That group does not exist." };
    }
    this.state.groups = this.state.groups.filter((group) => group.id !== groupId);
    for (const fixture of this.state.fixtures) {
      if (fixture.groupId === groupId)
        fixture.groupId = null;
    }
    for (const scene of this.state.scenes)
      delete scene.layers[groupId];
    this.commit();
    return { ok: true };
  }
  checkFixtureSet(fixtures, profiles) {
    for (let index = 0;index < fixtures.length; index += 1) {
      const fixture = fixtures[index];
      const profile = profiles.find((item) => item.id === fixture.profileId);
      if (!profile)
        return { ok: false, error: `${fixture.name} uses a profile that does not exist.` };
      const conflict = findAddressConflict(fixtures, profiles, fixture.address, profile.channels.length, fixture.id);
      if (conflict) {
        return {
          ok: false,
          error: `${fixture.name} at address ${fixture.address} overlaps ${conflict.name} at address ${conflict.address}.`
        };
      }
    }
    return { ok: true };
  }
  addFixture(body) {
    if (this.state.fixtures.length >= MAX_FIXTURES) {
      return { ok: false, error: `You can have up to ${MAX_FIXTURES} fixtures.` };
    }
    const profiles = allProfiles(this.state.customProfiles);
    const profileId = typeof body.profileId === "string" ? body.profileId : "";
    const profile = profiles.find((item) => item.id === profileId);
    if (!profile)
      return { ok: false, error: "Choose a fixture profile." };
    const raw = {
      name: cleanName(body.name, 40) || `Fixture ${this.state.fixtures.length + 1}`,
      profileId,
      address: body.address,
      groupId: body.groupId ?? null
    };
    const base = { id: dmxId("f"), name: raw.name, profileId, address: 1, groupId: null };
    const checked = applyFixturePatch(base, raw, profiles, new Set(this.state.groups.map((group) => group.id)));
    if (!checked.ok)
      return checked;
    const next = [...this.state.fixtures, checked.fixture];
    const conflict = this.checkFixtureSet(next, profiles);
    if (!conflict.ok)
      return conflict;
    this.state.fixtures = next;
    this.commit();
    return { ok: true, fixtureId: checked.fixture.id };
  }
  findFreeAddress(channelCount) {
    const profiles = allProfiles(this.state.customProfiles);
    const used = new Uint8Array(DMX_CHANNELS + 1);
    for (const fixture of this.state.fixtures) {
      const profile = profiles.find((item) => item.id === fixture.profileId);
      const length = profile?.channels.length ?? 0;
      for (let offset = 0;offset < length; offset += 1) {
        const channel = fixture.address + offset;
        if (channel >= 1 && channel <= DMX_CHANNELS)
          used[channel] = 1;
      }
    }
    for (let start = 1;start + channelCount - 1 <= DMX_CHANNELS; start += 1) {
      let free = true;
      for (let offset = 0;offset < channelCount; offset += 1) {
        if (used[start + offset]) {
          free = false;
          break;
        }
      }
      if (free)
        return start;
    }
    return null;
  }
  addLibraryFixture(body) {
    if (this.state.fixtures.length >= MAX_FIXTURES) {
      return { ok: false, error: `You can have up to ${MAX_FIXTURES} fixtures.` };
    }
    const libraryId = typeof body.libraryId === "string" ? body.libraryId : "";
    const entry = findLibraryFixture(libraryId);
    if (!entry)
      return { ok: false, error: "Pick a lamp from the fixture library." };
    const modeIndex = Number(body.modeIndex);
    const mode = Number.isInteger(modeIndex) ? entry.modes[modeIndex] : undefined;
    if (!mode)
      return { ok: false, error: "Pick a channel mode for this lamp." };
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
      const checked2 = sanitizeProfile({
        name: `${entry.manufacturer} ${entry.model} (${mode.name})`,
        channels: mode.channels
      }, profileId);
      if (!checked2.ok)
        return checked2;
      nextProfiles = [...this.state.customProfiles, checked2.profile];
    }
    const profiles = allProfiles(nextProfiles);
    let name = cleanName(body.name, 40);
    if (!name) {
      const base2 = cleanName(entry.model, 36) || "Library fixture";
      name = base2;
      let copy = 2;
      while (this.state.fixtures.some((fixture) => fixture.name.toLowerCase() === name.toLowerCase())) {
        name = `${base2} ${copy}`;
        copy += 1;
      }
    }
    const autoAddress = body.address === undefined || body.address === null || String(body.address).trim() === "";
    let address = body.address;
    if (autoAddress) {
      const free = this.findFreeAddress(mode.channels.length);
      if (free === null) {
        return { ok: false, error: `No free block of ${mode.channels.length} channels is left in this universe.` };
      }
      address = free;
    }
    const groupId = body.groupId ?? null;
    const base = { id: dmxId("f"), name, profileId, address: 1, groupId: null };
    const checked = applyFixturePatch(base, { name, profileId, address, groupId }, profiles, new Set(this.state.groups.map((group) => group.id)));
    if (!checked.ok)
      return checked;
    const next = [...this.state.fixtures, checked.fixture];
    const conflict = this.checkFixtureSet(next, profiles);
    if (!conflict.ok)
      return conflict;
    this.state.customProfiles = nextProfiles;
    this.state.fixtures = next;
    this.commit();
    return { ok: true, fixtureId: checked.fixture.id, profileId, address: checked.fixture.address, name: checked.fixture.name };
  }
  updateFixture(body) {
    const fixtureId = typeof body.fixtureId === "string" ? body.fixtureId : "";
    const index = this.state.fixtures.findIndex((fixture) => fixture.id === fixtureId);
    if (index < 0)
      return { ok: false, error: "That fixture does not exist." };
    const profiles = allProfiles(this.state.customProfiles);
    const checked = applyFixturePatch(this.state.fixtures[index], body.patch, profiles, new Set(this.state.groups.map((group) => group.id)));
    if (!checked.ok)
      return checked;
    const next = this.state.fixtures.map((fixture, itemIndex) => itemIndex === index ? checked.fixture : fixture);
    const conflict = this.checkFixtureSet(next, profiles);
    if (!conflict.ok)
      return conflict;
    this.state.fixtures = next;
    this.commit();
    return { ok: true };
  }
  removeFixture(body) {
    const fixtureId = typeof body.fixtureId === "string" ? body.fixtureId : "";
    const removed = this.state.fixtures.find((fixture) => fixture.id === fixtureId);
    if (!removed) {
      return { ok: false, error: "That fixture does not exist." };
    }
    this.state.fixtures = this.state.fixtures.filter((fixture) => fixture.id !== fixtureId);
    if (this.calibration?.fixtureId === fixtureId)
      this.calibration = null;
    if (removed.profileId.startsWith("lib_") && !this.state.fixtures.some((fixture) => fixture.profileId === removed.profileId)) {
      this.state.customProfiles = this.state.customProfiles.filter((profile) => profile.id !== removed.profileId);
    }
    this.commit();
    return { ok: true };
  }
  startCalibration(body, now) {
    const fixtureId = typeof body.fixtureId === "string" ? body.fixtureId : "";
    const fixture = this.state.fixtures.find((item) => item.id === fixtureId);
    if (!fixture)
      return { ok: false, error: "That fixture does not exist." };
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
      pan: Math.round(clamp01(pan) * 1e5) / 1e5,
      tilt: Math.round(clamp01(tilt) * 1e5) / 1e5
    };
    this.render(now, true);
    this.emitStatus(now, true);
    return { ok: true };
  }
  moveCalibration(body, now) {
    const fixtureId = typeof body.fixtureId === "string" ? body.fixtureId : "";
    if (!this.calibration || this.calibration.fixtureId !== fixtureId) {
      const started = this.startCalibration({ fixtureId }, now);
      if (!started.ok)
        return started;
    }
    const session = this.calibration;
    const pan = "pan" in body ? Number(body.pan) : session.pan;
    const tilt = "tilt" in body ? Number(body.tilt) : session.tilt;
    if (!Number.isFinite(pan) || !Number.isFinite(tilt)) {
      return { ok: false, error: "Pan and tilt must be numbers from 0 to 1." };
    }
    this.calibration = {
      fixtureId,
      pan: Math.round(clamp01(pan) * 1e5) / 1e5,
      tilt: Math.round(clamp01(tilt) * 1e5) / 1e5
    };
    this.render(now, true);
    this.emitStatus(now, true);
    return { ok: true };
  }
  saveCalibrationPoint(body, now) {
    const fixtureId = typeof body.fixtureId === "string" ? body.fixtureId : "";
    const rawPoint = typeof body.point === "string" ? body.point : "";
    const point = CALIBRATION_POINTS.includes(rawPoint) ? rawPoint : null;
    if (!point)
      return { ok: false, error: "Choose a calibration point." };
    const index = this.state.fixtures.findIndex((fixture) => fixture.id === fixtureId);
    if (index < 0)
      return { ok: false, error: "That fixture does not exist." };
    if (!this.calibration || this.calibration.fixtureId !== fixtureId) {
      const started = this.startCalibration({ fixtureId }, now);
      if (!started.ok)
        return started;
    }
    const session = this.calibration;
    const calibration = { ...this.state.fixtures[index].calibration ?? {} };
    calibration[point] = { pan: session.pan, tilt: session.tilt };
    this.state.fixtures = this.state.fixtures.map((fixture, itemIndex) => itemIndex === index ? { ...fixture, calibration } : fixture);
    this.commit();
    this.emitStatus(now, true);
    return { ok: true, point, calibrationReady: isCalibrationReady(calibration) };
  }
  clearCalibration(body) {
    const fixtureId = typeof body.fixtureId === "string" ? body.fixtureId : "";
    const index = this.state.fixtures.findIndex((fixture) => fixture.id === fixtureId);
    if (index < 0)
      return { ok: false, error: "That fixture does not exist." };
    if (!this.state.fixtures[index].calibration)
      return { ok: true };
    this.state.fixtures = this.state.fixtures.map((fixture, itemIndex) => {
      if (itemIndex !== index)
        return fixture;
      const cleared = { ...fixture };
      delete cleared.calibration;
      return cleared;
    });
    this.commit();
    return { ok: true };
  }
  stopCalibration(now) {
    if (!this.calibration)
      return { ok: true };
    this.calibration = null;
    this.render(now, true);
    this.emitStatus(now, true);
    return { ok: true };
  }
  saveProfile(body) {
    const input = body.profile;
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return { ok: false, error: "The profile is not valid." };
    }
    const raw = input;
    const rawId = typeof raw.id === "string" ? raw.id : "";
    const builtIn = BUILTIN_PROFILES.some((profile) => profile.id === rawId);
    if (builtIn)
      return { ok: false, error: "Built-in profiles cannot be changed. Make a custom profile instead." };
    const existing = this.state.customProfiles.find((profile) => profile.id === rawId);
    if (!existing && this.state.customProfiles.length >= MAX_CUSTOM_PROFILES) {
      return { ok: false, error: `You can have up to ${MAX_CUSTOM_PROFILES} custom profiles.` };
    }
    let id = existing?.id ?? rawId;
    if (id && !existing) {
      if (!/^[A-Za-z0-9_-]{1,48}$/.test(id))
        id = dmxId("p");
      while (findProfile(id, this.state.customProfiles) || this.state.customProfiles.some((profile) => profile.id === id)) {
        id = dmxId("p");
      }
    } else if (!id) {
      id = dmxId("p");
      while (this.state.customProfiles.some((profile) => profile.id === id))
        id = dmxId("p");
    }
    const checked = sanitizeProfile(raw, existing?.id ?? id);
    if (!checked.ok)
      return checked;
    const nextProfiles = existing ? this.state.customProfiles.map((profile) => profile.id === existing.id ? checked.profile : profile) : [...this.state.customProfiles, checked.profile];
    if (!existing)
      checked.profile.id = id;
    const all = allProfiles(nextProfiles);
    const conflict = this.checkFixtureSet(this.state.fixtures, all);
    if (!conflict.ok)
      return conflict;
    this.state.customProfiles = nextProfiles;
    this.commit();
    return { ok: true, profileId: checked.profile.id };
  }
  removeProfile(body) {
    const profileId = typeof body.profileId === "string" ? body.profileId : "";
    if (BUILTIN_PROFILES.some((profile) => profile.id === profileId)) {
      return { ok: false, error: "Built-in profiles cannot be removed." };
    }
    if (!this.state.customProfiles.some((profile) => profile.id === profileId)) {
      return { ok: false, error: "That custom profile does not exist." };
    }
    const used = this.state.fixtures.find((fixture) => fixture.profileId === profileId);
    if (used)
      return { ok: false, error: `${used.name} uses this profile. Change that fixture first.` };
    this.state.customProfiles = this.state.customProfiles.filter((profile) => profile.id !== profileId);
    this.commit();
    return { ok: true };
  }
  savePalette(body) {
    const input = body.palette;
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return { ok: false, error: "The palette is not valid." };
    }
    const raw = input;
    const rawId = typeof raw.id === "string" ? raw.id : "";
    const existing = this.state.palettes.find((palette) => palette.id === rawId);
    const checked = sanitizePalette(raw, existing?.id, this.state.palettes.length);
    if (!checked.ok)
      return checked;
    if (existing) {
      this.state.palettes = this.state.palettes.map((palette) => palette.id === existing.id ? checked.palette : palette);
    } else {
      let id = rawId;
      if (!id || !/^[A-Za-z0-9_-]{1,48}$/.test(id) || this.state.palettes.some((palette) => palette.id === id)) {
        id = dmxId("pal");
      }
      while (this.state.palettes.some((palette) => palette.id === id))
        id = dmxId("pal");
      checked.palette.id = id;
      this.state.palettes.push(checked.palette);
    }
    this.commit();
    return { ok: true, paletteId: checked.palette.id };
  }
  removePalette(body) {
    const paletteId = typeof body.paletteId === "string" ? body.paletteId : "";
    const palette = this.state.palettes.find((item) => item.id === paletteId);
    if (!palette)
      return { ok: false, error: "That palette does not exist." };
    if (this.state.palettes.length <= 1)
      return { ok: false, error: "Keep at least one palette." };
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
  captureScene(body) {
    if (this.state.scenes.length >= MAX_SCENES) {
      return { ok: false, error: `You can have up to ${MAX_SCENES} scenes.` };
    }
    const layers = {};
    for (const group of this.state.groups)
      layers[group.id] = sceneLayerFromGroup(group);
    const id = dmxId("s");
    const name = cleanName(body.name, 28) || `Scene ${this.state.scenes.length + 1}`;
    this.state.scenes.push({ id, name, layers });
    this.commit();
    return { ok: true, sceneId: id };
  }
  renameScene(body) {
    const sceneId = typeof body.sceneId === "string" ? body.sceneId : "";
    const scene = this.state.scenes.find((item) => item.id === sceneId);
    if (!scene)
      return { ok: false, error: "That scene does not exist." };
    const name = cleanName(body.name, 28);
    if (!name)
      return { ok: false, error: "Give the scene a name." };
    scene.name = name;
    this.commit();
    return { ok: true };
  }
  removeScene(body) {
    const sceneId = typeof body.sceneId === "string" ? body.sceneId : "";
    if (!this.state.scenes.some((scene) => scene.id === sceneId)) {
      return { ok: false, error: "That scene does not exist." };
    }
    this.state.scenes = this.state.scenes.filter((scene) => scene.id !== sceneId);
    if (this.pending?.sceneId === sceneId)
      this.pending = null;
    if (this.activeSceneId === sceneId)
      this.activeSceneId = null;
    this.commit();
    return { ok: true };
  }
  triggerScene(body, now) {
    const sceneId = typeof body.sceneId === "string" ? body.sceneId : "";
    const scene = this.state.scenes.find((item) => item.id === sceneId);
    if (!scene)
      return { ok: false, error: "That scene does not exist." };
    let configChanged = false;
    let quantize = this.state.quantize;
    if ("quantize" in body) {
      const requested = QUANTIZE_MODES.find((item) => item === body.quantize);
      if (!requested)
        return { ok: false, error: "Choose a valid quantize mode." };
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
      const atBeat2 = nextQuantizedBeat(beatPosition, quantize, this.state.beatsPerBar) ?? beatPosition;
      this.pending = { sceneId: scene.id, atBeat: atBeat2, quantize };
      if (configChanged)
        this.commit();
      else
        this.emitConfig();
      this.tick(now);
      return { ok: true, queued: true };
    }
    const atBeat = nextQuantizedBeat(beatPosition, quantize, this.state.beatsPerBar) ?? beatPosition;
    this.pending = { sceneId: scene.id, atBeat, quantize };
    if (configChanged)
      this.commit();
    else
      this.emitConfig();
    this.tick(now);
    return { ok: true, queued: true };
  }
  applySceneNow(scene, beatPosition) {
    const from = new Uint8Array(this.baseFrame);
    const paletteIds = this.paletteIds();
    for (const group of this.state.groups) {
      const layer = scene.layers[group.id];
      if (!layer)
        continue;
      group.enabled = layer.enabled;
      if (layer.paletteId === null || paletteIds.has(layer.paletteId))
        group.paletteId = layer.paletteId;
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


