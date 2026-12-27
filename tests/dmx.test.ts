import { describe, expect, test } from "bun:test";
import dgram from "node:dgram";
import {
  ArtNetOutput,
  DmxEngine,
  TempoClock,
  applyOverrides,
  buildPreview,
  cycleDurationMs,
  decodeArtNetDmx,
  distributionOffset,
  encodeArtNetDmx,
  evaluateFrame,
  nextQuantizedBeat,
  oscillator,
} from "../src/dmx/engine.ts";
import {
  BUILTIN_PROFILES,
  CHANNEL_ROLES,
  MAX_PROFILE_CHANNELS,
  applyFixturePatch,
  createDefaultDmxState,
  isCalibrationReady,
  mapCalibration,
  normalizeDmxState,
  sanitizeCalibration,
  type DmxGroup,
  type DmxState,
} from "../src/dmx/model.ts";
import {
  FIXTURE_LIBRARY,
  FIXTURE_LIBRARY_FIXTURE_COUNT,
  FIXTURE_LIBRARY_MODE_COUNT,
  findLibraryFixture,
  fixtureLibraryCatalog,
  libraryProfileId,
} from "../src/dmx/fixture-library.ts";

function quietState(): DmxState {
  const state = createDefaultDmxState();
  state.output = { ...state.output, enabled: false };
  return state;
}

function makeEngine(state: DmxState, now: () => number): DmxEngine {
  return new DmxEngine({ state, now, output: new ArtNetOutput(), statusHz: 30 });
}

function singleRgbState(overrides: Partial<DmxGroup> = {}): DmxState {
  const state = quietState();
  state.fixtures = [{ id: "f1", name: "PAR 1", profileId: "rgb-par", address: 1, groupId: "g1" }];
  state.palettes = [
    { id: "pal_white", name: "White", colors: ["#ffffff"] },
    { id: "pal_red", name: "Red", colors: ["#ff0000"] },
    { id: "pal_blue", name: "Blue", colors: ["#0000ff"] },
  ];
  const base = createDefaultDmxState().groups[0];
  const group: DmxGroup = {
    ...base,
    id: "g1",
    name: "Group 1",
    enabled: true,
    paletteId: "pal_white",
    color: { mode: "solid", cycleBeats: 4, phaseSpread: 0 },
    movement: { ...base.movement, mode: "none" },
    intensity: { mode: "steady", cycleBeats: 2, depth: 0, phaseSpread: 0, distribution: "spread", curve: "linear" },
    modulators: [],
    ...overrides,
  };
  state.groups = [group];
  state.scenes = [];
  return state;
}

describe("tempo clock", () => {
  test("keeps the beat position when the tempo changes", () => {
    const clock = new TempoClock(120, 1000);
    expect(clock.position(1500)).toBeCloseTo(1, 6);
    clock.setBpm(60, 1500);
    expect(clock.position(1500)).toBeCloseTo(1, 6);
    expect(clock.position(2000)).toBeCloseTo(1.5, 6);
  });

  test("pauses, resumes, and resyncs", () => {
    const clock = new TempoClock(120, 0);
    expect(clock.position(500)).toBeCloseTo(1, 6);
    clock.setRunning(false, 500);
    expect(clock.position(5000)).toBeCloseTo(1, 6);
    clock.setRunning(true, 5000);
    expect(clock.position(5500)).toBeCloseTo(2, 6);
    clock.resync(5500);
    expect(clock.position(5500)).toBe(0);
    expect(clock.position(5750)).toBeCloseTo(0.5, 6);
  });

  test("calculates cycle duration from BPM and beats", () => {
    expect(cycleDurationMs(148, 1)).toBeCloseTo(405.405, 2);
    expect(cycleDurationMs(148, 0.25)).toBeCloseTo(101.351, 2);
    expect(cycleDurationMs(120, 4)).toBe(2000);
  });

  test("finds quantized boundaries", () => {
    expect(nextQuantizedBeat(0.5, "immediate", 4)).toBeNull();
    expect(nextQuantizedBeat(0.5, "beat", 4)).toBe(1);
    expect(nextQuantizedBeat(1, "beat", 4)).toBe(2);
    expect(nextQuantizedBeat(0.5, "bar", 4)).toBe(4);
    expect(nextQuantizedBeat(4, "bar", 4)).toBe(8);
    expect(nextQuantizedBeat(4.1, "4bars", 4)).toBe(16);
    expect(nextQuantizedBeat(16.1, "8bars", 4)).toBe(32);
    expect(nextQuantizedBeat(32.1, "16bars", 4)).toBe(64);
  });
});

describe("effect distribution", () => {
  test("spreads evenly around a full cycle", () => {
    const offsets = [0, 1, 2, 3].map((index) => distributionOffset(index, 4, "spread", 360));
    expect(offsets).toEqual([0, 0.25, 0.5, 0.75]);
  });

  test("supports mirror, alternate, center-out, outside-in and random", () => {
    [0, 1, 2, 3].map((i) => distributionOffset(i, 4, "mirror", 180)).forEach((value, index) => {
      expect(value).toBeCloseTo(index === 0 || index === 3 ? 0 : 1 / 3, 6);
    });
    expect([0, 1, 2, 3].map((i) => distributionOffset(i, 4, "alternate", 180))).toEqual([0, 0.5, 0, 0.5]);
    const centerOut = [0, 1, 2, 3].map((i) => distributionOffset(i, 4, "centerOut", 180));
    expect(centerOut[0]).toBeCloseTo(0.5, 6);
    expect(centerOut[1]).toBeCloseTo(1 / 6, 6);
    const outsideIn = [0, 1, 2, 3].map((i) => distributionOffset(i, 4, "outsideIn", 180));
    expect(outsideIn[0]).toBe(0);
    expect(outsideIn[1]).toBeCloseTo(1 / 3, 6);
    expect(distributionOffset(1, 4, "random", 360, 42)).toBe(distributionOffset(1, 4, "random", 360, 42));
  });

  test("one fixture has no phase offset", () => {
    for (const distribution of ["spread", "mirror", "alternate", "centerOut", "outsideIn", "random"] as const) {
      expect(distributionOffset(0, 1, distribution, 360)).toBe(0);
    }
  });
});

describe("Art-Net encoding", () => {
  test("builds a valid ArtDmx packet", () => {
    const frame = new Uint8Array(512);
    frame[0] = 255;
    frame[10] = 17;
    frame[511] = 99;
    const packet = encodeArtNetDmx(frame, 3, 7);
    expect(packet.length).toBe(530);
    expect(new TextDecoder().decode(packet.subarray(0, 8))).toBe("Art-Net\0");
    expect(packet[8]).toBe(0x00);
    expect(packet[9]).toBe(0x50);
    expect(packet[10]).toBe(0);
    expect(packet[11]).toBe(14);
    expect(packet[12]).toBe(7);
    expect(packet[13]).toBe(0);
    expect(packet[14]).toBe(3);
    expect(packet[15]).toBe(0);
    expect(packet[16]).toBe(2);
    expect(packet[17]).toBe(0);
    expect(packet[18]).toBe(255);
    expect(packet[28]).toBe(17);
    expect(packet[529]).toBe(99);
  });

  test("sends a DMX frame over UDP", async () => {
    const listener = dgram.createSocket("udp4");
    await new Promise<void>((resolve) => listener.bind(0, "127.0.0.1", resolve));
    const port = listener.address().port;
    const received = new Promise<Buffer>((resolve) => listener.once("message", (message) => resolve(message)));

    const state = createDefaultDmxState();
    state.output = { enabled: true, host: "127.0.0.1", port, fps: 40, universe: 2 };
    state.groups[0].paletteId = "pal_white";
    state.groups[0].color = { mode: "solid", cycleBeats: 4, phaseSpread: 0 };
    state.groups[0].intensity = { mode: "steady", cycleBeats: 2, depth: 0, phaseSpread: 0, distribution: "spread", curve: "linear" };
    const now = 1_000_000;
    const engine = makeEngine(state, () => now);
    engine.tick(now);

    const packet = await received;
    expect(packet.length).toBe(530);
    expect(packet.subarray(0, 8).toString("latin1")).toBe("Art-Net\0");
    expect(packet[9]).toBe(0x50);
    expect(packet[14]).toBe(2);
    expect(packet[18]).toBe(255); // Wash 1, solid palette colour before dimming
    engine.stop();
    listener.close();
  });
});

describe("layering", () => {
  test("chase wave generates a value for each fixture automatically", () => {
    const state = createDefaultDmxState();
    state.fixtures = [0, 1, 2, 3].map((index) => ({
      id: `f${index}`,
      name: `PAR ${index + 1}`,
      profileId: "rgb-par",
      address: 1 + index * 3,
      groupId: "g_wash",
    }));
    state.groups = [
      {
        ...state.groups[0],
        paletteId: "pal_white",
        color: { mode: "solid", cycleBeats: 4, phaseSpread: 0 },
        movement: { ...state.groups[0].movement, mode: "none" },
        intensity: {
          mode: "chase",
          cycleBeats: 4,
          depth: 1,
          phaseSpread: 360,
          distribution: "spread",
          curve: "linear",
        },
        modulators: [],
      },
    ];
    state.palettes = [{ id: "pal_white", name: "White", colors: ["#ffffff"] }];
    const frame = evaluateFrame(state, 0);
    expect([frame[0], frame[3], frame[6], frame[9]]).toEqual([255, 191, 128, 64]);
  });

  test("changing palette does not move a moving head", () => {
    const state = singleRgbState();
    state.fixtures = [{ id: "f1", name: "Spot", profileId: "moving-head-12ch", address: 1, groupId: "g1" }];
    state.groups[0].paletteId = "pal_red";
    state.groups[0].movement = { ...state.groups[0].movement, mode: "circle", cycleBeats: 4, amp: 0.7, phaseSpread: 0 };
    const before = evaluateFrame(state, 0.7);
    state.groups[0].paletteId = "pal_blue";
    const after = evaluateFrame(state, 0.7);
    expect(Array.from(before.subarray(0, 4))).toEqual(Array.from(after.subarray(0, 4)));
    expect(Array.from(before.subarray(5, 8))).not.toEqual(Array.from(after.subarray(5, 8)));
  });

  test("changing movement does not change colour or dimmer", () => {
    const state = singleRgbState();
    state.fixtures = [{ id: "f1", name: "Spot", profileId: "moving-head-12ch", address: 1, groupId: "g1" }];
    state.groups[0].paletteId = "pal_red";
    state.groups[0].movement = { ...state.groups[0].movement, mode: "circle", cycleBeats: 4, amp: 0.7, phaseSpread: 0 };
    const before = evaluateFrame(state, 0.7);
    state.groups[0].movement = { ...state.groups[0].movement, mode: "sweep", cycleBeats: 2 };
    const after = evaluateFrame(state, 0.7);
    expect(Array.from(before.subarray(4, 9))).toEqual(Array.from(after.subarray(4, 9)));
    expect(Array.from(before.subarray(0, 4))).not.toEqual(Array.from(after.subarray(0, 4)));
  });

  test("movement stays inside the dancefloor limits", () => {
    const state = singleRgbState();
    state.fixtures = [{ id: "f1", name: "Spot", profileId: "moving-head-12ch", address: 1, groupId: "g1" }];
    state.groups[0].movement = {
      mode: "circle",
      cycleBeats: 2,
      amp: 1,
      phaseSpread: 0,
      distribution: "spread",
      panMin: 0.25,
      panMax: 0.5,
      tiltMin: 0.4,
      tiltMax: 0.6,
    };
    for (let step = 0; step < 16; step += 1) {
      const frame = evaluateFrame(state, step / 8);
      const pan = ((frame[0] << 8) | frame[1]) / 65535;
      const tilt = ((frame[2] << 8) | frame[3]) / 65535;
      expect(pan).toBeGreaterThanOrEqual(0.25 - 0.001);
      expect(pan).toBeLessThanOrEqual(0.5 + 0.001);
      expect(tilt).toBeGreaterThanOrEqual(0.4 - 0.001);
      expect(tilt).toBeLessThanOrEqual(0.6 + 0.001);
    }
  });

  test("modulators add to a single fixture parameter", () => {
    const state = singleRgbState();
    state.palettes.push({ id: "pal_black", name: "Black", colors: ["#000000"] });
    state.groups[0].paletteId = "pal_black";
    state.groups[0].modulators = [
      {
        id: "m1",
        source: "sine",
        target: "red",
        speedHz: 1,
        depth: 0.5,
        phase: 0,
        spread: 0,
        enabled: true,
      },
    ];
    state.bpm = 60;
    expect(evaluateFrame(state, 0)[0]).toBe(0);
    expect(evaluateFrame(state, 0.25)[0]).toBe(128);
    expect(evaluateFrame(state, 0.5)[0]).toBe(0);
    expect(evaluateFrame(state, 0.75)[0]).toBe(0);
    expect(evaluateFrame(state, 0.25)[1]).toBe(0);
    expect(oscillator("square", 0)).toBe(1);
    expect(oscillator("saw", 0.25)).toBeCloseTo(-0.5, 6);
  });

  test("master intensity scales colour but not pan", () => {
    const state = singleRgbState();
    state.fixtures = [{ id: "f1", name: "Spot", profileId: "moving-head-12ch", address: 1, groupId: "g1" }];
    state.groups[0].movement = { ...state.groups[0].movement, mode: "circle", amp: 0.7, cycleBeats: 4, phaseSpread: 0 };
    const full = evaluateFrame(state, 0.4);
    state.master = 0.5;
    const half = evaluateFrame(state, 0.4);
    expect(Array.from(full.subarray(0, 4))).toEqual(Array.from(half.subarray(0, 4)));
    expect(half[4]).toBe(Math.round(full[4] * 0.5));
    expect(half[5]).toBe(full[5]);
  });
});

describe("engine transport and scenes", () => {
  test("overrides blackout, flash, and freeze", () => {
    let now = 100_000;
    const state = singleRgbState();
    state.output.enabled = false;
    const engine = makeEngine(state, () => now);

    expect(engine.applyAction("setTransport", { master: 0.5 }).ok).toBe(true);
    engine.tick(now);
    expect(engine.status(now).channels[0]).toBe(128);

    expect(engine.applyAction("setTransport", { blackout: true }).ok).toBe(true);
    expect(engine.status(now).channels[0]).toBe(0);
    expect(engine.status(now).channels.slice(0, 3)).toEqual([0, 0, 0]);

    expect(engine.applyAction("setTransport", { blackout: false, flash: true }).ok).toBe(true);
    expect(engine.status(now).channels[0]).toBe(255);
    expect(engine.status(now).channels[2]).toBe(255);
    expect(engine.applyAction("setTransport", { flash: false }).ok).toBe(true);
    expect(engine.status(now).channels[0]).toBe(128);

    const beforeFreeze = engine.status(now).beatPosition;
    expect(engine.applyAction("setTransport", { freeze: true }).ok).toBe(true);
    now += 5000;
    engine.tick(now);
    expect(engine.status(now).beatPosition).toBeCloseTo(beforeFreeze, 6);
    expect(engine.applyAction("setTransport", { freeze: false }).ok).toBe(true);
    expect(engine.status(now).beatPosition).toBeCloseTo(beforeFreeze, 6);
    engine.stop();
  });

  test("queues a scene to the next bar and blends it in beats", () => {
    let now = 1_000_000;
    const state = singleRgbState();
    state.output.enabled = false;
    state.bpm = 120;
    state.beatsPerBar = 4;
    state.quantize = "bar";
    state.transitionBeats = 2;
    const engine = makeEngine(state, () => now);
    expect(engine.applyAction("updateGroup", { groupId: "g1", patch: { enabled: false } }).ok).toBe(true);
    expect(engine.applyAction("captureScene", { name: "Blackout scene" }).ok).toBe(true);
    const sceneId = engine.snapshot().scenes[0].id;
    expect(engine.applyAction("updateGroup", { groupId: "g1", patch: { enabled: true } }).ok).toBe(true);

    now += 250; // beat 0.5
    engine.tick(now);
    expect(engine.status(now).channels[0]).toBe(255);
    expect(engine.applyAction("triggerScene", { sceneId, quantize: "bar", transitionBeats: 2 }).ok).toBe(true);
    expect(engine.status(now).queuedCue?.atBeat).toBe(4);
    expect(engine.status(now).queuedCue?.beatsUntil).toBeCloseTo(3.5, 6);
    expect(engine.snapshot().groups[0].enabled).toBe(true);

    now = 1_000_000 + 3.9 * 500;
    engine.tick(now);
    expect(engine.snapshot().groups[0].enabled).toBe(true);
    expect(engine.status(now).channels[0]).toBe(255);
    expect(engine.status(now).queuedCue).not.toBeNull();

    now = 1_000_000 + 4.1 * 500;
    engine.tick(now);
    expect(engine.snapshot().groups[0].enabled).toBe(false);
    expect(engine.status(now).queuedCue).toBeNull();
    expect(engine.status(now).activeSceneId).toBe(sceneId);
    expect(engine.status(now).channels[0]).toBe(255); // transition starts from the old frame

    now = 1_000_000 + 5.1 * 500; // halfway through a 2-beat transition
    engine.tick(now);
    expect(engine.status(now).channels[0]).toBeGreaterThan(100);
    expect(engine.status(now).channels[0]).toBeLessThan(156);

    now = 1_000_000 + 6.2 * 500;
    engine.tick(now);
    expect(engine.status(now).channels[0]).toBe(0);
    expect(engine.status(now).transition).toBeNull();
    engine.stop();
  });

  test("an immediate scene changes without waiting for the beat grid", () => {
    const now = 2_000_000;
    const state = singleRgbState();
    state.output.enabled = false;
    state.transitionBeats = 0;
    const engine = makeEngine(state, () => now);
    engine.applyAction("updateGroup", { groupId: "g1", patch: { paletteId: "pal_blue" } });
    engine.applyAction("captureScene", { name: "Blue" });
    engine.applyAction("updateGroup", { groupId: "g1", patch: { paletteId: "pal_red" } });
    const sceneId = engine.snapshot().scenes[0].id;
    expect(engine.status(now).channels[2]).toBe(255);
    expect(engine.applyAction("triggerScene", { sceneId, quantize: "immediate", transitionBeats: 0 }).ok).toBe(true);
    expect(engine.status(now).channels[0]).toBe(0);
    expect(engine.status(now).channels[2]).toBe(255);
    engine.stop();
  });

  test("tap tempo sets the BPM and resync restarts the grid", () => {
    let now = 3_000_000;
    const state = singleRgbState();
    state.bpm = 120;
    const engine = makeEngine(state, () => now);
    engine.applyAction("tap", {});
    now += 500;
    engine.applyAction("tap", {});
    expect(engine.snapshot().bpm).toBeCloseTo(120, 3);
    now += 250;
    expect(engine.status(now).beatPosition).toBeCloseTo(1.5, 3);
    engine.applyAction("resync", {});
    expect(engine.status(now).beatPosition).toBeCloseTo(0, 6);
    engine.stop();
  });
});

describe("rig and preset actions", () => {
  test("rejects overlapping fixture addresses", () => {
    const engine = makeEngine(quietState(), () => 0);
    const overlap = engine.applyAction("addFixture", { name: "Bad PAR", profileId: "rgb-par", address: 2, groupId: "g_wash" });
    expect(overlap.ok).toBe(false);
    const ok = engine.applyAction("addFixture", { name: "Extra PAR", profileId: "rgb-par", address: 300, groupId: "g_wash" });
    expect(ok.ok).toBe(true);
    expect(engine.snapshot().fixtures.length).toBe(9);
    const tooFar = engine.applyAction("addFixture", { name: "Past end", profileId: "rgb-par", address: 511, groupId: "g_wash" });
    expect(tooFar.ok).toBe(false);
    const moving = engine.applyAction("addFixture", { name: "Moving", profileId: "moving-head-12ch", address: 500, groupId: "g_spots" });
    expect(moving.ok).toBe(true); // 500..511 fits in the universe
    const clash = engine.applyAction("addFixture", { name: "Clash", profileId: "dimmer-par", address: 511, groupId: "g_spots" });
    expect(clash.ok).toBe(false);
    engine.stop();
  });

  test("creates, uses, and protects custom profiles and palettes", () => {
    const engine = makeEngine(quietState(), () => 0);
    const profile = engine.applyAction("saveProfile", {
      profile: { name: "Single dimmer", channels: ["dimmer"] },
    });
    if (!profile.ok) throw new Error(profile.error);
    const profileId = String(profile.profileId);
    expect(engine.applyAction("addFixture", { name: "Blinder", profileId, address: 300, groupId: "g_wash" }).ok).toBe(true);
    expect(engine.applyAction("removeProfile", { profileId }).ok).toBe(false);
    expect(engine.applyAction("saveProfile", { profile: { id: "rgb-par", name: "Changed", channels: ["red"] } }).ok).toBe(false);

    expect(engine.applyAction("removePalette", { paletteId: "pal_ultraviolet" }).ok).toBe(false);
    const palette = engine.applyAction("savePalette", {
      palette: { name: "Sunset", colors: ["#ff8800", "ff00aa"] },
    });
    if (!palette.ok) throw new Error(palette.error);
    expect(engine.snapshot().palettes.find((item) => item.id === palette.paletteId)?.colors).toEqual(["#ff8800", "#ff00aa"]);
    expect(engine.applyAction("removePalette", { paletteId: palette.paletteId }).ok).toBe(true);
    engine.stop();
  });

  test("loads saved state safely and repairs bad values", () => {
    const loaded = normalizeDmxState({
      bpm: 999,
      master: 2,
      output: { enabled: false, host: "192.168.1.50", port: 6454, fps: 100, universe: 99 },
      groups: [{ id: "g1", name: "One", paletteId: "missing" }],
      fixtures: [{ id: "f1", name: "PAR", profileId: "rgb-par", address: 1, groupId: "g1" }],
      palettes: [{ id: "p1", name: "Red", colors: ["#f00"] }],
    });
    expect(loaded.bpm).toBe(300);
    expect(loaded.master).toBe(1);
    expect(loaded.output.host).toBe("192.168.1.50");
    expect(loaded.output.fps).toBe(60);
    expect(loaded.output.universe).toBe(15);
    expect(loaded.groups[0].paletteId).toBe("p1");
    expect(loaded.palettes[0].colors).toEqual(["#ff0000"]);
    expect(loaded.fixtures[0].id).toBe("f1");

    const broken = normalizeDmxState({ fixtures: "nope", groups: null });
    expect(broken.bpm).toBe(148);
    expect(broken.fixtures.length).toBe(8);
  });

  test("builds a preview with blackout respected", () => {
    const state = createDefaultDmxState();
    const frame = evaluateFrame(state, 0);
    const preview = buildPreview(state, frame);
    expect(preview.length).toBe(8);
    expect(preview[0].level).toBeGreaterThanOrEqual(0);
    state.fixtures = [];
    expect(buildPreview(state, frame)).toEqual([]);
  });
});


function colorFixture(profileId: string, colors: string[], overrides: Partial<DmxGroup> = {}): DmxState {
  const state = singleRgbState(overrides);
  state.fixtures = [{ id: "f1", name: "Fixture", profileId, address: 1, groupId: "g1" }];
  state.palettes = [{ id: "pal_test", name: "Test", colors }];
  state.groups[0].paletteId = "pal_test";
  return state;
}

function channelsOf(state: DmxState, count: number): number[] {
  return Array.from(evaluateFrame(state, 0).subarray(0, count));
}

describe("colour models", () => {
  test("ships a built-in profile for each colour model", () => {
    const expected: Record<string, number> = {
      "rgb-par": 3,
      "rgbw-par": 4,
      "rgba-par": 4,
      "rgbwa-par": 5,
      "rgbwa-uv-par": 6,
      "rgb-uv-par": 4,
      "rgb-cct-par": 5,
      "cmy-3ch": 3,
      "ww-cw-2ch": 2,
    };
    for (const [id, count] of Object.entries(expected)) {
      const profile = BUILTIN_PROFILES.find((item) => item.id === id);
      expect(profile?.channels.length).toBe(count);
    }
    expect(BUILTIN_PROFILES.find((item) => item.id === "rgbwa-uv-par")?.channels).toEqual([
      "red",
      "green",
      "blue",
      "white",
      "amber",
      "uv",
    ]);
  });

  test("mixes RGB with white, amber, and UV emitters", () => {
    expect(channelsOf(colorFixture("rgb-par", ["#ffffff"]), 3)).toEqual([255, 255, 255]);
    expect(channelsOf(colorFixture("rgbw-par", ["#ffffff"]), 4)).toEqual([0, 0, 0, 255]);
    expect(channelsOf(colorFixture("rgba-par", ["#ff8c00"]), 4)).toEqual([0, 0, 0, 255]);
    expect(channelsOf(colorFixture("rgba-par", ["#ff0000"]), 4)).toEqual([255, 0, 0, 0]);
    expect(channelsOf(colorFixture("rgbwa-par", ["#ffffff"]), 5)).toEqual([0, 0, 0, 255, 0]);
    expect(channelsOf(colorFixture("rgbwa-uv-par", ["#7c3cff"]), 6)).toEqual([64, 0, 195, 60, 0, 169]);
    expect(channelsOf(colorFixture("rgb-uv-par", ["#0000ff"]), 4)).toEqual([0, 0, 255, 204]);
    expect(channelsOf(colorFixture("rgb-uv-par", ["#ffffff"]), 4)).toEqual([255, 255, 255, 0]);
  });

  test("splits white between warm and cold emitters for RGB+CCT and WW/CW", () => {
    expect(channelsOf(colorFixture("rgb-cct-par", ["#ffffff"]), 5)).toEqual([0, 0, 0, 128, 128]);
    expect(channelsOf(colorFixture("rgb-cct-par", ["#ff0000"]), 5)).toEqual([255, 0, 0, 0, 0]);
    expect(channelsOf(colorFixture("ww-cw-2ch", ["#ffffff"]), 2)).toEqual([128, 128]);
    expect(channelsOf(colorFixture("ww-cw-2ch", ["#ff0000"]), 2)).toEqual([255, 0]);
    expect(channelsOf(colorFixture("ww-cw-2ch", ["#0000ff"]), 2)).toEqual([0, 255]);
  });

  test("maps CMY as subtractive colour and dims by closing filters", () => {
    expect(channelsOf(colorFixture("cmy-3ch", ["#ff0000"]), 3)).toEqual([0, 255, 255]);
    expect(channelsOf(colorFixture("cmy-3ch", ["#ffffff"]), 3)).toEqual([0, 0, 0]);
    expect(channelsOf(colorFixture("cmy-3ch", ["#000000"]), 3)).toEqual([255, 255, 255]);
    const half = colorFixture("cmy-3ch", ["#ffffff"]);
    half.master = 0.5;
    expect(channelsOf(half, 3)).toEqual([128, 128, 128]);
  });

  test("flash fills additive emitters and opens CMY filters", () => {
    const hex = colorFixture("rgbwa-uv-par", ["#ff0000"]);
    const hexFrame = evaluateFrame(hex, 0);
    applyOverrides(hexFrame, hex, { blackout: false, flash: true });
    expect(Array.from(hexFrame.subarray(0, 6))).toEqual([255, 255, 255, 255, 255, 255]);

    const cmy = colorFixture("cmy-3ch", ["#ff0000"]);
    const cmyFrame = evaluateFrame(cmy, 0);
    expect(Array.from(cmyFrame.subarray(0, 3))).toEqual([0, 255, 255]);
    applyOverrides(cmyFrame, cmy, { blackout: false, flash: true });
    expect(Array.from(cmyFrame.subarray(0, 3))).toEqual([0, 0, 0]);
    applyOverrides(cmyFrame, cmy, { blackout: true, flash: false });
    expect(Array.from(cmyFrame.subarray(0, 3))).toEqual([255, 255, 255]);
    expect(buildPreview(cmy, cmyFrame)[0].level).toBe(0);
  });

  test("modulators can target UV and CMY channels", () => {
    const uv = colorFixture("rgb-uv-par", ["#000000"]);
    uv.bpm = 60;
    uv.groups[0].modulators = [
      { id: "m1", source: "sine", target: "uv", speedHz: 1, depth: 0.5, phase: 0, spread: 0, enabled: true },
    ];
    expect(Array.from(evaluateFrame(uv, 0).subarray(0, 4))).toEqual([0, 0, 0, 0]);
    expect(Array.from(evaluateFrame(uv, 0.25).subarray(0, 4))).toEqual([0, 0, 0, 128]);

    const cmy = colorFixture("cmy-3ch", ["#ffffff"]);
    cmy.bpm = 60;
    cmy.groups[0].modulators = [
      { id: "m2", source: "sine", target: "cyan", speedHz: 1, depth: 0.5, phase: 0, spread: 0, enabled: true },
    ];
    expect(Array.from(evaluateFrame(cmy, 0.25).subarray(0, 3))).toEqual([128, 0, 0]);
  });

  test("previews additive, tunable white, and CMY fixtures", () => {
    const cmyRed = colorFixture("cmy-3ch", ["#ff0000"]);
    let preview = buildPreview(cmyRed, evaluateFrame(cmyRed, 0));
    expect(preview[0].color).toBe("#ff0000");
    expect(preview[0].level).toBe(1);
    expect(preview[0].dimmer).toBe(1);

    const cmyBlack = colorFixture("cmy-3ch", ["#000000"]);
    preview = buildPreview(cmyBlack, evaluateFrame(cmyBlack, 0));
    expect(preview[0].color).toBe("#000000");
    expect(preview[0].level).toBe(0);

    const rgbw = colorFixture("rgbw-par", ["#ffffff"]);
    preview = buildPreview(rgbw, evaluateFrame(rgbw, 0));
    expect(preview[0].color).toBe("#ffffff");
    expect(preview[0].level).toBe(1);

    const tunable = colorFixture("ww-cw-2ch", ["#ffffff"]);
    preview = buildPreview(tunable, evaluateFrame(tunable, 0));
    expect(preview[0].color).toBe("#e6d2b6");
    expect(preview[0].level).toBe(0.902);
  });

  test("accepts the new roles in custom profiles and rejects unknown roles", () => {
    const engine = makeEngine(quietState(), () => 0);
    const good = engine.applyAction("saveProfile", {
      profile: { name: "UV bar", channels: ["dimmer", "uv", "warmWhite"] },
    });
    expect(good.ok).toBe(true);
    const bad = engine.applyAction("saveProfile", {
      profile: { name: "Bad bar", channels: ["dimmer", "lime"] },
    });
    expect(bad.ok).toBe(false);
    engine.stop();
  });
});


describe("Art-Net input and recorded loops", () => {
  function freeUdpPort(): Promise<number> {
    return new Promise((resolve, reject) => {
      const probe = dgram.createSocket("udp4");
      probe.once("error", reject);
      probe.bind(0, "127.0.0.1", () => {
        const port = probe.address().port;
        probe.close(() => resolve(port));
      });
    });
  }

  function emptyRigState(): DmxState {
    const state = singleRgbState();
    state.fixtures = [];
    state.groups = [];
    state.scenes = [];
    return state;
  }

  test("decodes ArtDmx packets and rejects other packets", () => {
    const frame = new Uint8Array(512);
    frame[0] = 12;
    frame[511] = 240;
    const packet = encodeArtNetDmx(frame, 5, 9);
    const decoded = decodeArtNetDmx(packet);
    expect(decoded?.universe).toBe(5);
    expect(decoded?.sequence).toBe(9);
    expect(decoded?.data.length).toBe(512);
    expect(decoded?.data[0]).toBe(12);
    expect(decoded?.data[511]).toBe(240);
    expect(decodeArtNetDmx(new Uint8Array(10))).toBeNull();
    const wrongOpcode = new Uint8Array(packet);
    wrongOpcode[9] = 0x20;
    expect(decodeArtNetDmx(wrongOpcode)).toBeNull();
  });

  test("records Art-Net frames for the set bars and plays them back on beat 1", async () => {
    const state = emptyRigState();
    state.bpm = 120; // 1 beat = 500 ms, 1 bar = 2000 ms
    state.running = true;
    state.input = { enabled: false, port: await freeUdpPort(), universe: 0 };
    let now = 1_000_000;
    const engine = makeEngine(state, () => now);

    const started = engine.applyAction("recordClip", { name: "MadMapper", bars: 1 });
    expect(started.ok).toBe(true);
    expect(state.input.enabled).toBe(true); // recording turns the listener on
    expect(engine.status(now).recorder.recording?.bars).toBe(1);

    // Beat 0: channels 1 and 2 light up.
    const frame = new Uint8Array(512);
    frame[0] = 100;
    frame[1] = 10;
    engine.ingestArtNet(0, frame, now);
    now += 500; // beat 1
    frame[0] = 200;
    engine.ingestArtNet(0, frame, now);
    now += 500; // beat 2
    frame[0] = 0;
    frame[1] = 99;
    engine.ingestArtNet(0, frame, now);
    now += 1000; // beat 4: end of 1 bar
    engine.tick(now);

    expect(state.clips.length).toBe(1);
    const clip = state.clips[0];
    expect(clip.name).toBe("MadMapper");
    expect(clip.bars).toBe(1);
    expect(clip.beatsPerBar).toBe(4);
    expect(clip.tracks.map((track) => track.channel)).toEqual([1, 2]);
    expect(clip.tracks[0].points).toEqual([[0, 100], [1, 200], [2, 0]]);
    expect(clip.tracks[1].points).toEqual([[0, 10], [2, 99]]);
    expect(engine.status(now).recorder.recording).toBeNull();
    expect(engine.status(now).recorder.note?.kind).toBe("ok");

    // The saved loop survives a save and reload of dmx.json.
    const reloaded = normalizeDmxState(JSON.parse(JSON.stringify(state)));
    expect(reloaded.clips).toEqual(state.clips);

    // Beat 4 is a bar boundary, so the loop starts at once.
    const played = engine.applyAction("playClip", { clipId: clip.id });
    expect(played.ok).toBe(true);
    expect(engine.status(now).clip?.playing).toBe(true);
    expect(engine.status(now).channels[0]).toBe(100);
    expect(engine.status(now).channels[1]).toBe(10);

    now += 500; // beat 5, loop offset 1
    engine.tick(now);
    expect(engine.status(now).channels[0]).toBe(200);
    now += 500; // beat 6, loop offset 2
    engine.tick(now);
    expect(engine.status(now).channels[0]).toBe(0);
    expect(engine.status(now).channels[1]).toBe(99);
    now += 1000; // beat 8, the loop wraps to offset 0
    engine.tick(now);
    expect(engine.status(now).clip?.positionBeats).toBe(0);
    expect(engine.status(now).channels[0]).toBe(100);

    // Blackout still reaches a recorded loop.
    engine.applyAction("setTransport", { blackout: true });
    expect(engine.status(now).channels[0]).toBe(0);
    engine.applyAction("setTransport", { blackout: false });

    // Stop gives the frame back to the engine (the empty rig outputs zero).
    engine.applyAction("stopClip", {});
    engine.tick(now);
    expect(engine.status(now).clip).toBeNull();
    expect(engine.status(now).channels[0]).toBe(0);

    engine.stop();
  });

  test("queues a loop to the next bar and refuses to record with the clock paused", async () => {
    const state = emptyRigState();
    state.bpm = 120;
    state.input = { enabled: false, port: await freeUdpPort(), universe: 0 };
    state.clips = [
      {
        id: "c_one",
        name: "One",
        bars: 1,
        beatsPerBar: 4,
        universe: 0,
        tracks: [{ channel: 3, points: [[0, 77], [2, 33]] }],
      },
    ];
    let now = 2_000_000;
    const engine = makeEngine(state, () => now);

    // Start recording in the middle of a bar: the first packet lands at beat 0.
    now += 500; // beat 1
    expect(engine.applyAction("recordClip", { bars: 2 }).ok).toBe(true);
    const frame = new Uint8Array(512);
    frame[4] = 5;
    engine.ingestArtNet(0, frame, now);
    engine.ingestArtNet(1, frame, now); // another universe is ignored
    engine.applyAction("cancelRecord", {});
    expect(state.clips.length).toBe(1);
    expect(engine.status(now).recorder.note?.kind).toBe("info");

    // Play in the middle of a bar: the loop waits for the next bar, beat 4.
    expect(engine.applyAction("playClip", { clipId: "c_one" }).ok).toBe(true);
    let status = engine.status(now);
    expect(status.clip?.waitingForBar).toBe(true);
    expect(status.clip?.beatsUntil).toBeCloseTo(3, 5);
    engine.tick(now);
    expect(engine.status(now).channels[2]).toBe(0); // the engine still owns the frame

    now += 1500; // beat 4
    engine.tick(now);
    status = engine.status(now);
    expect(status.clip?.playing).toBe(true);
    expect(status.clip?.positionBeats).toBe(0);
    expect(status.channels[2]).toBe(77);
    now += 1000; // beat 6, offset 2
    engine.tick(now);
    expect(engine.status(now).channels[2]).toBe(33);

    expect(engine.applyAction("renameClip", { clipId: "c_one", name: "Renamed" }).ok).toBe(true);
    expect(state.clips[0].name).toBe("Renamed");
    expect(engine.applyAction("removeClip", { clipId: "c_one" }).ok).toBe(true);
    expect(state.clips.length).toBe(0);
    expect(engine.status(now).clip).toBeNull();

    engine.applyAction("setRunning", { running: false });
    expect(engine.applyAction("recordClip", { bars: 1 }).ok).toBe(false);
    engine.stop();
  });

  test("reports an error when no Art-Net packets arrive", async () => {
    const state = emptyRigState();
    state.bpm = 120;
    state.input = { enabled: false, port: await freeUdpPort(), universe: 2 };
    let now = 3_000_000;
    const engine = makeEngine(state, () => now);
    expect(engine.applyAction("recordClip", { bars: 1 }).ok).toBe(true);
    now += 2000;
    engine.tick(now);
    expect(state.clips.length).toBe(0);
    const note = engine.status(now).recorder.note;
    expect(note?.kind).toBe("error");
    expect(note?.text).toContain("universe 3");
    engine.stop();
  });

  test("receives ArtDmx over UDP on the configured port and universe", async () => {
    const port = await freeUdpPort();
    const state = emptyRigState();
    state.input = { enabled: true, port, universe: 4 };
    const now = 4_000_000;
    const engine = makeEngine(state, () => now);
    engine.start();
    for (let tries = 0; tries < 100 && !engine.status(now).recorder.listening; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(engine.status(now).recorder.listening).toBe(true);

    const sender = dgram.createSocket("udp4");
    const frame = new Uint8Array(512);
    frame[9] = 42;
    const packet = encodeArtNetDmx(frame, 4, 1);
    await new Promise<void>((resolve) => sender.send(packet, port, "127.0.0.1", () => resolve()));
    for (let tries = 0; tries < 100 && engine.status(now).recorder.packets < 1; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const status = engine.status(now);
    expect(status.recorder.packets).toBeGreaterThanOrEqual(1);
    expect(status.recorder.receiving).toBe(true);
    expect(status.recorder.source).toBe("127.0.0.1");
    sender.close();
    engine.stop();
  });
});

describe("fixture library", () => {
  test("ships more than 700 lamps with valid modes and channel roles", () => {
    expect(FIXTURE_LIBRARY.length).toBeGreaterThan(700);
    expect(FIXTURE_LIBRARY_FIXTURE_COUNT).toBe(FIXTURE_LIBRARY.length);
    const totalModes = FIXTURE_LIBRARY.reduce((sum, fixture) => sum + fixture.modes.length, 0);
    expect(FIXTURE_LIBRARY_MODE_COUNT).toBe(totalModes);
    expect(new Set(FIXTURE_LIBRARY.map((fixture) => fixture.id)).size).toBe(FIXTURE_LIBRARY.length);
    const primary = new Set([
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
    ]);
    const roleSet = new Set<string>(CHANNEL_ROLES);
    for (const fixture of FIXTURE_LIBRARY) {
      expect(fixture.manufacturer.length).toBeGreaterThan(0);
      expect(fixture.model.length).toBeGreaterThan(0);
      expect(fixture.modes.length).toBeGreaterThan(0);
      for (const mode of fixture.modes) {
        expect(mode.channels.length).toBeGreaterThanOrEqual(1);
        expect(mode.channels.length).toBeLessThanOrEqual(MAX_PROFILE_CHANNELS);
        expect(mode.channels.some((role) => primary.has(role))).toBe(true);
        for (const role of mode.channels) expect(roleSet.has(role)).toBe(true);
      }
    }
    const catalog = fixtureLibraryCatalog();
    expect(catalog.fixtures.length).toBe(FIXTURE_LIBRARY.length);
    expect(catalog.manufacturers.length).toBeGreaterThan(50);
  });

  test("keeps the exact channel order of each lamp mode", () => {
    const generic = findLibraryFixture("qlc_generic_generic_generic_rgb");
    expect(generic?.manufacturer).toBe("Generic");
    expect(generic?.model).toBe("Generic RGB");
    const modes = new Map(generic?.modes.map((mode) => [mode.name, mode.channels]));
    expect(modes.get("RGB")).toEqual(["red", "green", "blue"]);
    expect(modes.get("GRB")).toEqual(["green", "red", "blue"]);
    expect(modes.get("BGR")).toEqual(["blue", "green", "red"]);
    expect(modes.get("RGB Dimmer")).toEqual(["red", "green", "blue", "dimmer"]);
    expect(modes.get("Dimmer RGB")).toEqual(["dimmer", "red", "green", "blue"]);
    expect(findLibraryFixture("missing-lamp")).toBeNull();
  });

  test("adds a lamp from the library with its mode order and auto address", () => {
    const state = singleRgbState();
    state.fixtures = [];
    state.groups[0].paletteId = "pal_red";
    const engine = makeEngine(state, () => 0);
    const generic = findLibraryFixture("qlc_generic_generic_generic_rgb");
    if (!generic) throw new Error("Generic RGB missing");
    const modeIndex = generic.modes.findIndex((mode) => mode.name === "Dimmer RGB");
    const first = engine.applyAction("addLibraryFixture", { libraryId: generic.id, modeIndex, groupId: "g1" });
    expect(first.ok).toBe(true);
    expect(state.fixtures.length).toBe(1);
    const fixture = state.fixtures[0];
    expect(fixture.name).toBe("Generic RGB");
    expect(fixture.address).toBe(1);
    expect(fixture.groupId).toBe("g1");
    expect(fixture.profileId).toBe(libraryProfileId(generic.id, modeIndex));
    const imported = state.customProfiles.find((profile) => profile.id === fixture.profileId);
    expect(imported?.channels).toEqual(["dimmer", "red", "green", "blue"]);
    const frame = evaluateFrame(state, 0);
    expect(Array.from(frame.subarray(0, 4))).toEqual([255, 255, 0, 0]);

    const second = engine.applyAction("addLibraryFixture", { libraryId: generic.id, modeIndex, groupId: "g1" });
    expect(second.ok).toBe(true);
    expect(state.fixtures.length).toBe(2);
    expect(state.fixtures[1].address).toBe(5);
    expect(state.fixtures[1].name).toBe("Generic RGB 2");
    expect(state.fixtures[1].profileId).toBe(fixture.profileId);
    expect(state.customProfiles.length).toBe(1);

    const ids = state.fixtures.map((item) => item.id);
    expect(engine.applyAction("removeFixture", { fixtureId: ids[0] }).ok).toBe(true);
    expect(state.customProfiles.length).toBe(1);
    expect(engine.applyAction("removeFixture", { fixtureId: ids[1] }).ok).toBe(true);
    expect(state.customProfiles.length).toBe(0);
    engine.stop();
  });

  test("rejects bad library input and overlapping addresses without side effects", () => {
    const state = singleRgbState();
    state.fixtures = [];
    const engine = makeEngine(state, () => 0);
    const generic = findLibraryFixture("qlc_generic_generic_generic_rgb");
    if (!generic) throw new Error("Generic RGB missing");
    const modeIndex = generic.modes.findIndex((mode) => mode.name === "Dimmer RGB");
    expect(engine.applyAction("addLibraryFixture", { libraryId: "missing", modeIndex: 0, groupId: "g1" }).ok).toBe(false);
    expect(engine.applyAction("addLibraryFixture", { libraryId: generic.id, modeIndex: 99, groupId: "g1" }).ok).toBe(false);
    expect(engine.applyAction("addLibraryFixture", { libraryId: generic.id, modeIndex, groupId: "missing" }).ok).toBe(false);
    expect(engine.applyAction("addLibraryFixture", { libraryId: generic.id, modeIndex, groupId: "g1", address: 512 }).ok).toBe(false);
    expect(state.fixtures.length).toBe(0);
    expect(state.customProfiles.length).toBe(0);

    expect(engine.applyAction("addLibraryFixture", { libraryId: generic.id, modeIndex, groupId: "g1", address: 20 }).ok).toBe(true);
    const clash = engine.applyAction("addLibraryFixture", { libraryId: generic.id, modeIndex, groupId: "g1", address: 22 });
    expect(clash.ok).toBe(false);
    expect(state.fixtures.length).toBe(1);
    expect(state.fixtures[0].address).toBe(20);
    expect(state.customProfiles.length).toBe(1);
    engine.stop();
  });

  test("holds shutter channels open and writes every repeated role", () => {
    const state = singleRgbState();
    state.groups[0].paletteId = "pal_red";
    state.customProfiles = [
      { id: "p_zone", name: "Two zone RGB", channels: ["shutter", "dimmer", "red", "red", "green", "blue"] },
    ];
    state.fixtures = [{ id: "f1", name: "Zone", profileId: "p_zone", address: 1, groupId: "g1" }];
    const frame = evaluateFrame(state, 0);
    expect(Array.from(frame.subarray(0, 6))).toEqual([255, 255, 255, 255, 0, 0]);
  });
});

describe("moving-head calibration", () => {
  test("maps the room corners, edges, and the measured middle to pan and tilt", () => {
    const calibration = {
      tl: { pan: 0.1, tilt: 0.2 },
      tr: { pan: 0.9, tilt: 0.1 },
      br: { pan: 0.8, tilt: 0.9 },
      bl: { pan: 0.2, tilt: 0.8 },
    };
    expect(isCalibrationReady(calibration)).toBe(true);
    expect(isCalibrationReady({ tl: calibration.tl, tr: calibration.tr })).toBe(false);
    expect(isCalibrationReady(null)).toBe(false);

    const tl = mapCalibration(calibration, 0, 0);
    expect(tl.pan).toBeCloseTo(0.1, 6);
    expect(tl.tilt).toBeCloseTo(0.2, 6);
    const tr = mapCalibration(calibration, 1, 0);
    expect(tr.pan).toBeCloseTo(0.9, 6);
    expect(tr.tilt).toBeCloseTo(0.1, 6);
    const br = mapCalibration(calibration, 1, 1);
    expect(br.pan).toBeCloseTo(0.8, 6);
    expect(br.tilt).toBeCloseTo(0.9, 6);
    const bl = mapCalibration(calibration, 0, 1);
    expect(bl.pan).toBeCloseTo(0.2, 6);
    expect(bl.tilt).toBeCloseTo(0.8, 6);

    // Without a middle point, the middle is the average of the four corners.
    const average = mapCalibration(calibration, 0.5, 0.5);
    expect(average.pan).toBeCloseTo((0.1 + 0.9 + 0.8 + 0.2) / 4, 6);
    expect(average.tilt).toBeCloseTo((0.2 + 0.1 + 0.9 + 0.8) / 4, 6);

    // A measured middle wins, and the corners stay exact.
    const withCenter = { ...calibration, center: { pan: 0.42, tilt: 0.55 } };
    expect(mapCalibration(withCenter, 0.5, 0.5).pan).toBeCloseTo(0.42, 6);
    expect(mapCalibration(withCenter, 0.5, 0.5).tilt).toBeCloseTo(0.55, 6);
    expect(mapCalibration(withCenter, 0, 0).pan).toBeCloseTo(0.1, 6);
    expect(mapCalibration(withCenter, 1, 1).tilt).toBeCloseTo(0.9, 6);

    // Both halves of the area meet at the middle line without a jump.
    const left = mapCalibration(withCenter, 0.4999, 0.25);
    const right = mapCalibration(withCenter, 0.5001, 0.25);
    expect(Math.abs(left.pan - right.pan)).toBeLessThan(0.001);
    expect(Math.abs(left.tilt - right.tilt)).toBeLessThan(0.001);

    // Points outside the area are clamped to the area.
    const outside = mapCalibration(withCenter, -1, 2);
    expect(outside.pan).toBeCloseTo(0.2, 6);
    expect(outside.tilt).toBeCloseTo(0.8, 6);
  });

  test("saves, repairs, and clears fixture calibration", () => {
    const fixture = { id: "f1", name: "Head", profileId: "moving-head-12ch", address: 1, groupId: "g1" };
    const profiles = BUILTIN_PROFILES;
    const groups = new Set(["g1"]);
    const saved = applyFixturePatch(
      fixture,
      { calibration: { tl: { pan: 0.1, tilt: 0.2 }, center: { pan: 5, tilt: -2 } } },
      profiles,
      groups,
    );
    expect(saved.ok).toBe(true);
    if (saved.ok) {
      expect(saved.fixture.calibration?.tl?.pan).toBeCloseTo(0.1, 5);
      expect(saved.fixture.calibration?.center?.pan).toBe(1);
      expect(saved.fixture.calibration?.center?.tilt).toBe(0);
    }
    const cleared = applyFixturePatch(saved.ok ? saved.fixture : fixture, { calibration: null }, profiles, groups);
    expect(cleared.ok).toBe(true);
    if (cleared.ok) expect(cleared.fixture.calibration).toBeUndefined();
    const bad = applyFixturePatch(fixture, { calibration: { tl: { pan: "x", tilt: 0.2 } } }, profiles, groups);
    expect(bad.ok).toBe(false);
    expect(sanitizeCalibration("nope").ok).toBe(false);
  });

  test("calibrates one head, saves the area, and returns it to normal movement", () => {
    const state = quietState();
    state.fixtures = [{ id: "f1", name: "Head 1", profileId: "moving-head-12ch", address: 1, groupId: "g1" }];
    const base = createDefaultDmxState().groups[0];
    state.groups = [
      {
        ...base,
        id: "g1",
        name: "Heads",
        enabled: true,
        paletteId: "pal_white",
        color: { mode: "solid", cycleBeats: 4, phaseSpread: 0 },
        movement: { ...base.movement, mode: "none" },
        intensity: { mode: "steady", cycleBeats: 2, depth: 0, phaseSpread: 0, distribution: "spread", curve: "linear" },
        modulators: [],
      },
    ];
    state.scenes = [];
    const now = 5_000_000;
    const engine = makeEngine(state, () => now);

    expect(engine.status(now).calibration).toBeNull();

    // Only a moving head with pan and tilt can be calibrated.
    const rgbEngine = makeEngine(singleRgbState(), () => now);
    expect(rgbEngine.applyAction("startCalibration", { fixtureId: "f1" }).ok).toBe(false);
    rgbEngine.stop();

    // Starting points the head at the group's centre and turns the dimmer on.
    expect(engine.applyAction("startCalibration", { fixtureId: "f1" }).ok).toBe(true);
    let status = engine.status(now);
    expect(status.calibration?.fixtureId).toBe("f1");
    expect(status.calibration?.pan).toBeCloseTo(0.5, 5);
    expect(status.calibration?.tilt).toBeCloseTo(0.5, 5);
    expect(status.channels[4]).toBe(255);
    expect(status.channels[0]).toBe(Math.round(0.5 * 65535) >> 8);

    // Moving by hand writes pan and tilt, including the fine channels.
    expect(engine.applyAction("moveCalibration", { fixtureId: "f1", pan: 0.12345, tilt: 0.6789 }).ok).toBe(true);
    status = engine.status(now);
    expect(status.calibration?.pan).toBeCloseTo(0.12345, 5);
    const pan16 = Math.round(0.12345 * 65535);
    expect(status.channels[0]).toBe(pan16 >> 8);
    expect(status.channels[1]).toBe(pan16 & 0xff);
    const tilt16 = Math.round(0.6789 * 65535);
    expect(status.channels[2]).toBe(tilt16 >> 8);
    expect(status.channels[3]).toBe(tilt16 & 0xff);

    // Save four corners and the middle.
    const points: Array<[string, number, number]> = [
      ["tl", 0.1, 0.2],
      ["tr", 0.9, 0.1],
      ["br", 0.8, 0.9],
      ["bl", 0.2, 0.8],
      ["center", 0.4, 0.55],
    ];
    for (const [point, pan, tilt] of points) {
      expect(engine.applyAction("moveCalibration", { fixtureId: "f1", pan, tilt }).ok).toBe(true);
      expect(engine.applyAction("saveCalibrationPoint", { fixtureId: "f1", point }).ok).toBe(true);
    }
    expect(engine.applyAction("saveCalibrationPoint", { fixtureId: "f1", point: "top" }).ok).toBe(false);
    expect(isCalibrationReady(engine.snapshot().fixtures[0].calibration)).toBe(true);
    expect(engine.snapshot().fixtures[0].calibration?.center?.tilt).toBeCloseTo(0.55, 5);

    // The calibration survives a save and load.
    const restored = normalizeDmxState(JSON.parse(JSON.stringify(engine.snapshot())));
    expect(restored.fixtures[0].calibration?.tl?.pan).toBeCloseTo(0.1, 5);
    expect(restored.fixtures[0].calibration?.center?.tilt).toBeCloseTo(0.55, 5);

    // Leaving calibration mode uses the movement layer again. With no movement, the head sits on the room middle.
    expect(engine.applyAction("stopCalibration", {}).ok).toBe(true);
    status = engine.status(now);
    expect(status.calibration).toBeNull();
    expect(status.channels[0]).toBe(Math.floor(0.4 * 255));
    expect(status.channels[2]).toBe(Math.floor(0.55 * 255));

    // Clearing the calibration returns the head to the group's raw pan/tilt range.
    expect(engine.applyAction("clearCalibration", { fixtureId: "f1" }).ok).toBe(true);
    expect(engine.snapshot().fixtures[0].calibration).toBeUndefined();
    engine.tick(now);
    expect(engine.status(now).channels[0]).toBe(Math.round(0.5 * 65535) >> 8);
    engine.stop();
  });
});

describe("pan and tilt resolution", () => {
  function singleHeadState(channels: string[], movementMode: "none" | "circle" = "none"): DmxState {
    const state = quietState();
    state.customProfiles = [{ id: "p_head", name: "Head", channels: channels as DmxState["customProfiles"][number]["channels"] }];
    state.fixtures = [{ id: "f1", name: "Head 1", profileId: "p_head", address: 1, groupId: "g1" }];
    const base = createDefaultDmxState().groups[0];
    state.groups = [
      {
        ...base,
        id: "g1",
        name: "Heads",
        enabled: true,
        paletteId: "pal_white",
        color: { mode: "solid", cycleBeats: 4, phaseSpread: 0 },
        movement: { ...base.movement, mode: movementMode, amp: 1, phaseSpread: 0 },
        intensity: { mode: "steady", cycleBeats: 2, depth: 0, phaseSpread: 0, distribution: "spread", curve: "linear" },
        modulators: [],
      },
    ];
    state.scenes = [];
    return state;
  }

  test("8-bit needs pan and tilt only; 16-bit adds the fine channels in order", () => {
    const eight = singleHeadState(["pan", "tilt", "dimmer"], "circle");
    const sixteen = singleHeadState(["pan", "panFine", "tilt", "tiltFine", "dimmer"], "circle");

    let sawFine = false;
    let sawMove = false;
    for (const beat of [0.3, 1.3, 2.1, 3.4]) {
      const frame8 = evaluateFrame(eight, beat);
      const frame16 = evaluateFrame(sixteen, beat);
      // The same movement gives the same coarse pan and tilt on both layouts.
      expect(frame8[0]).toBe(frame16[0]);
      expect(frame8[1]).toBe(frame16[2]);
      // The 8-bit profile stops after its three channels; nothing extra is written.
      expect(frame8[3]).toBe(0);
      // The 16-bit position is the coarse byte plus the fine byte.
      expect((frame16[0] << 8) | frame16[1]).toBe(frame16[0] * 256 + frame16[1]);
      if (frame16[0] !== 128 || frame16[2] !== 128) sawMove = true;
      if (frame16[1] > 0 || frame16[3] > 0) sawFine = true;
    }
    expect(sawMove).toBe(true);
    expect(sawFine).toBe(true);
  });

  test("calibration points an 8-bit head and a 16-bit head to the same angle", () => {
    const now = 5_000_000;
    const eight = makeEngine(singleHeadState(["pan", "tilt", "dimmer"]), () => now);
    expect(eight.applyAction("startCalibration", { fixtureId: "f1" }).ok).toBe(true);
    expect(eight.applyAction("moveCalibration", { fixtureId: "f1", pan: 0.5, tilt: 0.25 }).ok).toBe(true);
    const status8 = eight.status(now);
    expect(status8.channels.slice(0, 4)).toEqual([128, 64, 255, 0]);
    eight.stop();

    const sixteen = makeEngine(singleHeadState(["pan", "panFine", "tilt", "tiltFine", "dimmer"]), () => now);
    expect(sixteen.applyAction("startCalibration", { fixtureId: "f1" }).ok).toBe(true);
    expect(sixteen.applyAction("moveCalibration", { fixtureId: "f1", pan: 0.12345, tilt: 0.6789 }).ok).toBe(true);
    const status16 = sixteen.status(now);
    expect(status16.channels.slice(0, 5)).toEqual([31, 154, 173, 204, 255]);
    sixteen.stop();
  });
});
