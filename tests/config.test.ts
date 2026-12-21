import { describe, expect, test } from "bun:test";
import {
  createDeckFromTemplate,
  defaultConfig,
  formatCode,
  normalizeCode,
  normalizeStoredConfig,
  oscMessagesFor,
  pickAutoPort,
  validateDecks,
  validateDestinations,
  type Deck,
} from "../src/config.ts";
import { controlChangeMessage, noteOffMessage, noteOnMessage } from "../src/midi.ts";
import { encodeOscMessage } from "../src/osc.ts";

describe("MIDI short messages", () => {
  test("packs note on, note off, and control change for the Windows MIDI API", () => {
    expect(noteOnMessage(36, 127, 1)).toBe(0x007f2490);
    expect(noteOnMessage(60, 127, 10)).toBe(0x007f3c99);
    expect(noteOffMessage(36, 1)).toBe(0x00002480);
    expect(controlChangeMessage(7, 100, 2)).toBe(0x006407b1);
    expect(controlChangeMessage(0, 0, 16)).toBe(0x000000bf);
  });
});

describe("OSC messages", () => {
  test("encodes an address, type tag, and one int or float argument", () => {
    const intMessage = encodeOscMessage("/voidctrl/cue/1", 1, "i");
    expect(new TextDecoder().decode(intMessage.subarray(0, 16))).toBe("/voidctrl/cue/1\u0000");
    expect(intMessage.length % 4).toBe(0);
    expect(intMessage.length).toBe(24);
    expect(new TextDecoder().decode(intMessage.subarray(16, 20))).toBe(",i\u0000\u0000");
    expect(new DataView(intMessage.buffer).getInt32(20, false)).toBe(1);

    const floatMessage = encodeOscMessage("/voidctrl/fader/1", 0.5, "f");
    expect(floatMessage.length % 4).toBe(0);
    expect(new TextDecoder().decode(floatMessage.subarray(20, 24))).toBe(",f\u0000\u0000");
    expect(new DataView(floatMessage.buffer).getFloat32(24, false)).toBe(0.5);
  });
});

describe("pairing codes", () => {
  test("accepts lowercase and hyphenated codes", () => {
    expect(normalizeCode("abcd-efgh")).toBe("ABCDEFGH");
    expect(normalizeCode(" AB CD EF GH ")).toBe("ABCDEFGH");
    expect(formatCode("ABCDEFGH")).toBe("ABCD-EFGH");
  });
});

describe("layout validation", () => {
  test("the default config has one deck with eight pads", () => {
    const config = defaultConfig();
    expect(config.decks).toHaveLength(1);
    expect(config.decks[0].name).toBe("Cues");
    expect(config.decks[0].controls).toHaveLength(8);
    expect(config.decks[0].controls.every((control) => control.type === "pad")).toBe(true);
    expect(config.decks[0].controls.map((control) => control.label)).toEqual([
      "Cue 1",
      "Cue 2",
      "Cue 3",
      "Cue 4",
      "Cue 5",
      "Cue 6",
      "Cue 7",
      "Cue 8",
    ]);
    expect(config.decks[0].controls.map((control) => control.midi)).toEqual([36, 37, 38, 39, 40, 41, 42, 43]);
  });

  test("rejects duplicate notes and duplicate CC numbers with a clear message", () => {
    const duplicatePads = validateDecks([
      {
        id: "d1",
        name: "Pads",
        controls: [
          { id: "c1", type: "pad", label: "Cue A", midi: 36, value: 0 },
          { id: "c2", type: "pad", label: "Cue B", midi: 36, value: 0 },
        ],
      },
    ]);
    expect(duplicatePads.ok).toBe(false);
    if (!duplicatePads.ok) {
      expect(duplicatePads.error).toContain("Note 36");
      expect(duplicatePads.error).toContain("Cue A");
      expect(duplicatePads.error).toContain("Cue B");
    }

    const duplicateFaders = validateDecks([
      {
        id: "d1",
        name: "Faders",
        controls: [
          { id: "c1", type: "fader", label: "Speed", midi: 1, value: 64 },
          { id: "c2", type: "fader", label: "Intensity", midi: 1, value: 64 },
        ],
      },
    ]);
    expect(duplicateFaders.ok).toBe(false);
    if (!duplicateFaders.ok) expect(duplicateFaders.error).toContain("CC 1");
  });

  test("a pad and a fader may use the same number because they send different message types", () => {
    const result = validateDecks([
      {
        name: "Hybrid",
        controls: [
          { type: "pad", label: "Strobe on", midi: 10, value: 0 },
          { type: "fader", label: "Strobe speed", midi: 10, value: 127 },
        ],
      },
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.decks[0].controls[0].midi).toBe(10);
      expect(result.decks[0].controls[1].midi).toBe(10);
      expect(result.decks[0].controls[1].value).toBe(127);
    }
  });

  test("rejects out-of-range numbers, empty layouts, and empty control lists", () => {
    expect(
      validateDecks([{ name: "Bad", controls: [{ type: "pad", label: "Cue", midi: 128, value: 0 }] }]).ok,
    ).toBe(false);
    expect(validateDecks([{ name: "Empty", controls: [] }]).ok).toBe(false);
    expect(validateDecks([]).ok).toBe(false);
  });

  test("fader values are clamped into the MIDI range", () => {
    const result = validateDecks([
      {
        name: "Faders",
        controls: [
          { type: "fader", label: "Low", midi: 1, value: -20 },
          { type: "fader", label: "High", midi: 2, value: 900 },
        ],
      },
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.decks[0].controls[0].value).toBe(0);
      expect(result.decks[0].controls[1].value).toBe(127);
    }
  });
});

describe("target software", () => {
  test("defaults to Other and keeps a valid target", () => {
    expect(defaultConfig().target).toBe("other");
    const loaded = normalizeStoredConfig({ ...defaultConfig(), target: "resolume" });
    expect(loaded.config.target).toBe("resolume");
  });

  test("repairs an unknown target to Other", () => {
    const loaded = normalizeStoredConfig({ ...defaultConfig(), target: "photoshop" });
    expect(loaded.config.target).toBe("other");
  });

  test("uses OSC for MadMapper when no output type is saved, and keeps an explicit choice", () => {
    const raw = { ...defaultConfig(), target: "madmapper" } as Record<string, unknown>;
    delete raw.protocol;
    const madmapper = normalizeStoredConfig(raw);
    expect(madmapper.config.protocol).toBe("osc");
    expect(madmapper.config.oscHost).toBe("127.0.0.1");
    expect(madmapper.config.oscPort).toBe(8010);

    const explicitMidi = normalizeStoredConfig({ ...defaultConfig(), target: "madmapper", protocol: "midi" });
    expect(explicitMidi.config.protocol).toBe("midi");

    const custom = normalizeStoredConfig({
      ...defaultConfig(),
      protocol: "osc",
      oscHost: "192.168.1.20",
      oscPort: 9000,
    });
    expect(custom.config.oscHost).toBe("192.168.1.20");
    expect(custom.config.oscPort).toBe(9000);

    const resolumeRaw = { ...defaultConfig(), target: "resolume", protocol: "osc" } as Record<string, unknown>;
    delete resolumeRaw.oscPort;
    expect(normalizeStoredConfig(resolumeRaw).config.oscPort).toBe(7000);
  });

  test("auto port choice prefers the selected target, then any loopback port", () => {
    const ports = [
      { name: "Microsoft GS Wavetable Synth" },
      { name: "loopMIDI Port" },
      { name: "VoidCTRL" },
      { name: "Resolume Loop" },
      { name: "MadMapper Loop" },
    ];
    expect(pickAutoPort(ports, "resolume")?.name).toBe("Resolume Loop");
    expect(pickAutoPort(ports, "madmapper")?.name).toBe("MadMapper Loop");
    expect(pickAutoPort(ports, "other")?.name).toBe("VoidCTRL");
    expect(pickAutoPort([{ name: "loopMIDI Port" }], "resolume")?.name).toBe("loopMIDI Port");
    expect(pickAutoPort([{ name: "Microsoft GS Wavetable Synth" }], "resolume")).toBeUndefined();
  });
});

describe("layout templates", () => {
  test("templates pick free notes and CC numbers and can live together in one config", () => {
    const base = defaultConfig();
    const faderDeck = createDeckFromTemplate("faders8", "Strobe & FX", base.decks);
    expect(faderDeck.ok).toBe(true);
    if (!faderDeck.ok) return;
    expect(faderDeck.deck.name).toBe("Strobe & FX");
    expect(faderDeck.deck.controls).toHaveLength(8);
    expect(faderDeck.deck.controls.every((control) => control.type === "fader" && control.value === 64)).toBe(true);
    expect(faderDeck.deck.controls.map((control) => control.midi)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);

    const withFaders: Deck[] = [...base.decks, faderDeck.deck];
    const hybrid = createDeckFromTemplate("hybrid", "", withFaders);
    expect(hybrid.ok).toBe(true);
    if (!hybrid.ok) return;
    expect(hybrid.deck.name).toBe("Hybrid");
    expect(hybrid.deck.controls.filter((control) => control.type === "pad").map((control) => control.midi)).toEqual([
      44, 45, 46, 47,
    ]);
    expect(hybrid.deck.controls.filter((control) => control.type === "fader").map((control) => control.midi)).toEqual([
      9, 10, 11, 12, 13, 14,
    ]);

    const combined = validateDecks([...withFaders, hybrid.deck]);
    expect(combined.ok).toBe(true);
    if (combined.ok) {
      expect(combined.decks).toHaveLength(3);
      expect(combined.decks.flatMap((deck) => deck.controls)).toHaveLength(8 + 8 + 10);
    }
  });

  test("creates a 16-pad cue grid and avoids name collisions", () => {
    const base = defaultConfig();
    const first = createDeckFromTemplate("pads16", "Cue grid", base.decks);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const pads = first.deck.controls.filter((control) => control.type === "pad");
    expect(pads).toHaveLength(16);
    expect(pads.map((control) => control.midi)).toEqual(Array.from({ length: 16 }, (_, index) => 44 + index));

    const second = createDeckFromTemplate("pads16", "Cue grid", [...base.decks, first.deck]);
    expect(second.ok).toBe(true);
    if (second.ok) expect(second.deck.name).toBe("Cue grid 2");
  });

  test("creates the MadMapper layout with 16 cue pads and 4 knobs", () => {
    const base = defaultConfig();
    const made = createDeckFromTemplate("madmapper", "MadMapper", base.decks);
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(made.deck.template).toBe("madmapper");
    expect((made.deck as any).gridCols).toBeUndefined();
    const pads = made.deck.controls.filter((control) => control.type === "pad");
    const faders = made.deck.controls.filter((control) => control.type === "fader");
    expect(pads).toHaveLength(16);
    expect(faders).toHaveLength(4);
    expect(made.deck.controls).toHaveLength(20);
    expect(pads.map((control) => control.midi)).toEqual(Array.from({ length: 16 }, (_, index) => 44 + index));
    expect(faders.map((control) => control.midi)).toEqual([1, 2, 3, 4]);
    expect(pads[0].label).toBe("Cue 1");
    expect(pads[15].label).toBe("Cue 16");
    expect(faders.map((control) => control.label)).toEqual(["Knob 1", "Knob 2", "Knob 3", "Knob 4"]);
  });
});

describe("stored config repair", () => {
  test("falls back to the default deck but keeps valid channel, port, and pairing code", () => {
    const repaired = normalizeStoredConfig({
      channel: 99,
      portName: "VoidCTRL",
      remoteCode: "abcd-efgh",
      decks: [{ name: "Broken", controls: [] }],
    });
    expect(repaired.repaired).toBe(true);
    expect(repaired.config.decks).toHaveLength(1);
    expect(repaired.config.decks[0].controls).toHaveLength(8);
    expect(repaired.config.channel).toBe(1);
    expect(repaired.config.portName).toBe("VoidCTRL");
    expect(repaired.config.remoteCode).toBe("ABCDEFGH");
  });

  test("keeps a valid deck list and fader values", () => {
    const source = defaultConfig();
    const raw = JSON.parse(JSON.stringify(source));
    raw.decks[0].controls[0].value = 0;
    raw.decks.push({
      id: "d_faders",
      name: "Faders",
      controls: [
        { id: "f1", type: "fader", label: "Strobe speed", midi: 1, value: 96 },
        { id: "f2", type: "fader", label: "Opacity", midi: 2, value: 64 },
      ],
    });
    const loaded = normalizeStoredConfig(raw);
    expect(loaded.repaired).toBe(false);
    expect(loaded.config.decks).toHaveLength(2);
    expect(loaded.config.decks[1].controls[0].value).toBe(96);
    expect(loaded.config.remoteCode).toBe(source.remoteCode);
  });
});

describe("control sizes", () => {
  test("keeps small and large sizes and drops other values", () => {
    const result = validateDecks([
      {
        id: "d1",
        name: "Sized",
        controls: [
          { id: "c1", type: "pad", label: "Big", midi: 36, value: 0, size: "lg" },
          { id: "c2", type: "pad", label: "Small", midi: 37, value: 0, size: "sm" },
          { id: "c3", type: "fader", label: "Normal", midi: 1, value: 64, size: "huge" },
        ],
      },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.decks[0].controls[0].size).toBe("lg");
    expect(result.decks[0].controls[1].size).toBe("sm");
    expect("size" in result.decks[0].controls[2]).toBe(false);
  });

  test("keeps custom sizes with width and height, and accent colours", () => {
    const result = validateDecks([
      {
        id: "d1",
        name: "Sized",
        controls: [
          { id: "c1", type: "pad", label: "Custom", midi: 36, value: 0, size: "custom", width: 220, height: 160, accent: "#FF00AA" },
          { id: "c2", type: "pad", label: "Plain", midi: 37, value: 0, accent: "red", size: "md" },
          { id: "c3", type: "pad", label: "Default custom", midi: 38, value: 0, size: "custom" },
          { id: "c4", type: "pad", label: "Clamped", midi: 39, value: 0, size: "custom", width: 5, height: 9000 },
        ],
      },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const controls = result.decks[0].controls;
    expect(controls[0]).toMatchObject({ size: "custom", width: 220, height: 160, accent: "#ff00aa" });
    expect("accent" in controls[1]).toBe(false);
    expect("size" in controls[1]).toBe(false);
    expect(controls[2]).toMatchObject({ size: "custom", width: 160, height: 120 });
    expect(controls[3]).toMatchObject({ size: "custom", width: 40, height: 600 });
  });
});

describe("control types and OSC messages", () => {
  test("keeps knobs, toggles, XY pads, and colour pickers with their values", () => {
    const clash = validateDecks([
      {
        id: "d1",
        name: "All controls",
        controls: [
          { id: "c1", type: "knob", label: "Speed", midi: 1, value: 64 },
          { id: "c2", type: "toggle", label: "Blackout", midi: 36, value: 0 },
          { id: "c3", type: "toggle", label: "Strobe", midi: 36, value: 0 },
        ],
      },
    ]);
    expect(clash.ok).toBe(false);
    if (!clash.ok) expect(clash.error).toContain("Note 36");

    const ccClash = validateDecks([
      {
        id: "d1",
        name: "All controls",
        controls: [
          { id: "c1", type: "knob", label: "Speed", midi: 1, value: 64 },
          { id: "c2", type: "fader", label: "Opacity", midi: 1, value: 64 },
        ],
      },
    ]);
    expect(ccClash.ok).toBe(false);
    if (!ccClash.ok) expect(ccClash.error).toContain("CC 1");

    const good = validateDecks([
      {
        id: "d1",
        name: "All controls",
        controls: [
          { id: "c1", type: "knob", label: "Speed", midi: 1, value: 200 },
          { id: "c2", type: "toggle", label: "Blackout", midi: 36, value: 100 },
          { id: "c3", type: "xy", label: "Pan tilt", midi: 999, value: 127, value2: -5 },
          { id: "c4", type: "color", label: "Wash", rgb: [300, 20, 10], colorMode: "hsv" },
        ],
      },
    ]);
    expect(good.ok).toBe(true);
    if (!good.ok) return;
    const [knob, toggle, xy, color] = good.decks[0].controls;
    expect(knob.midi).toBe(1);
    expect(knob.value).toBe(127);
    expect(toggle.value).toBe(127);
    expect(xy.midi).toBeNull();
    expect(xy.value).toBe(127);
    expect(xy.value2).toBe(0);
    expect(color.midi).toBeNull();
    expect(color.rgb).toEqual([255, 20, 10]);
    expect(color.colorMode).toBe("hsv");
  });

  test("builds default OSC messages per control type", () => {
    const deck: Deck = {
      id: "d1",
      name: "Deck",
      controls: [
        { id: "p", type: "pad", label: "Pad", midi: 36, value: 0 },
        { id: "t", type: "toggle", label: "Toggle", midi: 37, value: 0 },
        { id: "f", type: "fader", label: "Fader", midi: 1, value: 0 },
        { id: "k", type: "knob", label: "Knob", midi: 2, value: 0 },
        { id: "x", type: "xy", label: "XY", midi: null, value: 64, value2: 64 },
        { id: "c", type: "color", label: "Colour", midi: null, value: 0, rgb: [0, 0, 0], colorMode: "rgb" },
      ],
    };
    expect(oscMessagesFor(deck, deck.controls[0])).toEqual([{ address: "/voidctrl/cue/1", type: "i", min: 1, max: 1 }]);
    expect(oscMessagesFor(deck, deck.controls[1])).toEqual([{ address: "/voidctrl/toggle/1", type: "i", min: 0, max: 1 }]);
    expect(oscMessagesFor(deck, deck.controls[2])).toEqual([{ address: "/voidctrl/fader/1", type: "f", min: 0, max: 1 }]);
    expect(oscMessagesFor(deck, deck.controls[3])).toEqual([{ address: "/voidctrl/knob/1", type: "f", min: 0, max: 1 }]);
    expect(oscMessagesFor(deck, deck.controls[4]).map((message) => message.address)).toEqual([
      "/voidctrl/xy/1/x",
      "/voidctrl/xy/1/y",
    ]);
    expect(oscMessagesFor(deck, deck.controls[5]).map((message) => message.address)).toEqual([
      "/voidctrl/color/1/r",
      "/voidctrl/color/1/g",
      "/voidctrl/color/1/b",
    ]);
  });

  test("validates custom OSC messages and value ranges", () => {
    const base = { id: "c1", type: "knob", label: "Speed", midi: 1, value: 0 };
    const custom = validateDecks([
      {
        name: "Custom",
        controls: [
          {
            ...base,
            messages: [
              { address: "/show/speed", type: "f", min: 0, max: 2 },
              { address: "/show/speed_int", type: "i", min: 0, max: 100 },
            ],
          },
        ],
      },
    ]);
    expect(custom.ok).toBe(true);
    if (custom.ok) {
      expect(custom.decks[0].controls[0].messages).toEqual([
        { address: "/show/speed", type: "f", min: 0, max: 2 },
        { address: "/show/speed_int", type: "i", min: 0, max: 100 },
      ]);
    }

    const bad = (messages: unknown) => validateDecks([{ name: "Custom", controls: [{ ...base, messages }] }]).ok;
    expect(bad([{ address: "show/speed", type: "f", min: 0, max: 1 }])).toBe(false);
    expect(bad([{ address: "/show/speed", type: "s", min: 0, max: 1 }])).toBe(false);
    expect(bad([{ address: "/show/speed", type: "f", min: "x", max: 1 }])).toBe(false);
    expect(bad([])).toBe(false);
    expect(
      bad(Array.from({ length: 7 }, (_, index) => ({ address: `/a/${index}`, type: "f", min: 0, max: 1 }))),
    ).toBe(false);
    expect(
      validateDecks([
        {
          name: "XY",
          controls: [
            { id: "x", type: "xy", label: "XY", midi: null, value: 64, messages: [{ address: "/x", type: "f", min: 0, max: 1 }] },
          ],
        },
      ]).ok,
    ).toBe(false);
    expect(
      validateDecks([
        {
          name: "Colour",
          controls: [
            {
              id: "c",
              type: "color",
              label: "C",
              midi: null,
              value: 0,
              rgb: [1, 2, 3],
              messages: [
                { address: "/r", type: "f", min: 0, max: 1 },
                { address: "/g", type: "f", min: 0, max: 1 },
              ],
            },
          ],
        },
      ]).ok,
    ).toBe(false);
  });

  test("keeps pinned controls, extra OSC apps, and per-message app targets", () => {
    const messages = [
      { address: "/composition/master", type: "f", min: 0, max: 1 },
      { address: "/cue/1/go", type: "f", min: 0, max: 1, destination: "o_video" },
    ];
    const checked = validateDecks([
      {
        name: "Show",
        controls: [
          { id: "c_master", type: "fader", label: "Master", midi: 7, pinned: true, messages },
          { id: "c_pad", type: "pad", label: "Cue", midi: 36, pinned: "yes" },
        ],
      },
    ]);
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(checked.decks[0].controls[0].pinned).toBe(true);
    expect(checked.decks[0].controls[1].pinned).toBeUndefined();
    expect(checked.decks[0].controls[0].messages?.[1].destination).toBe("o_video");
    expect(checked.decks[0].controls[0].messages?.[0].destination).toBeUndefined();

    const destinations = validateDestinations([
      { id: "o_video", name: "Video PC", host: "192.168.1.30", port: 8010 },
      { name: "Lights", host: "192.168.1.31", port: "7000" },
    ]);
    expect(destinations.ok).toBe(true);
    if (destinations.ok) {
      expect(destinations.destinations[0]).toEqual({ id: "o_video", name: "Video PC", host: "192.168.1.30", port: 8010 });
      expect(destinations.destinations[1].name).toBe("Lights");
      expect(destinations.destinations[1].id).toMatch(/^o_/);
      expect(destinations.destinations[1].port).toBe(7000);
    }
    expect(validateDestinations([{ name: "Bad", host: "has space", port: 8010 }]).ok).toBe(false);
    expect(validateDestinations([{ name: "Bad", host: "192.168.1.30", port: 70000 }]).ok).toBe(false);
    expect(
      validateDestinations(Array.from({ length: 5 }, (_, index) => ({ name: `A${index}`, host: "127.0.0.1", port: 9000 + index }))).ok,
    ).toBe(false);

    const restored = normalizeStoredConfig({
      ...defaultConfig(),
      destinations: [{ id: "o_video", name: "Video PC", host: "192.168.1.30", port: 8010 }],
      decks: checked.decks,
    });
    expect(restored.config.destinations).toHaveLength(1);
    expect(restored.config.decks[0].controls[0].pinned).toBe(true);
    expect(restored.config.decks[0].controls[0].messages?.[1].destination).toBe("o_video");

    const broken = normalizeStoredConfig({ ...defaultConfig(), destinations: [{ name: "Bad", host: "", port: 1 }] });
    expect(broken.config.destinations).toEqual([]);
    expect(broken.repaired).toBe(true);
  });
});
