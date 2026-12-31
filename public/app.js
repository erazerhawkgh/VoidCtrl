(() => {
  "use strict";

  const PAD_ACCENTS = ["#b388ff", "#5aa982", "#9b7cff", "#4f9a74", "#c4a1ff", "#7fd1a8", "#8b5cf6", "#6fbf95"];
  const FADER_ACCENTS = ["#b388ff", "#5aa982", "#9b7cff", "#4f9a74", "#c4a1ff", "#7fd1a8", "#8b5cf6", "#6fbf95"];
  const STORAGE_CODE = "voidctrl.pair.v1";
  const STORAGE_DECK = "voidctrl.deck.v2";
  const TARGET_LABELS = { resolume: "Resolume", madmapper: "MadMapper", other: "Other" };
  const TARGET_HINTS = {
    resolume: "Resolume: turn on MIDI Input in Preferences → MIDI. Map pads in the Shortcuts panel.",
    madmapper: "MadMapper: the MadMapper layout has 16 cue pads and 4 knobs. Open Tools → Control List, choose OSC, click Learn, then tap a pad to teach it. Pads latch and stay on after you let go.",
    other: "Enable the MIDI port or OSC input in your software, then use MIDI learn or OSC learn.",
  };
  const MAX_CONTROLS = 32;
  const MAX_SCENES = 12;
  const MAX_SCENE_SLIDERS = 32;
  const ID_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

  // Standalone mode runs inside the Android app from local assets. The phone
  // sends OSC directly to the target software, with no desktop app needed.
  const STANDALONE = new URLSearchParams(location.search).get("standalone") === "1";
  // Standalone mode has no desktop server, so downloads come from the GitHub repo.
  const GITHUB_DOWNLOAD_BASE = "https://github.com/erazerhawkgh/VoidCtrl/raw/main/public/";
  function downloadUrl(file) {
    return STANDALONE ? GITHUB_DOWNLOAD_BASE + file : "/" + file;
  }
  const STORAGE_STANDALONE = "voidctrl.standalone.v1";
  const STORAGE_LOCK = "voidctrl.locked.v1";
  const STORAGE_PROJECTS = "voidctrl.projects.v1";
  const PROJECT_NAME_MAX = 28;
  const PROJECT_NAME_RE = /^[A-Za-z0-9 _-]+$/;
  const DEFAULT_OSC_PORTS = { resolume: 7000, madmapper: 8010, other: 8010 };
  const MAX_DECKS = 8;
  const STANDALONE_TEMPLATES = [
    { id: "pads8", name: "Cue pads", tagline: "8 pads for cues and scenes.", pads: 8, faders: 0 },
    { id: "pads16", name: "Cue grid", tagline: "16 pads for a bigger cue list.", pads: 16, faders: 0 },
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
  let standaloneSaveTimer = null;

  const TRASH_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg>';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  let state = null;
  let isLocal = false;
  let appStarted = false;
  let authCode = "";

  let ws = null;
  let wsOpen = false;
  let wsAttempts = 0;
  let reconnectTimer = null;
  let socketHeartbeat = null;
  let lastSocketMessageAt = 0;
  const SOCKET_PING_AFTER_MS = 3000;
  const SOCKET_DEAD_AFTER_MS = 9000;
  const TRIGGER_TIMEOUT_MS = 3500;

  // Tap tempo: the button measures tap intervals and sends BPM / 1000 as a float
  // from 0 to 1, where 1.0 is 1000 BPM.
  const TAP_TEMPO_RESET_MS = 2500;
  const TAP_TEMPO_MAX_INTERVALS = 4;
  const TAP_TEMPO_FULL_BPM = 1000;
  let tapTempoTimes = [];
  let tapTempoLabelTimer = 0;

  let currentDeckId = null;
  let networkIndex = 0;

  let requestSeq = 0;
  const pendingTriggers = new Map();

  let draggingFader = null;
  let statePendingRender = false;
  let resyncAfterDrag = false;
  let pendingFader = null;
  let faderSendTimer = null;
  let lastFaderSend = 0;

  let editDraft = null;
  let sceneDraft = null;
  let scenesBusy = false;
  let editDeckId = null;
  let editBusy = false;
  let deleteArmed = false;
  let deleteArmTimer = null;
  let layoutBusy = false;
  let contextTarget = null;
  let editOscId = null;
  let draggingXY = null;
  let pendingXY = null;
  let xySendTimer = null;
  let lastXYSend = 0;
  let colorPicker = null;
  let pendingColor = null;
  let colorSendTimer = null;
  let lastColorSend = 0;
  let draggingColor = false;
  let layoutLocked = false;
  let arrangeMode = false;
  let arrangeDrag = null;
  let lastOverlapKey = "";
  let lastAdjustedKey = "";
  let overlapToastTimer = 0;
  let lastPlacementActionAt = 0;
  let longPress = null;
  let suppressClickUntil = 0;
  let keepLongPressMenu = false;
  let touchLongPressAt = 0;
  let suppressMenuClickUntil = 0;
  let lastTouchPointerAt = 0;
  let lastTouched = null;
  let destDraft = null;
  let settingsTab = "connection";
  let savedProjects = null;
  let savedProjectsLoading = false;
  let projectBusy = false;
  let projectDeleteArmed = "";
  let projectDeleteTimer = 0;
  let currentTheme = "void";
  // Updates (Settings -> General)
  const UPDATE_FLAG = "voidctrl.update.restarting";
  let updateInfo = null;
  let updateCheck = null;
  let updateLoading = false;
  let updateBusy = null;
  let updateMessage = null;

  const toastHistory = new Map();

  // ---------------------------------------------------------------------------
  // Small helpers
  // ---------------------------------------------------------------------------

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => {
      switch (character) {
        case "&":
          return "&amp;";
        case "<":
          return "&lt;";
        case ">":
          return "&gt;";
        case '"':
          return "&quot;";
        default:
          return "&#39;";
      }
    });
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function normalizeCode(value) {
    return String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  }

  function cleanProjectName(value) {
    const name = String(value ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, PROJECT_NAME_MAX)
      .trim();
    if (!name || !PROJECT_NAME_RE.test(name)) return null;
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) return null;
    return name;
  }

  function formatCodeForInput(code) {
    return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
  }

  function nextRequestId(prefix) {
    requestSeq += 1;
    return `${prefix}-${Date.now().toString(36)}-${requestSeq}`;
  }

  function makeDraftId(prefix, existing = []) {
    const taken = new Set(existing);
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const bytes = crypto.getRandomValues(new Uint8Array(6));
      let suffix = "";
      for (const byte of bytes) suffix += ID_ALPHABET[byte % ID_ALPHABET.length];
      const id = `${prefix}_${suffix}`;
      if (!taken.has(id)) return id;
    }
    return `${prefix}_${Date.now().toString(36)}${Math.floor(Math.random() * 10000)}`;
  }

  function persistDeckChoice() {
    try {
      if (currentDeckId) localStorage.setItem(STORAGE_DECK, currentDeckId);
    } catch {
      // Private browsing may block storage. The deck still works in memory.
    }
  }

  function currentDeck() {
    if (!state) return null;
    return state.decks.find((deck) => deck.id === currentDeckId) || state.decks[0] || null;
  }

  function currentTarget() {
    const target = state?.target;
    return target === "resolume" || target === "madmapper" ? target : "other";
  }

  function currentProtocol() {
    return state?.protocol === "osc" ? "osc" : "midi";
  }

  function defaultOscPort(target = currentTarget()) {
    return DEFAULT_OSC_PORTS[target] ?? 8010;
  }

  function targetHintText(target, protocol = currentProtocol()) {
    if (STANDALONE) {
      if (target === "madmapper") {
        return "MadMapper: open Tools → Control List, choose OSC, then click Learn. Tap a pad to teach it. Pads latch and stay on after you let go.";
      }
      if (target === "resolume") {
        return "Resolume: open Preferences → OSC and turn on OSC Input. Map pads in the Shortcuts panel.";
      }
      return "Turn on OSC input in your software, then use OSC learn.";
    }
    if (target === "madmapper" && protocol === "midi") {
      return "MadMapper: MIDI selected. Enable the same port under Preferences → Project → MIDI Inputs.";
    }
    return TARGET_HINTS[target] || TARGET_HINTS.other;
  }

  function findDeck(deckId) {
    return state?.decks.find((deck) => deck.id === deckId) || null;
  }

  function findPadInfo(padId) {
    for (const deck of state?.decks || []) {
      const control = deck.controls.find((item) => item.id === padId && item.type === "pad");
      if (control) return { deck, control };
    }
    return null;
  }

  const CONTROL_TYPE_WORDS = {
    pad: { one: "pad", title: "Pad", upper: "PAD" },
    fader: { one: "slider", title: "Slider", upper: "SLIDER" },
    knob: { one: "knob", title: "Knob", upper: "KNOB" },
    xy: { one: "XY pad", title: "XY pad", upper: "XY" },
    toggle: { one: "toggle", title: "Toggle", upper: "TOGGLE" },
    color: { one: "colour", title: "Colour", upper: "COLOUR" },
  };
  const MIDI_CONTROL_TYPES = ["pad", "toggle", "fader", "knob"];
  const OSC_MESSAGE_LIMIT = 6;
  const OSC_ADDRESS_RE = /^\/[^\s\u0000-\u001f\u007f]{0,79}$/;

  function countLabel(pads, faders, extra = {}) {
    const parts = [];
    if (pads > 0) parts.push(`${pads} ${pads === 1 ? "pad" : "pads"}`);
    if (faders > 0) parts.push(`${faders} ${faders === 1 ? "fader" : "faders"}`);
    for (const type of ["knob", "xy", "toggle", "color"]) {
      const count = extra[type] || 0;
      if (count > 0) parts.push(`${count} ${CONTROL_TYPE_WORDS[type].one}${count === 1 ? "" : "s"}`);
    }
    return parts.join(" · ");
  }

  function deckCounts(deck) {
    const counts = { pads: 0, faders: 0, knob: 0, xy: 0, toggle: 0, color: 0 };
    for (const control of deck.controls) {
      if (control.type === "pad") counts.pads += 1;
      else if (control.type === "fader") counts.faders += 1;
      else if (counts[control.type] !== undefined) counts[control.type] += 1;
    }
    return counts;
  }

  function controlNeedsMidi(type) {
    return type === "pad" || type === "toggle" || type === "fader" || type === "knob";
  }

  function defaultOscMessages(deck, control) {
    const kind = control.type === "pad" ? "cue" : control.type === "fader" ? "fader" : control.type;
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
        type: "f",
        min: 0,
        max: 1,
      }));
    }
    if (control.type === "pad") return [{ address: `/voidctrl/${kind}/${position}`, type: "i", min: 1, max: 1 }];
    if (control.type === "toggle") return [{ address: `/voidctrl/${kind}/${position}`, type: "i", min: 0, max: 1 }];
    return [{ address: `/voidctrl/${kind}/${position}`, type: "f", min: 0, max: 1 }];
  }

  function validateOscMessages(input, type) {
    if (!Array.isArray(input) || input.length > OSC_MESSAGE_LIMIT) return null;
    const cleaned = [];
    for (const raw of input) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
      const address = typeof raw.address === "string" ? raw.address.trim() : "";
      if (!OSC_ADDRESS_RE.test(address)) return null;
      if (raw.type !== "f" && raw.type !== "i") return null;
      const min = Number(raw.min ?? 0);
      const max = Number(raw.max ?? 1);
      if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
      if (Math.abs(min) > 1e9 || Math.abs(max) > 1e9) return null;
      const message = { address, type: raw.type, min, max };
      if (validStandaloneId(raw.destination)) message.destination = raw.destination;
      cleaned.push(message);
    }
    if (cleaned.length === 0) return null;
    if (type === "xy" && cleaned.length < 2) return null;
    if (type === "color" && cleaned.length < 3) return null;
    return cleaned;
  }

  function oscMessagesFor(deck, control) {
    return validateOscMessages(control.messages, control.type) || defaultOscMessages(deck, control);
  }

  function toOscValue(normalized, message) {
    const clamped = Math.min(1, Math.max(0, normalized));
    const raw = message.min + clamped * (message.max - message.min);
    return message.type === "i" ? Math.round(raw) : raw;
  }

  function rgbToHsv(r, g, b) {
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
    return [h / 360, max === 0 ? 0 : delta / max, max];
  }

  function hsvToRgb(h, s, v) {
    const hue = ((h % 1) + 1) % 1;
    const i = Math.floor(hue * 6);
    const f = hue * 6 - i;
    const p = v * (1 - s);
    const q = v * (1 - f * s);
    const t = v * (1 - (1 - f) * s);
    let r = 0;
    let g = 0;
    let b = 0;
    switch (i % 6) {
      case 0: r = v; g = t; b = p; break;
      case 1: r = q; g = v; b = p; break;
      case 2: r = p; g = v; b = t; break;
      case 3: r = p; g = q; b = v; break;
      case 4: r = t; g = p; b = v; break;
      default: r = v; g = p; b = q;
    }
    return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
  }

  function rgbToHex(rgb) {
    return `#${rgb
      .map((channel) => clamp(Math.round(channel), 0, 255).toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()}`;
  }

  function controlRgb(control) {
    const rgb = Array.isArray(control.rgb) ? control.rgb : [];
    return [
      clamp(Math.round(Number(rgb[0] ?? 179)), 0, 255),
      clamp(Math.round(Number(rgb[1] ?? 136)), 0, 255),
      clamp(Math.round(Number(rgb[2] ?? 255)), 0, 255),
    ];
  }

  function controlSlots(control) {
    if (control.type === "xy") {
      return [
        clamp(Number(control.value) || 0, 0, 127) / 127,
        clamp(Number(control.value2) || 0, 0, 127) / 127,
      ];
    }
    if (control.type === "color") {
      const rgb = controlRgb(control);
      return control.colorMode === "hsv" ? rgbToHsv(rgb[0], rgb[1], rgb[2]) : rgb.map((channel) => channel / 255);
    }
    return [clamp(Number(control.value) || 0, 0, 127) / 127];
  }

  function padAccent(index) {
    return PAD_ACCENTS[index % PAD_ACCENTS.length];
  }

  function faderAccent(index) {
    return FADER_ACCENTS[index % FADER_ACCENTS.length];
  }

  function padColumnCount(count) {
    if (count <= 1) return 1;
    if (count === 2) return 2;
    if (count === 3 || count === 6 || count === 9) return 3;
    return 4;
  }

  // ---------------------------------------------------------------------------
  // Standalone mode (Android app, OSC only, saved on the phone)
  // ---------------------------------------------------------------------------

  function cleanLabel(value, max) {
    return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max).trim();
  }

  function emptyStandaloneMidi() {
    return {
      supported: false,
      connected: false,
      openPortName: null,
      ports: [],
      selectedPortName: null,
      autoPortName: null,
      loopbackAvailable: false,
      channel: 1,
      error: null,
    };
  }

  function takeFreeNumbers(start, count, used) {
    const picked = [];
    for (let i = 0; i < 128 && picked.length < count; i += 1) {
      const n = (start + i) % 128;
      if (!used.has(n)) picked.push(n);
    }
    return picked.length === count ? picked : null;
  }

  function uniqueStandaloneDeckName(base, decks) {
    const names = new Set(decks.map((deck) => deck.name.toLowerCase()));
    if (!names.has(base.toLowerCase())) return base;
    for (let n = 2; n < 100; n += 1) {
      const suffix = ` ${n}`;
      const candidate = `${base.slice(0, 28 - suffix.length).trim()}${suffix}`;
      if (!names.has(candidate.toLowerCase())) return candidate;
    }
    return base.slice(0, 28);
  }

  function standaloneCreateDeck(template, existing, requestedName) {
    if (!template || existing.length >= MAX_DECKS) return null;
    const usedNotes = new Set();
    const usedCcs = new Set();
    for (const deck of existing) {
      for (const control of deck.controls) {
        if (control.midi === null || control.midi === undefined) continue;
        if (control.type === "pad" || control.type === "toggle") usedNotes.add(control.midi);
        else if (control.type === "fader" || control.type === "knob") usedCcs.add(control.midi);
      }
    }
    const notes = takeFreeNumbers(36, template.pads, usedNotes);
    const ccs = takeFreeNumbers(1, template.faders, usedCcs);
    if (!notes || !ccs) return null;
    const padWord = template.id === "pads16" || template.id === "madmapper" ? "Cue" : "Pad";
    const faderWord = template.id === "madmapper" ? "Knob" : "Fader";
    const allControlIds = existing.flatMap((deck) => deck.controls.map((control) => control.id));
    const controls = [];
    notes.forEach((midi, index) => {
      const id = makeDraftId("c", allControlIds);
      allControlIds.push(id);
      controls.push({ id, type: "pad", label: `${padWord} ${index + 1}`, midi, value: 0 });
    });
    ccs.forEach((midi, index) => {
      const id = makeDraftId("c", allControlIds);
      allControlIds.push(id);
      controls.push({ id, type: "fader", label: `${faderWord} ${index + 1}`, midi, value: 64 });
    });
    const baseName = cleanLabel(requestedName, 28) || template.name;
    return {
      id: makeDraftId("d", existing.map((deck) => deck.id)),
      name: uniqueStandaloneDeckName(baseName, existing),
      controls,
      template: template.id,
    };
  }

  function standaloneDefaultState() {
    const template = STANDALONE_TEMPLATES.find((item) => item.id === "madmapper");
    const deck = standaloneCreateDeck(template, [], "MadMapper");
    return {
      hostname: "This phone",
      startedAt: Date.now(),
      target: "madmapper",
      protocol: "osc",
      templates: STANDALONE_TEMPLATES,
      maxScenes: MAX_SCENES,
      decks: deck ? [deck] : [],
      scenes: [],
      activePads: {},
      lastTrigger: null,
      midi: emptyStandaloneMidi(),
      osc: { host: "", port: DEFAULT_OSC_PORTS.madmapper, error: null },
      pairing: { code: "", urls: [] },
      clients: 0,
    };
  }

  function validStandaloneId(value) {
    return typeof value === "string" && /^[A-Za-z0-9_-]{1,48}$/.test(value);
  }

  function standaloneValidateDestinations(input) {
    if (input === undefined || input === null) return { ok: true, destinations: [] };
    if (!Array.isArray(input)) return { ok: false, error: "Extra apps must be a list." };
    if (input.length > 4) return { ok: false, error: "You can add up to 4 extra apps." };
    const seen = new Set();
    const destinations = [];
    for (let index = 0; index < input.length; index += 1) {
      const raw = input[index];
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return { ok: false, error: `Extra app ${index + 1} is not valid.` };
      }
      const name = cleanLabel(raw.name, 20) || `App ${index + 1}`;
      const host = typeof raw.host === "string" ? raw.host.trim().slice(0, 100) : "";
      if (!host || /\s/.test(host)) {
        return { ok: false, error: `Enter a host for "${name}", for example 192.168.1.30.` };
      }
      const port = Number(raw.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return { ok: false, error: `Choose an OSC port from 1 to 65535 for "${name}".` };
      }
      let id = validStandaloneId(raw.id) && !seen.has(raw.id) ? raw.id : `o_${Math.random().toString(36).slice(2, 10)}`;
      while (seen.has(id)) id = `o_${Math.random().toString(36).slice(2, 10)}`;
      seen.add(id);
      destinations.push({ id, name, host, port });
    }
    return { ok: true, destinations };
  }

  function standaloneValidateDecks(input) {
    if (!Array.isArray(input) || input.length < 1) {
      return { ok: false, error: "Add at least one layout." };
    }
    if (input.length > MAX_DECKS) {
      return { ok: false, error: `You can have up to ${MAX_DECKS} layouts.` };
    }
    const deckIds = new Set();
    const controlIds = new Set();
    const usedDeckIds = [];
    const usedControlIds = [];
    const padNumbers = new Map();
    const faderNumbers = new Map();
    const decks = [];

    for (let di = 0; di < input.length; di += 1) {
      const rawDeck = input[di];
      if (!rawDeck || typeof rawDeck !== "object" || Array.isArray(rawDeck)) {
        return { ok: false, error: `Layout ${di + 1} is not valid.` };
      }
      const name = cleanLabel(rawDeck.name, 28) || `Layout ${di + 1}`;
      const rawControls = rawDeck.controls;
      if (!Array.isArray(rawControls) || rawControls.length < 1) {
        return { ok: false, error: `"${name}" needs at least one control.` };
      }
      if (rawControls.length > MAX_CONTROLS) {
        return {
          ok: false,
          error: `"${name}" has too many controls. The limit is ${MAX_CONTROLS}.`,
        };
      }

      let deckId =
        validStandaloneId(rawDeck.id) && !deckIds.has(rawDeck.id)
          ? rawDeck.id
          : makeDraftId("d", usedDeckIds);
      while (deckIds.has(deckId)) deckId = makeDraftId("d", usedDeckIds);
      deckIds.add(deckId);
      usedDeckIds.push(deckId);

      const controls = [];
      for (let ci = 0; ci < rawControls.length; ci += 1) {
        const raw = rawControls[ci];
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
          return { ok: false, error: `Control ${ci + 1} in "${name}" is not valid.` };
        }
        const type = CONTROL_TYPE_WORDS[raw.type] ? raw.type : null;
        if (!type) {
          return {
            ok: false,
            error: `Control ${ci + 1} in "${name}" must be a pad, slider, knob, XY pad, toggle, or colour picker.`,
          };
        }
        const defaultWord = type === "xy" ? "XY" : CONTROL_TYPE_WORDS[type].title;
        const label = cleanLabel(raw.label, 28) || `${defaultWord} ${ci + 1}`;
        const isNoteType = type === "pad" || type === "toggle";
        let midi = null;
        if (controlNeedsMidi(type)) {
          const parsedMidi = Number(raw.midi);
          if (!Number.isInteger(parsedMidi) || parsedMidi < 0 || parsedMidi > 127) {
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

        let controlId =
          validStandaloneId(raw.id) && !controlIds.has(raw.id)
            ? raw.id
            : makeDraftId("c", usedControlIds);
        while (controlIds.has(controlId)) controlId = makeDraftId("c", usedControlIds);
        controlIds.add(controlId);
        usedControlIds.push(controlId);

        const clampInt = (input, min, max, fallback) => {
          const n = Number(input);
          return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
        };
        const control = { id: controlId, type, label, midi, value: 0 };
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
        if (raw.size === "sm" || raw.size === "lg" || raw.size === "custom") control.size = raw.size;
        if (control.size === "custom") {
          const sizeDefaults = { pad: [160, 120], fader: [100, 240], knob: [110, 200], xy: [240, 240], toggle: [190, 60], color: [200, 80] };
          const defaults = sizeDefaults[type] || [160, 120];
          control.width = clampInt(raw.width, 40, 600, defaults[0]);
          control.height = clampInt(raw.height, 40, 600, defaults[1]);
          if (typeof raw.x === "number" && Number.isFinite(raw.x)) control.x = clampInt(raw.x, 0, 4000, 0);
          if (typeof raw.y === "number" && Number.isFinite(raw.y)) control.y = clampInt(raw.y, 0, 4000, 0);
        }
        if (typeof raw.accent === "string" && /^#[0-9a-fA-F]{6}$/.test(raw.accent.trim())) {
          control.accent = raw.accent.trim().toLowerCase();
        }
        if (raw.pinned === true) control.pinned = true;
        if (raw.locked === true && (type === "fader" || type === "knob")) control.locked = true;
        controls.push(control);
      }

      const deck = { id: deckId, name, controls };
      if (STANDALONE_TEMPLATES.some((item) => item.id === rawDeck.template)) {
        deck.template = rawDeck.template;
      }
      decks.push(deck);
    }
    return { ok: true, decks };
  }

  function standaloneValidateScenes(input, decks) {
    if (!Array.isArray(input)) {
      return { ok: false, error: "Scenes must be a list." };
    }
    if (input.length > MAX_SCENES) {
      return { ok: false, error: `You can have up to ${MAX_SCENES} scenes.` };
    }
    const padIds = new Set();
    const sliders = new Set();
    for (const deck of decks) {
      for (const control of deck.controls) {
        if (control.type === "pad") padIds.add(control.id);
        if (control.type === "fader" || control.type === "knob") sliders.add(`${deck.id}:${control.id}`);
      }
    }
    const sceneIds = new Set();
    const usedSceneIds = [];
    const scenes = [];
    for (let si = 0; si < input.length; si += 1) {
      const raw = input[si];
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return { ok: false, error: `Scene ${si + 1} is not valid.` };
      }
      const name = cleanLabel(raw.name, 28) || `Scene ${si + 1}`;
      if (raw.padIds !== undefined && !Array.isArray(raw.padIds)) {
        return { ok: false, error: `"${name}" needs at least one pad or slider.` };
      }
      const picked = [];
      for (const rawId of Array.isArray(raw.padIds) ? raw.padIds : []) {
        if (typeof rawId !== "string" || !padIds.has(rawId)) {
          return { ok: false, error: `"${name}" uses a pad that does not exist. Pick its pads again.` };
        }
        if (!picked.includes(rawId)) picked.push(rawId);
      }
      if (picked.length > 32) {
        return { ok: false, error: `"${name}" has too many pads. The limit is 32.` };
      }
      const savedSliders = [];
      if (raw.sliders !== undefined) {
        if (!Array.isArray(raw.sliders)) {
          return { ok: false, error: `"${name}" has an invalid slider list.` };
        }
        for (const rawSlider of raw.sliders) {
          const entry = rawSlider;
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
      let sceneId =
        validStandaloneId(raw.id) && !sceneIds.has(raw.id)
          ? raw.id
          : makeDraftId("s", usedSceneIds);
      while (sceneIds.has(sceneId)) sceneId = makeDraftId("s", usedSceneIds);
      sceneIds.add(sceneId);
      usedSceneIds.push(sceneId);
      const scene = { id: sceneId, name, padIds: picked };
      if (savedSliders.length > 0) scene.sliders = savedSliders;
      scenes.push(scene);
    }
    return { ok: true, scenes };
  }

  function pruneStandaloneScenes(decks, scenes) {
    const padIds = new Set();
    const sliderKeys = new Set();
    for (const deck of decks) {
      for (const control of deck.controls) {
        if (control.type === "pad") padIds.add(control.id);
        if (control.type === "fader" || control.type === "knob") sliderKeys.add(`${deck.id}:${control.id}`);
      }
    }
    const result = [];
    for (const scene of scenes || []) {
      const kept = (scene.padIds || []).filter((id) => padIds.has(id));
      const keptSliders = (scene.sliders || []).filter((item) => sliderKeys.has(`${item.deckId}:${item.controlId}`));
      if (kept.length === 0 && keptSliders.length === 0) continue;
      const next = { ...scene, padIds: kept };
      if (keptSliders.length > 0) next.sliders = keptSliders;
      else delete next.sliders;
      result.push(next);
    }
    return result;
  }

  function normalizeStandaloneState(raw) {
    const fallback = standaloneDefaultState();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fallback;

    const target = ["resolume", "madmapper", "other"].includes(raw.target)
      ? raw.target
      : "madmapper";
    const rawHost = typeof raw.oscHost === "string" ? raw.oscHost.trim().slice(0, 100) : "";
    const oscHost = rawHost && !/\s/.test(rawHost) ? rawHost : "";
    const rawPort = Number(raw.oscPort);
    const oscPort =
      Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : defaultOscPort(target);

    const checkedDecks = standaloneValidateDecks(raw.decks);
    const decks = checkedDecks.ok ? checkedDecks.decks : fallback.decks;
    const checkedScenes = standaloneValidateScenes(raw.scenes, decks);
    const scenes = checkedScenes.ok ? checkedScenes.scenes : [];
    const checkedDestinations = standaloneValidateDestinations(raw.destinations);
    const destinations = checkedDestinations.ok ? checkedDestinations.destinations : [];

    const activePads = {};
    if (raw.activePads && typeof raw.activePads === "object") {
      for (const [deckId, controlId] of Object.entries(raw.activePads)) {
        const deck = decks.find((item) => item.id === deckId);
        if (deck && deck.controls.some((item) => item.id === controlId && item.type === "pad")) {
          activePads[deckId] = controlId;
        }
      }
    }
    let lastTrigger = null;
    if (raw.lastTrigger && typeof raw.lastTrigger === "object") {
      const t = raw.lastTrigger;
      const deck = decks.find((item) => item.id === t.deckId);
      if (deck && deck.controls.some((item) => item.id === t.controlId)) {
        lastTrigger = { deckId: t.deckId, controlId: t.controlId, at: Number(t.at) || Date.now() };
      }
    }

    return {
      ...fallback,
      target,
      protocol: "osc",
      osc: { host: oscHost, port: oscPort, error: null },
      decks,
      scenes: pruneStandaloneScenes(decks, scenes),
      destinations,
      activePads,
      lastTrigger,
    };
  }

  function loadStandaloneState() {
    let raw = null;
    try {
      raw = JSON.parse(localStorage.getItem(STORAGE_STANDALONE) || "null");
    } catch {
      raw = null;
    }
    return normalizeStandaloneState(raw);
  }

  function saveStandaloneNow() {
    if (!STANDALONE || !state) return;
    const snapshot = {
      version: 1,
      target: state.target,
      protocol: "osc",
      oscHost: state.osc?.host || "",
      oscPort: state.osc?.port || defaultOscPort(),
      decks: state.decks,
      scenes: state.scenes || [],
      destinations: state.destinations || [],
      activePads: state.activePads || {},
      lastTrigger: state.lastTrigger || null,
    };
    try {
      localStorage.setItem(STORAGE_STANDALONE, JSON.stringify(snapshot));
    } catch {
      // Storage may be full or blocked. The session still works in memory.
    }
  }

  function scheduleStandaloneSave() {
    if (!STANDALONE || !state) return;
    if (standaloneSaveTimer) clearTimeout(standaloneSaveTimer);
    standaloneSaveTimer = setTimeout(() => {
      standaloneSaveTimer = null;
      saveStandaloneNow();
    }, 250);
  }

  function standaloneSendControl(deck, control, slots) {
    const messages = oscMessagesFor(deck, control);
    const multi = control.type === "xy" || control.type === "color";
    const used = multi ? messages.slice(0, slots.length) : messages;
    for (let index = 0; index < used.length; index += 1) {
      const message = used[index];
      const slot = multi ? (slots[Math.min(index, slots.length - 1)] ?? 0) : (slots[0] ?? 0);
      const extra = message.destination
        ? (state.destinations || []).find((item) => item.id === message.destination)
        : null;
      const result = standaloneOscSend(
        message.address,
        message.type,
        toOscValue(slot, message),
        extra ? extra.host : undefined,
        extra ? extra.port : undefined,
      );
      if (!result.ok) return result;
    }
    return { ok: true };
  }

  function standaloneOscSend(address, type, value, hostOverride, portOverride) {
    const host = (hostOverride ?? (state?.osc?.host || "")).trim();
    const port = Number(portOverride) || Number(state?.osc?.port) || defaultOscPort();
    if (!host) return { ok: false, error: "Set the OSC host to the IP address of your PC in Setup." };
    const bridge = window.VoidCTRLNative;
    if (!bridge || typeof bridge.oscSend !== "function") {
      return { ok: false, error: "OSC sending is only available in the Android app." };
    }
    try {
      const raw = bridge.oscSend(address, type, value, host, port);
      const result = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (result && result.ok) return { ok: true };
      return { ok: false, error: (result && result.error) || "Could not send OSC." };
    } catch {
      return { ok: false, error: "Could not send OSC. Check the PC IP address." };
    }
  }

  function standaloneTriggerPad(deckId, controlId) {
    const deck = findDeck(deckId);
    const control = deck?.controls.find((item) => item.id === controlId);
    if (!deck || !control) return { ok: false, status: 404, error: "That control no longer exists." };
    if (control.type !== "pad" && control.type !== "toggle") {
      return {
        ok: false,
        status: 400,
        error: `That control is a ${CONTROL_TYPE_WORDS[control.type]?.one || "control"}. Use it directly.`,
      };
    }
    const isToggle = control.type === "toggle";
    const nextOn = isToggle ? control.value < 64 : true;
    const result = standaloneSendControl(deck, control, [nextOn ? 1 : 0]);
    if (!result.ok) {
      state.osc.error = result.error;
      renderTopbar();
      renderSetupSheet();
      return { ok: false, status: 503, error: result.error };
    }
    state.osc.error = null;
    if (isToggle) {
      control.value = nextOn ? 127 : 0;
      state.lastTrigger = { deckId, controlId, at: Date.now() };
      scheduleStandaloneSave();
      return { ok: true };
    }
    state.activePads = state.activePads || {};
    state.activePads[deckId] = controlId;
    state.lastTrigger = { deckId, controlId, at: Date.now() };
    scheduleStandaloneSave();
    return { ok: true };
  }

  function standaloneTriggerScene(sceneId) {
    const scene = (state.scenes || []).find((item) => item.id === sceneId);
    if (!scene) return { ok: false, status: 404, error: "That scene no longer exists." };
    const pads = [];
    for (const padId of scene.padIds) {
      for (const deck of state.decks) {
        const control = deck.controls.find((item) => item.id === padId && item.type === "pad");
        if (control) {
          pads.push({ deck, control });
          break;
        }
      }
    }
    // Sliders saved in the scene. A locked slider keeps its value, so it is skipped.
    const sliders = [];
    for (const item of scene.sliders || []) {
      const deck = state.decks.find((entry) => entry.id === item.deckId);
      const control = deck?.controls.find((entry) => entry.id === item.controlId);
      if (!deck || !control || (control.type !== "fader" && control.type !== "knob")) continue;
      if (control.locked) continue;
      sliders.push({ deck, control, value: item.value });
    }
    if (pads.length === 0 && sliders.length === 0) {
      return { ok: false, status: 400, error: "This scene has no pads or sliders to fire." };
    }
    for (const pad of pads) {
      const result = standaloneSendControl(pad.deck, pad.control, [1]);
      if (!result.ok) {
        state.osc.error = result.error;
        renderTopbar();
        renderSetupSheet();
        return { ok: false, status: 503, error: result.error };
      }
      state.activePads = state.activePads || {};
      state.activePads[pad.deck.id] = pad.control.id;
    }
    for (const slider of sliders) {
      const result = standaloneSendControl(slider.deck, slider.control, [slider.value / 127]);
      if (!result.ok) {
        state.osc.error = result.error;
        renderTopbar();
        renderSetupSheet();
        return { ok: false, status: 503, error: result.error };
      }
      slider.control.value = slider.value;
    }
    const lastPad = pads.length > 0 ? pads[pads.length - 1] : null;
    const lastSaved = sliders.length > 0 ? sliders[sliders.length - 1] : null;
    state.osc.error = null;
    if (lastPad || lastSaved) {
      state.lastTrigger = {
        deckId: lastPad ? lastPad.deck.id : lastSaved.deck.id,
        controlId: lastPad ? lastPad.control.id : lastSaved.control.id,
        at: Date.now(),
      };
    }
    scheduleStandaloneSave();
    return { ok: true };
  }

  function standaloneSetFader(deckId, controlId, rawValue) {
    const deck = findDeck(deckId);
    const control = deck?.controls.find((item) => item.id === controlId);
    if (!deck || !control) return { ok: false, status: 404, error: "That control no longer exists." };
    if (control.type !== "fader" && control.type !== "knob") {
      return {
        ok: false,
        status: 400,
        error: `That control is a ${CONTROL_TYPE_WORDS[control.type]?.one || "control"}.`,
      };
    }
    if (control.locked) {
      return { ok: false, status: 409, error: `"${control.label}" is locked. Unlock it to change the value.` };
    }
    const value = Number(rawValue);
    if (!Number.isInteger(value) || value < 0 || value > 127) {
      return { ok: false, status: 400, error: "Slider values must be from 0 to 127." };
    }
    const result = standaloneSendControl(deck, control, [value / 127]);
    if (!result.ok) {
      state.osc.error = result.error;
      return { ok: false, status: 503, error: result.error };
    }
    state.osc.error = null;
    if (control.value !== value) {
      control.value = value;
      scheduleStandaloneSave();
    }
    return { ok: true };
  }

  function standaloneSetXY(deckId, controlId, rawX, rawY) {
    const deck = findDeck(deckId);
    const control = deck?.controls.find((item) => item.id === controlId);
    if (!deck || !control) return { ok: false, status: 404, error: "That XY pad no longer exists." };
    if (control.type !== "xy") return { ok: false, status: 400, error: "That control is not an XY pad." };
    const x = Number(rawX);
    const y = Number(rawY);
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > 127 || y < 0 || y > 127) {
      return { ok: false, status: 400, error: "XY values must be from 0 to 127." };
    }
    const result = standaloneSendControl(deck, control, [x / 127, y / 127]);
    if (!result.ok) {
      state.osc.error = result.error;
      return { ok: false, status: 503, error: result.error };
    }
    state.osc.error = null;
    if (control.value !== x || control.value2 !== y) {
      control.value = x;
      control.value2 = y;
      scheduleStandaloneSave();
    }
    return { ok: true };
  }

  function standaloneSetColor(deckId, controlId, rawRgb) {
    const deck = findDeck(deckId);
    const control = deck?.controls.find((item) => item.id === controlId);
    if (!deck || !control) return { ok: false, status: 404, error: "That colour control no longer exists." };
    if (control.type !== "color") return { ok: false, status: 400, error: "That control is not a colour picker." };
    const source = Array.isArray(rawRgb) ? rawRgb : [];
    const rgb = [Number(source[0]), Number(source[1]), Number(source[2])];
    for (const channel of rgb) {
      if (!Number.isInteger(channel) || channel < 0 || channel > 255) {
        return { ok: false, status: 400, error: "Colour values must be from 0 to 255." };
      }
    }
    const result = standaloneSendControl(deck, control, controlSlots({ ...control, rgb }));
    if (!result.ok) {
      state.osc.error = result.error;
      return { ok: false, status: 503, error: result.error };
    }
    state.osc.error = null;
    const prev = controlRgb(control);
    if (prev[0] !== rgb[0] || prev[1] !== rgb[1] || prev[2] !== rgb[2]) {
      control.rgb = rgb;
      scheduleStandaloneSave();
    }
    return { ok: true };
  }

  function standaloneConfigPut(body) {
    const prev = state;
    const next = {
      ...prev,
      decks: prev.decks,
      scenes: prev.scenes,
      destinations: Array.isArray(prev.destinations) ? prev.destinations : [],
      osc: { ...prev.osc },
      activePads: { ...(prev.activePads || {}) },
    };
    const fail = (error, status = 400) => ({ ok: false, status, data: { ok: false, error } });

    if ("target" in body) {
      if (!["resolume", "madmapper", "other"].includes(body.target)) {
        return fail("Choose Resolume, MadMapper, or Other.");
      }
      next.target = body.target;
    }
    if ("protocol" in body) {
      if (body.protocol !== "midi" && body.protocol !== "osc") return fail("Choose MIDI or OSC.");
      next.protocol = "osc";
    }
    if ("oscHost" in body) {
      if (typeof body.oscHost !== "string") return fail("Invalid OSC host.");
      const host = body.oscHost.trim().slice(0, 100);
      if (!host || /\s/.test(host)) return fail("Enter the PC IP address, for example 192.168.1.20.");
      next.osc.host = host;
    }
    if ("oscPort" in body) {
      const port = Number(body.oscPort);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return fail("Choose an OSC port from 1 to 65535.");
      }
      next.osc.port = port;
    }
    if ("destinations" in body) {
      const checkedDestinations = standaloneValidateDestinations(body.destinations);
      if (!checkedDestinations.ok) return fail(checkedDestinations.error);
      next.destinations = checkedDestinations.destinations;
    }

    const knownDefaults = new Set(Object.values(DEFAULT_OSC_PORTS));
    const targetChanged = next.target !== prev.target;
    if (
      !("oscPort" in body) &&
      targetChanged &&
      knownDefaults.has(next.osc.port) &&
      next.osc.port !== defaultOscPort(next.target)
    ) {
      next.osc.port = defaultOscPort(next.target);
    }

    if ("decks" in body) {
      const checked = standaloneValidateDecks(body.decks);
      if (!checked.ok) return fail(checked.error, 409);
      next.decks = checked.decks;
      const liveControls = new Map();
      for (const deck of prev.decks) {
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
          } else if (control.type === "color" && Array.isArray(live.rgb)) control.rgb = live.rgb;
        }
      }
    }

    if (
      next.target === "madmapper" &&
      !("decks" in body) &&
      !next.decks.some((deck) => deck.template === "madmapper")
    ) {
      const template = STANDALONE_TEMPLATES.find((item) => item.id === "madmapper");
      const created = standaloneCreateDeck(template, next.decks, "MadMapper");
      if (created) {
        const checked = standaloneValidateDecks([...next.decks, created]);
        if (checked.ok) next.decks = checked.decks;
      }
    }

    if ("scenes" in body) {
      const checkedScenes = standaloneValidateScenes(body.scenes, next.decks);
      if (!checkedScenes.ok) return fail(checkedScenes.error, 409);
      next.scenes = checkedScenes.scenes;
    } else {
      next.scenes = pruneStandaloneScenes(next.decks, next.scenes);
    }

    for (const [deckId, controlId] of Object.entries(next.activePads)) {
      const deck = next.decks.find((item) => item.id === deckId);
      if (!deck || !deck.controls.some((item) => item.id === controlId && item.type === "pad")) {
        delete next.activePads[deckId];
      }
    }
    if (
      next.lastTrigger &&
      !next.decks.some(
        (deck) =>
          deck.id === next.lastTrigger?.deckId &&
          deck.controls.some((item) => item.id === next.lastTrigger?.controlId),
      )
    ) {
      next.lastTrigger = null;
    }

    next.osc.error = null;
    state = next;
    scheduleStandaloneSave();
    return { ok: true, status: 200, data: { ok: true, youAreLocal: true, state } };
  }

  function standaloneCreateLayout(body) {
    const template = STANDALONE_TEMPLATES.find((item) => item.id === body.template);
    if (!template) return { ok: false, status: 400, data: { ok: false, error: "Choose a layout type." } };
    if (state.decks.length >= MAX_DECKS) {
      return {
        ok: false,
        status: 409,
        data: { ok: false, error: `You can have up to ${MAX_DECKS} layouts. Delete one before adding another.` },
      };
    }
    const created = standaloneCreateDeck(template, state.decks, body.name);
    if (!created) {
      return {
        ok: false,
        status: 409,
        data: { ok: false, error: "There are not enough free numbers left for this layout." },
      };
    }
    const checked = standaloneValidateDecks([...state.decks, created]);
    if (!checked.ok) return { ok: false, status: 409, data: { ok: false, error: checked.error } };
    state = { ...state, decks: checked.decks, scenes: pruneStandaloneScenes(checked.decks, state.scenes) };
    scheduleStandaloneSave();
    return {
      ok: true,
      status: 200,
      data: { ok: true, youAreLocal: true, deckId: created.id, state },
    };
  }

  function standaloneTapTempo(value) {
    const normalized = Number(value);
    if (!Number.isFinite(normalized) || normalized < 0 || normalized > 1) {
      return { ok: false, status: 400, error: "Tap tempo value must be from 0 to 1." };
    }
    const result = standaloneOscSend("/voidctrl/taptempo", "f", normalized);
    if (!result.ok) {
      if (state) state.osc.error = result.error;
      renderTopbar();
      renderSetupSheet();
      return { ok: false, status: 503, error: result.error };
    }
    state.osc.error = null;
    scheduleStandaloneSave();
    return { ok: true };
  }

  function loadStandaloneProjectMap() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_PROJECTS) || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      return parsed;
    } catch {
      return {};
    }
  }

  function saveStandaloneProjectMap(map) {
    try {
      localStorage.setItem(STORAGE_PROJECTS, JSON.stringify(map));
      return true;
    } catch {
      return false;
    }
  }

  function projectListFromMap(map) {
    return Object.values(map)
      .filter((item) => item && typeof item === "object" && item.project)
      .map((item) => ({ name: String(item.name || ""), savedAt: String(item.savedAt || "") }))
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  }

  async function standaloneFetch(path, options = {}) {
    let body = options.body;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        body = {};
      }
    }
    if (!body || typeof body !== "object") body = {};
    const method = (options.method || "GET").toUpperCase();

    if (path === "/api/state" && method === "GET") {
      return { ok: true, status: 200, data: { ok: true, youAreLocal: true, state } };
    }
    if (path === "/api/config" && method === "PUT") return standaloneConfigPut(body);
    if (path === "/api/layouts" && method === "POST") return standaloneCreateLayout(body);
    if (path === "/api/trigger" && method === "POST") {
      const result = standaloneTriggerPad(body.deckId || "", body.controlId || "");
      if (!result.ok) return { ok: false, status: result.status, data: { ok: false, error: result.error } };
      return { ok: true, status: 200, data: { ok: true, youAreLocal: true, state } };
    }
    if (path === "/api/scene" && method === "POST") {
      const result = standaloneTriggerScene(body.sceneId || "");
      if (!result.ok) return { ok: false, status: result.status, data: { ok: false, error: result.error } };
      return { ok: true, status: 200, data: { ok: true, youAreLocal: true, state } };
    }
    if (path === "/api/cc" && method === "POST") {
      const result = standaloneSetFader(body.deckId || "", body.controlId || "", body.value);
      if (!result.ok) return { ok: false, status: result.status, data: { ok: false, error: result.error } };
      return { ok: true, status: 200, data: { ok: true, youAreLocal: true, state } };
    }
    if (path === "/api/xy" && method === "POST") {
      const result = standaloneSetXY(body.deckId || "", body.controlId || "", body.x, body.y);
      if (!result.ok) return { ok: false, status: result.status, data: { ok: false, error: result.error } };
      return { ok: true, status: 200, data: { ok: true, youAreLocal: true, state } };
    }
    if (path === "/api/color" && method === "POST") {
      const result = standaloneSetColor(body.deckId || "", body.controlId || "", body.rgb);
      if (!result.ok) return { ok: false, status: result.status, data: { ok: false, error: result.error } };
      return { ok: true, status: 200, data: { ok: true, youAreLocal: true, state } };
    }
    if (path === "/api/taptempo" && method === "POST") {
      const result = standaloneTapTempo(body.value);
      if (!result.ok) return { ok: false, status: result.status, data: { ok: false, error: result.error } };
      return { ok: true, status: 200, data: { ok: true, youAreLocal: true, state } };
    }
    if (path === "/api/midi/refresh" && method === "POST") {
      return { ok: true, status: 200, data: { ok: true, youAreLocal: true, state } };
    }
    if (path === "/api/projects" && method === "GET") {
      return { ok: true, status: 200, data: { ok: true, projects: projectListFromMap(loadStandaloneProjectMap()) } };
    }
    if (path === "/api/projects/save" && method === "POST") {
      const name = cleanProjectName(body.name);
      if (!name) {
        return {
          ok: false,
          status: 400,
          data: { ok: false, error: "Use letters, numbers, spaces, dashes or underscores in the project name." },
        };
      }
      const map = loadStandaloneProjectMap();
      const project = {
        app: "voidctrl",
        kind: "project",
        version: 1,
        name,
        savedAt: new Date().toISOString(),
        target: state.target,
        protocol: state.protocol,
        oscHost: state.osc?.host || "",
        oscPort: state.osc?.port || defaultOscPort(),
        decks: state.decks,
        scenes: state.scenes || [],
        destinations: state.destinations || [],
      };
      map[name.toLowerCase()] = { name, savedAt: project.savedAt, project };
      if (!saveStandaloneProjectMap(map)) {
        return { ok: false, status: 500, data: { ok: false, error: "Could not save the project on this phone." } };
      }
      return { ok: true, status: 200, data: { ok: true, projects: projectListFromMap(map) } };
    }
    if (path === "/api/projects/open" && method === "POST") {
      const name = cleanProjectName(body.name);
      const entry = name ? loadStandaloneProjectMap()[name.toLowerCase()] : null;
      if (!entry || !entry.project) {
        return { ok: false, status: 404, data: { ok: false, error: "That project was not found." } };
      }
      return { ok: true, status: 200, data: { ok: true, project: entry.project } };
    }
    if (path === "/api/projects/delete" && method === "POST") {
      const name = cleanProjectName(body.name);
      const map = loadStandaloneProjectMap();
      if (!name || !map[name.toLowerCase()]) {
        return { ok: false, status: 404, data: { ok: false, error: "That project was not found." } };
      }
      delete map[name.toLowerCase()];
      if (!saveStandaloneProjectMap(map)) {
        return { ok: false, status: 500, data: { ok: false, error: "Could not delete the project on this phone." } };
      }
      return { ok: true, status: 200, data: { ok: true, projects: projectListFromMap(map) } };
    }
    return { ok: false, status: 404, data: { ok: false, error: "Not found." } };
  }

  // ---------------------------------------------------------------------------
  // API and sockets
  // ---------------------------------------------------------------------------

  async function apiFetch(path, options = {}) {
    if (STANDALONE) return standaloneFetch(path, options);
    const headers = new Headers(options.headers || {});
    if (authCode) headers.set("x-voidctrl-code", authCode);
    let body = options.body;
    if (body !== undefined && typeof body !== "string") body = JSON.stringify(body);
    if (body !== undefined && !headers.has("content-type")) headers.set("content-type", "application/json");

    const response = await fetch(path, {
      method: options.method || "GET",
      headers,
      body,
      cache: "no-store",
    });
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    return { ok: response.ok, status: response.status, data };
  }

  function readEntryCode() {
    const rawHash = location.hash.replace(/^#/, "");
    if (rawHash) {
      const params = new URLSearchParams(rawHash);
      const fromHash = normalizeCode(params.get("code") || "");
      if (fromHash) {
        authCode = fromHash;
        try {
          localStorage.setItem(STORAGE_CODE, authCode);
        } catch {
          // Ignore storage errors.
        }
        history.replaceState(null, "", `${location.pathname}${location.search}`);
        return;
      }
    }
    try {
      authCode = normalizeCode(localStorage.getItem(STORAGE_CODE) || "");
    } catch {
      authCode = "";
    }
  }

  function connectSocket() {
    if (!appStarted || STANDALONE) return;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const query = authCode ? `?code=${encodeURIComponent(authCode)}` : "";
    let socket;
    try {
      socket = new WebSocket(`${protocol}//${location.host}/ws${query}`);
    } catch {
      scheduleReconnect();
      return;
    }
    ws = socket;

    socket.onopen = () => {
      if (ws !== socket) return;
      wsOpen = true;
      wsAttempts = 0;
      lastSocketMessageAt = Date.now();
      startSocketHeartbeat();
      renderTopbar();
      renderSetupSheet();
      markUpdateIfRestarted();
    };

    socket.onmessage = (event) => {
      if (ws !== socket) return;
      lastSocketMessageAt = Date.now();
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      handleSocketMessage(message);
    };

    socket.onclose = () => {
      if (ws !== socket) return;
      wsOpen = false;
      stopSocketHeartbeat();
      renderTopbar();
      renderSetupSheet();
      scheduleReconnect();
    };

    socket.onerror = () => {
      if (ws !== socket) return;
      try {
        socket.close();
      } catch {
        // Ignore close errors.
      }
    };
  }

  function scheduleReconnect() {
    if (STANDALONE || !appStarted || reconnectTimer) return;
    const delay = Math.min(5000, 400 * 2 ** Math.min(wsAttempts, 4));
    wsAttempts += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connectSocket();
    }, delay);
  }

  // Sends a ping when the socket has been quiet. A dead socket would otherwise
  // look open after the phone sleeps or the Wi-Fi changes.
  function startSocketHeartbeat() {
    stopSocketHeartbeat();
    socketHeartbeat = setInterval(() => {
      if (!wsOpen || !ws || ws.readyState !== WebSocket.OPEN) return;
      const silentFor = Date.now() - lastSocketMessageAt;
      if (silentFor >= SOCKET_DEAD_AFTER_MS) {
        recoverSocket();
        return;
      }
      if (silentFor >= SOCKET_PING_AFTER_MS) {
        try {
          ws.send(JSON.stringify({ type: "ping" }));
        } catch {
          recoverSocket();
        }
      }
    }, 1500);
  }

  function stopSocketHeartbeat() {
    if (socketHeartbeat) {
      clearInterval(socketHeartbeat);
      socketHeartbeat = null;
    }
  }

  // Checks a socket that just woke up. Reconnect if no answer comes in about a second.
  function checkSocketNow() {
    if (!wsOpen || !ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify({ type: "ping" }));
    } catch {
      recoverSocket();
      return;
    }
    lastSocketMessageAt = Date.now() - SOCKET_DEAD_AFTER_MS + 1200;
  }

  // Closes a socket that stopped answering and connects again.
  function recoverSocket() {
    if (STANDALONE || !appStarted) return;
    disconnectSocket();
    wsAttempts = 0;
    scheduleReconnect();
  }

  function disconnectSocket() {
    stopSocketHeartbeat();
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (ws) {
      ws.onclose = null;
      ws.onerror = null;
      ws.onmessage = null;
      ws.onopen = null;
      try {
        ws.close();
      } catch {
        // Ignore close errors.
      }
      ws = null;
    }
    wsOpen = false;
  }

  function clearPendingTriggers() {
    for (const timer of pendingTriggers.values()) clearTimeout(timer);
    pendingTriggers.clear();
  }

  function handleSocketMessage(message) {
    if (!message || typeof message !== "object") return;

    if (message.type === "state") {
      clearPendingTriggers();
      applyState(message.state);
      return;
    }

    if (message.type === "focus") {
      if (!state) return;
      const targetId = typeof message.deckId === "string" ? message.deckId : "";
      if (!targetId || !state.decks.some((deck) => deck.id === targetId)) return;
      const deckIds = Array.isArray(message.deckIds)
        ? message.deckIds.filter((id) => typeof id === "string")
        : [];
      if (currentDeckId && deckIds.includes(currentDeckId)) return;
      if (targetId === currentDeckId) return;
      if (draggingFader) endFaderDrag();
      currentDeckId = targetId;
      persistDeckChoice();
      renderAll();
      return;
    }

    if (message.type === "ack") {
      if (typeof message.requestId === "string" && pendingTriggers.has(message.requestId)) {
        clearTimeout(pendingTriggers.get(message.requestId));
        pendingTriggers.delete(message.requestId);
      }
      return;
    }

    if (message.type === "fader") {
      applyFaderEvent(message);
      return;
    }

    if (message.type === "xy") {
      applyXYEvent(message);
      return;
    }

    if (message.type === "color") {
      applyColorEvent(message);
      return;
    }

    if (message.type === "error") {
      if (message.requestId && pendingTriggers.has(message.requestId)) {
        clearTimeout(pendingTriggers.get(message.requestId));
        pendingTriggers.delete(message.requestId);
      }
      const text = typeof message.error === "string" ? message.error : "That action failed.";
      toast(text, "error", `server-error:${text}`);
      if (
        message.kind === "fader" ||
        message.kind === "trigger" ||
        message.kind === "scene" ||
        message.kind === "xy" ||
        message.kind === "color"
      ) {
        if (draggingFader || draggingXY || draggingColor) resyncAfterDrag = true;
        else void refreshState();
      }
    }
  }

  async function refreshState() {
    try {
      const res = await apiFetch("/api/state");
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (res.ok && res.data?.ok) applyState(res.data.state);
    } catch {
      renderTopbar();
    }
  }

  function handleUnauthorized() {
    appStarted = false;
    clearPendingTriggers();
    disconnectSocket();
    authCode = "";
    try {
      localStorage.removeItem(STORAGE_CODE);
    } catch {
      // Ignore storage errors.
    }
    showGate("Pairing is no longer valid. Scan the QR code on the desktop app again.");
  }

  async function refreshPorts() {
    const button = $("#refresh-ports");
    if (!button) return;
    button.classList.add("is-spinning");
    button.disabled = true;
    try {
      const res = await apiFetch("/api/midi/refresh", { method: "POST" });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok || !res.data?.ok) {
        toast(res.data?.error || "Could not refresh MIDI ports.", "error");
        return;
      }
      applyState(res.data.state);
    } catch {
      toast("Cannot reach the desktop app. Check that VoidCTRL is still open.", "error", "offline-refresh");
    } finally {
      button.classList.remove("is-spinning");
      button.disabled = false;
    }
  }

  async function saveConfig(patch) {
    try {
      const res = await apiFetch("/api/config", { method: "PUT", body: patch });
      if (res.status === 401) {
        handleUnauthorized();
        return false;
      }
      if (!res.ok || !res.data?.ok) {
        toast(res.data?.error || "Could not save that setting.", "error");
        if (state) renderSidebar();
        return false;
      }
      if (patch.target === "madmapper") {
        const mmDeck = res.data.state.decks.find((deck) => deck.template === "madmapper");
        if (mmDeck) {
          currentDeckId = mmDeck.id;
          persistDeckChoice();
        }
      }
      applyState(res.data.state);
      return true;
    } catch {
      toast("Cannot reach the desktop app. Check that VoidCTRL is still open.", "error", "offline-save");
      if (state) renderSidebar();
      return false;
    }
  }

  function applyFaderEvent(message) {
    if (!state || typeof message.deckId !== "string" || typeof message.controlId !== "string") return;
    const deck = findDeck(message.deckId);
    const control = deck?.controls.find((item) => item.id === message.controlId);
    if (!control || (control.type !== "fader" && control.type !== "knob")) return;
    const value = clamp(Math.round(Number(message.value) || 0), 0, 127);
    control.value = value;

    const deckNow = currentDeck();
    if (!deckNow || deckNow.id !== message.deckId) return;
    const fader = findFaderElement(message.deckId, message.controlId);
    if (!fader) return;
    if (draggingFader && draggingFader.deckId === message.deckId && draggingFader.controlId === message.controlId) return;
    updateFaderElement(fader, value);
  }

  function applyXYEvent(message) {
    if (!state || typeof message.deckId !== "string" || typeof message.controlId !== "string") return;
    const deck = findDeck(message.deckId);
    const control = deck?.controls.find((item) => item.id === message.controlId && item.type === "xy");
    if (!control) return;
    control.value = clamp(Math.round(Number(message.x) || 0), 0, 127);
    control.value2 = clamp(Math.round(Number(message.y) || 0), 0, 127);
    const deckNow = currentDeck();
    if (!deckNow || deckNow.id !== message.deckId) return;
    const el = findXYElement(message.deckId, message.controlId);
    if (!el) return;
    if (draggingXY && draggingXY.deckId === message.deckId && draggingXY.controlId === message.controlId) return;
    updateXYElement(el, control.value, control.value2);
  }

  function applyColorEvent(message) {
    if (!state || typeof message.deckId !== "string" || typeof message.controlId !== "string") return;
    const deck = findDeck(message.deckId);
    const control = deck?.controls.find((item) => item.id === message.controlId && item.type === "color");
    if (!control) return;
    const source = Array.isArray(message.rgb) ? message.rgb : [];
    const rgb = [
      clamp(Math.round(Number(source[0]) || 0), 0, 255),
      clamp(Math.round(Number(source[1]) || 0), 0, 255),
      clamp(Math.round(Number(source[2]) || 0), 0, 255),
    ];
    control.rgb = rgb;
    const deckNow = currentDeck();
    if (!deckNow || deckNow.id !== message.deckId) return;
    const el = findColorElement(message.deckId, message.controlId);
    if (el) updateColorElement(el, rgb);
    if (colorPicker && colorPicker.controlId === message.controlId && !draggingColor) {
      syncColorPickerFromRgb(rgb);
    }
  }

  // ---------------------------------------------------------------------------
  // App entry and state rendering
  // ---------------------------------------------------------------------------

  function showApp() {
    $("#boot").hidden = true;
    $("#gate").hidden = true;
    $("#app").hidden = false;
  }

  function showGateError(message) {
    const errorEl = $("#gate-error");
    errorEl.textContent = message;
    errorEl.hidden = !message;
  }

  function showGate(message) {
    appStarted = false;
    $("#boot").hidden = true;
    $("#app").hidden = true;
    $("#gate").hidden = false;
    showGateError(message || "");
    const input = $("#gate-code");
    if (input) {
      if (!input.value && authCode) input.value = formatCodeForInput(authCode);
      setTimeout(() => input.focus(), 60);
    }
  }

  function enterApp(payload) {
    appStarted = true;
    isLocal = Boolean(payload.youAreLocal);
    applyState(payload.state, true);
    showApp();
    connectSocket();
  }

  async function boot() {
    if (STANDALONE) {
      document.body.classList.add("is-standalone");
      appStarted = true;
      isLocal = true;
      wsOpen = true;
      enterApp({ youAreLocal: true, state: loadStandaloneState() });
      return;
    }
    readEntryCode();
    try {
      const res = await apiFetch("/api/state");
      if (res.status === 401) {
        showGate("");
        return;
      }
      if (!res.ok || !res.data?.ok) {
        showGate(res.data?.error || "Could not reach the VoidCTRL desktop app.");
        return;
      }
      enterApp(res.data);
    } catch {
      showGate("Could not reach the VoidCTRL desktop app. Make sure it is running, then try again.");
    }
  }

  function applyState(next, initial = false) {
    if (!next || !Array.isArray(next.decks) || next.decks.length === 0) return;
    state = next;

    if (initial || !currentDeckId) {
      let stored = null;
      try {
        stored = localStorage.getItem(STORAGE_DECK);
      } catch {
        stored = null;
      }
      if (stored && state.decks.some((deck) => deck.id === stored)) currentDeckId = stored;
    }
    if (!state.decks.some((deck) => deck.id === currentDeckId)) {
      currentDeckId = state.decks[0].id;
      persistDeckChoice();
    }

    const urlCount = state.pairing?.urls?.length || 0;
    if (networkIndex >= urlCount) networkIndex = 0;

    if (draggingFader || draggingXY || draggingColor) {
      statePendingRender = true;
      renderTopbar();
      return;
    }

    renderAll();
  }

  function renderAll() {
    if (!state) return;
    document.body.dataset.mode = isLocal ? "host" : "remote";
    const dmxLink = $(".dmx-link-btn");
    if (dmxLink) dmxLink.hidden = state.features?.dmx === false;
    renderTabs();
    renderDeck();
    if (isLocal) renderSidebar();
    renderTopbar();
    renderSetupSheet();
    renderHelpGuide();
    renderLockUi();
    const settingsDialog = $("#settings-dialog");
    if (settingsDialog && settingsDialog.open) renderSettings();
  }

  function renderTopbar() {
    const pill = $("#status-pill");
    const text = $("#status-text");
    if (!pill || !text) return;

    let mode = "idle";
    let label = "Starting";
    let title = "";
    let offline = false;

    if (state) {
      const protocol = currentProtocol();
      if (STANDALONE) {
        if (!(state.osc?.host || "").trim()) {
          mode = "warn";
          label = "Set OSC host";
          title = "Open Setup and enter the IP address of your PC.";
        } else if (state.osc?.error) {
          mode = "error";
          label = "OSC error";
          title = state.osc.error;
        } else {
          mode = "live";
          label = "Standalone";
          title = `Sending OSC to ${state.osc.host}:${state.osc.port}.`;
        }
      } else if (!wsOpen) {
        mode = "warn";
        label = "Linking";
        title = "Trying to reach the VoidCTRL desktop app.";
        offline = true;
      } else if (protocol === "osc") {
        if (state.osc?.error) {
          mode = "error";
          label = "OSC error";
          title = state.osc.error;
        } else {
          mode = "live";
          label = "OSC live";
          title = `Sending OSC to ${state.osc?.host}:${state.osc?.port}.`;
        }
      } else if (!state.midi.supported) {
        mode = "error";
        label = "MIDI unavailable";
        title = "MIDI output needs the Windows desktop app.";
      } else if (state.midi.connected) {
        mode = "live";
        label = "MIDI live";
        title = `Sending on ${state.midi.openPortName}, channel ${state.midi.channel}.`;
      } else if (!state.midi.loopbackAvailable) {
        mode = "warn";
        label = "MIDI setup";
        title = 'No loopback MIDI port found. Install loopMIDI and create a port named "VoidCTRL".';
      } else {
        mode = "error";
        label = "MIDI offline";
        title = state.midi.error || "Choose a MIDI port under Output.";
      }
    }

    pill.dataset.state = mode;
    pill.title = title;
    text.textContent = label;
    document.body.classList.toggle("is-disconnected", offline);
    document.body.classList.toggle(
      "is-midi-offline",
      Boolean(state) && !STANDALONE && currentProtocol() === "midi" && !state.midi.connected,
    );
  }

  function renderTabs() {
    const nav = $("#deck-tabs");
    if (!nav || !state) return;
    const active = currentDeck();
    let html = state.decks
      .map((deck) => {
        const isActive = active && deck.id === active.id;
        const counts = deckCounts(deck);
        return `<button type="button" class="deck-tab${isActive ? " is-active" : ""}" data-deck-id="${escapeHtml(deck.id)}" aria-current="${isActive ? "true" : "false"}">
          <span class="deck-tab-name">${escapeHtml(deck.name)}</span>
          <span class="deck-tab-meta">${escapeHtml(countLabel(counts.pads, counts.faders, counts))}</span>
        </button>`;
      })
      .join("");

    if (!layoutLocked) {
      html += `<button type="button" class="deck-tab deck-tab-add" id="new-layout-btn">
        <span class="deck-tab-plus" aria-hidden="true">+</span>
        <span class="deck-tab-name">New layout</span>
      </button>`;
    }
    nav.innerHTML = html;

    const activeTab = $(".deck-tab.is-active", nav);
    if (activeTab) {
      const left = activeTab.offsetLeft - nav.offsetLeft;
      if (left < nav.scrollLeft) nav.scrollLeft = left;
      else if (left + activeTab.offsetWidth > nav.scrollLeft + nav.clientWidth) {
        nav.scrollLeft = left + activeTab.offsetWidth - nav.clientWidth;
      }
    }
  }

  function renderPad(control, index, deckId, active, pulse, channel, protocol) {
    const accent = controlAccent(control, padAccent(index));
    const size = controlSize(control);
    const isOsc = protocol === "osc";
    const oscNumber = index + 1;
    const meta = isOsc
      ? `<span>CUE ${String(oscNumber).padStart(2, "0")}</span><span>OSC</span>`
      : `<span>NOTE ${String(control.midi).padStart(3, "0")}</span><span>CH ${String(channel).padStart(2, "0")}</span>`;
    const aria = isOsc
      ? `${escapeHtml(control.label)}. OSC address /voidctrl/cue/${oscNumber}.${active ? " Active." : ""}`
      : `${escapeHtml(control.label)}. MIDI note ${control.midi}.${active ? " Active." : ""}`;
    return `<button type="button" class="pad${active ? " is-active" : ""}${pulse ? " is-pulsing" : ""}" data-pad-id="${escapeHtml(control.id)}" data-deck-id="${escapeHtml(deckId)}" data-pad-index="${index}" data-size="${size}"${accentFillAttr(control)} style="--accent:${accent};${accentFillStyle(control)}${sizeStyle(control)}" aria-pressed="${active}" aria-label="${aria}">
      <span class="pad-top">
        <span class="pad-number mono">${String(index + 1).padStart(2, "0")}</span>
        <span class="pad-led" aria-hidden="true"></span>
      </span>
      <span class="pad-label">${escapeHtml(control.label)}</span>
      <span class="pad-meta mono">${meta}</span>
    </button>`;
  }

  function renderFader(control, index, deckId, channel, offline, protocol) {
    const isKnob = control.type === "knob";
    const size = controlSize(control);
    const value = clamp(Math.round(Number(control.value) || 0), 0, 127);
    const percent = (value / 127) * 100;
    const shown = Math.round(percent);
    const locked = control.locked === true;
    const isOsc = protocol === "osc";
    const oscNumber = index + 1;
    const meta = isOsc
      ? `${isKnob ? "KNOB" : "FADER"} ${String(oscNumber).padStart(2, "0")} · FLOAT`
      : `CC ${String(control.midi).padStart(2, "0")} · CH ${String(channel).padStart(2, "0")}`;
    const aria = isOsc
      ? `${escapeHtml(control.label)}. ${isKnob ? "Knob" : "Slider"} ${oscNumber}.${locked ? " Locked." : ""}`
      : `${escapeHtml(control.label)}. MIDI CC ${control.midi}.${locked ? " Locked." : ""}`;
    return `<div class="${isKnob ? "knob" : "fader"}${locked ? " is-locked" : ""}" data-fader-id="${escapeHtml(control.id)}" data-control-id="${escapeHtml(control.id)}" data-deck-id="${escapeHtml(deckId)}" data-value="${value}" data-size="${size}"${accentFillAttr(control)} style="--accent:${controlAccent(control, faderAccent(index))};${accentFillStyle(control)}--pos:${percent}%;--angle:${Math.round(percent * 2.7 - 135)}deg;--sweep:${percent * 2.7}deg;${sizeStyle(control)}" role="slider" tabindex="${offline ? "-1" : "0"}" aria-label="${aria}" aria-orientation="vertical" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${shown}" aria-valuetext="${shown} percent" aria-disabled="${offline}">
      <div class="fader-readout mono"><span class="fader-value">${String(shown).padStart(3, "0")}</span><span class="fader-max">%</span></div>
      ${
        locked
          ? `<button type="button" class="fader-lock" data-fader-lock="${escapeHtml(control.id)}" data-deck-id="${escapeHtml(deckId)}" aria-label="Unlock ${escapeHtml(control.label)}" title="Locked at its value. Tap to unlock."><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg></button>`
          : ""
      }
      ${
        isKnob
          ? `<div class="knob-hit" data-fader-hit>
        <span class="knob-dial" aria-hidden="true"><span class="knob-ring"></span><span class="knob-pointer"></span></span>
      </div>`
          : `<div class="fader-hit" data-fader-hit>
        <div class="fader-track" aria-hidden="true">
          <div class="fader-fill"></div>
          <div class="fader-thumb"></div>
        </div>
      </div>`
      }
      <div class="fader-name">${escapeHtml(control.label)}</div>
      <div class="fader-meta mono">${meta}</div>
    </div>`;
  }

  function renderToggle(control, index, deckId, channel, offline, protocol) {
    const size = controlSize(control);
    const on = Number(control.value) >= 64;
    const isOsc = protocol === "osc";
    const oscNumber = index + 1;
    const meta = isOsc
      ? `TOGGLE ${String(oscNumber).padStart(2, "0")} · OSC`
      : `NOTE ${String(control.midi).padStart(3, "0")} · CH ${String(channel).padStart(2, "0")}`;
    const aria = `${escapeHtml(control.label)}. ${isOsc ? `OSC toggle ${oscNumber}` : `MIDI note ${control.midi}`}. ${on ? "On" : "Off"}.`;
    return `<button type="button" class="toggle${on ? " is-on" : ""}" data-toggle-id="${escapeHtml(control.id)}" data-control-id="${escapeHtml(control.id)}" data-deck-id="${escapeHtml(deckId)}" data-size="${size}"${accentFillAttr(control)} style="--accent:${controlAccent(control, padAccent(index))};${accentFillStyle(control)}${sizeStyle(control)}" role="switch" aria-checked="${on}" aria-label="${aria}" aria-disabled="${offline}">
      <span class="toggle-copy">
        <span class="toggle-label">${escapeHtml(control.label)}</span>
        <span class="toggle-meta mono">${meta}</span>
      </span>
      <span class="toggle-track" aria-hidden="true"><span class="toggle-thumb"></span></span>
      <span class="toggle-state mono">${on ? "ON" : "OFF"}</span>
    </button>`;
  }

  function renderXY(control, index, deckId, protocol) {
    const size = controlSize(control);
    const x = clamp(Math.round(Number(control.value) || 0), 0, 127);
    const y = clamp(Math.round(Number(control.value2 ?? 64) || 0), 0, 127);
    const isOsc = protocol === "osc";
    const oscNumber = index + 1;
    const px = (x / 127) * 100;
    const py = (y / 127) * 100;
    const shownX = Math.round((x / 127) * 100);
    const shownY = Math.round((y / 127) * 100);
    const meta = isOsc ? `XY ${String(oscNumber).padStart(2, "0")} · DRAG TO MOVE` : "OSC ONLY · SWITCH TO OSC";
    const aria = `${escapeHtml(control.label)}. XY pad ${oscNumber}. X ${shownX} percent, Y ${shownY} percent.`;
    return `<div class="xy${isOsc ? "" : " is-disabled"}" data-xy-id="${escapeHtml(control.id)}" data-control-id="${escapeHtml(control.id)}" data-deck-id="${escapeHtml(deckId)}" data-x="${x}" data-y="${y}" data-size="${size}"${accentFillAttr(control)} style="--accent:${controlAccent(control, padAccent(index))};${accentFillStyle(control)}${sizeStyle(control)}" role="slider" tabindex="${isOsc ? "0" : "-1"}" aria-label="${aria}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${shownX}" aria-disabled="${!isOsc}">
      <div class="xy-head">
        <span class="xy-label">${escapeHtml(control.label)}</span>
        <span class="xy-readout mono"><span class="xy-x">${String(shownX).padStart(3, "0")}</span>·<span class="xy-y">${String(shownY).padStart(3, "0")}</span></span>
      </div>
      <div class="xy-pad" data-xy-hit>
        <span class="xy-lines" aria-hidden="true"></span>
        <span class="xy-dot" style="left:${px}%;bottom:${py}%" aria-hidden="true"></span>
      </div>
      <div class="fader-meta mono">${meta}</div>
    </div>`;
  }

  function renderColor(control, index, deckId, protocol) {
    const size = controlSize(control);
    const rgb = controlRgb(control);
    const hex = rgbToHex(rgb);
    const isOsc = protocol === "osc";
    const oscNumber = index + 1;
    const mode = control.colorMode === "hsv" ? "HSV" : "RGB";
    const meta = isOsc
      ? `COLOUR ${String(oscNumber).padStart(2, "0")} · ${mode}`
      : `COLOUR ${String(oscNumber).padStart(2, "0")} · OSC ONLY`;
    return `<button type="button" class="color-control${isOsc ? "" : " is-disabled"}" data-color-id="${escapeHtml(control.id)}" data-control-id="${escapeHtml(control.id)}" data-deck-id="${escapeHtml(deckId)}" data-r="${rgb[0]}" data-g="${rgb[1]}" data-b="${rgb[2]}" data-size="${size}"${accentFillAttr(control)} style="--accent:${controlAccent(control, "#b388ff")};${accentFillStyle(control)}--swatch:rgb(${rgb[0]},${rgb[1]},${rgb[2]});${sizeStyle(control)}" aria-label="${escapeHtml(control.label)}. Colour ${hex}." aria-disabled="${!isOsc}"${isOsc ? "" : " disabled"}>
      <span class="color-swatch" aria-hidden="true"></span>
      <span class="color-info">
        <span class="color-label">${escapeHtml(control.label)}</span>
        <span class="color-hex mono">${hex}</span>
        <span class="fader-meta mono">${meta}</span>
      </span>
    </button>`;
  }

  function renderDeck() {
    const deck = currentDeck();
    if (!deck) return;

    const pads = deck.controls.filter((control) => control.type === "pad");
    const faders = deck.controls.filter((control) => control.type === "fader");
    const knobs = deck.controls.filter((control) => control.type === "knob");
    const xys = deck.controls.filter((control) => control.type === "xy");
    const toggles = deck.controls.filter((control) => control.type === "toggle");
    const colors = deck.controls.filter((control) => control.type === "color");
    const counts = deckCounts(deck);
    const channel = state.midi.channel;
    const protocol = currentProtocol();
    const offline = protocol === "midi" && !state.midi.connected;
    const activePadId = state.activePads?.[deck.id] || null;

    document.title = `${deck.name} · VoidCTRL`;
    $("#stage-eyebrow").textContent = `Layout · ${countLabel(counts.pads, counts.faders, counts)}`;
    $("#deck-title").textContent = deck.name;

    const gridCols = padColumnCount(pads.length);
    const deckPadIds = new Set(pads.map((control) => control.id));
    const deckControlMap = new Map(deck.controls.map((control) => [control.id, control]));
    const deckScenes = (state.scenes || []).filter(
      (scene) =>
        (Array.isArray(scene.padIds) && scene.padIds.some((id) => deckPadIds.has(id))) ||
        (scene.sliders || []).some((item) => item.deckId === deck.id && deckControlMap.has(item.controlId)),
    );
    const hasScene = deckScenes.length > 0;

    const sections = [];
    if (counts.pads > 0) {
      const last = state.lastTrigger;
      const freshPulse = Boolean(last && last.deckId === deck.id && Date.now() - last.at < 360);
      const sceneBar = hasScene
        ? `<div class="scene-bar${deckScenes.length > 1 ? " is-multi" : ""}">
          ${deckScenes
            .map((scene) => {
              const labels = [
                ...scene.padIds.map((id) => findPadInfo(id)?.control.label).filter(Boolean),
                ...(scene.sliders || [])
                  .filter((item) => item.deckId === deck.id)
                  .map((item) => {
                    const control = deckControlMap.get(item.controlId);
                    return control ? `${control.label} ${Math.round((item.value / 127) * 100)}%` : null;
                  })
                  .filter(Boolean),
              ];
              const shown =
                labels.length > 4
                  ? `${labels.slice(0, 4).join(" \u00b7 ")} +${labels.length - 4}`
                  : labels.join(" \u00b7 ");
              return `<button type="button" class="scene-btn" data-scene-id="${escapeHtml(scene.id)}" aria-label="Fire ${escapeHtml(scene.name)}. Sends ${escapeHtml(labels.join(", "))}.">
            <span class="scene-glyph" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l11-6.5a1 1 0 0 0 0-1.72l-11-6.5A1 1 0 0 0 8 5.5z"/></svg></span>
            <span class="scene-copy">
              <strong>${escapeHtml(scene.name)}</strong>
              <span>${escapeHtml(shown)}</span>
            </span>
            <span class="scene-meta mono">${String(labels.length).padStart(2, "0")} CUES</span>
          </button>`;
            })
            .join("")}
        </div>`
        : "";
      sections.push(`<section class="control-section" aria-label="Pads">
        <div class="section-head">
          <span class="section-label">Pads</span>
          <span class="section-meta mono">${protocol === "osc" ? `OSC · PORT ${state.osc.port}` : `NOTE · CH ${String(channel).padStart(2, "0")}`}</span>
        </div>
        ${sceneBar}
        <div class="pad-grid${pads.length > 12 ? " is-dense" : ""}" data-count="${pads.length}" style="--pad-cols:${gridCols}">
          ${pads
            .map((control, index) =>
              renderPad(
                control,
                index,
                deck.id,
                control.id === activePadId,
                freshPulse && last && last.controlId === control.id,
                channel,
                protocol,
              ),
            )
            .join("")}
        </div>
      </section>`);
    }

    const oscMeta = protocol === "osc" ? `OSC · PORT ${state.osc.port}` : "";

    if (toggles.length > 0) {
      sections.push(`<section class="control-section" aria-label="Toggles">
        <div class="section-head">
          <span class="section-label">Toggles</span>
          <span class="section-meta mono">${offline ? "CONNECT MIDI TO USE" : protocol === "osc" ? oscMeta : `NOTE · CH ${String(channel).padStart(2, "0")}`}</span>
        </div>
        <div class="toggle-grid${offline ? " is-offline" : ""}" data-count="${toggles.length}">
          ${toggles.map((control, index) => renderToggle(control, index, deck.id, channel, offline, protocol)).join("")}
        </div>
      </section>`);
    }

    if (xys.length > 0) {
      sections.push(`<section class="control-section" aria-label="XY pads">
        <div class="section-head">
          <span class="section-label">XY pads</span>
          <span class="section-meta mono">${protocol === "osc" ? oscMeta : "OSC ONLY · SWITCH OUTPUT TO OSC"}</span>
        </div>
        <div class="xy-grid" data-count="${xys.length}">
          ${xys.map((control, index) => renderXY(control, index, deck.id, protocol)).join("")}
        </div>
      </section>`);
    }

    if (faders.length > 0) {
      sections.push(`<section class="control-section" aria-label="Sliders">
        <div class="section-head">
          <span class="section-label">Sliders</span>
          <span class="section-meta mono">${offline ? "CONNECT MIDI TO USE" : protocol === "osc" ? oscMeta : `CC · CH ${String(channel).padStart(2, "0")}`}</span>
        </div>
        <div class="fader-grid${offline ? " is-offline" : ""}" data-count="${faders.length}">
          ${faders.map((control, index) => renderFader(control, index, deck.id, channel, offline, protocol)).join("")}
        </div>
      </section>`);
    }

    if (knobs.length > 0) {
      sections.push(`<section class="control-section" aria-label="Knobs">
        <div class="section-head">
          <span class="section-label">Knobs</span>
          <span class="section-meta mono">${offline ? "CONNECT MIDI TO USE" : protocol === "osc" ? oscMeta : `CC · CH ${String(channel).padStart(2, "0")}`}</span>
        </div>
        <div class="knob-grid${offline ? " is-offline" : ""}" data-count="${knobs.length}">
          ${knobs.map((control, index) => renderFader(control, index, deck.id, channel, offline, protocol)).join("")}
        </div>
      </section>`);
    }

    if (colors.length > 0) {
      sections.push(`<section class="control-section" aria-label="Colours">
        <div class="section-head">
          <span class="section-label">Colours</span>
          <span class="section-meta mono">${protocol === "osc" ? oscMeta : "OSC ONLY · SWITCH OUTPUT TO OSC"}</span>
        </div>
        <div class="color-grid" data-count="${colors.length}">
          ${colors.map((control, index) => renderColor(control, index, deck.id, protocol)).join("")}
        </div>
      </section>`);
    }

    $("#stage-controls").innerHTML = sections.join("");
    decorateStageControls();
    // Row heights can settle after fonts and final layout; re-check free tile positions once more.
    scheduleRedecorate();
    renderMasterBar();
    const keyHint = $("#keyhint-pads");
    if (keyHint) keyHint.hidden = !(isLocal && !STANDALONE && counts.pads > 0);
    renderStageTools();
  }

  function controlRefFromElement(el) {
    const deckId = el?.dataset?.deckId;
    const controlId =
      el?.dataset?.controlId ||
      el?.dataset?.padId ||
      el?.dataset?.faderId ||
      el?.dataset?.xyId ||
      el?.dataset?.toggleId ||
      el?.dataset?.colorId;
    return deckId && controlId ? { deckId, controlId } : null;
  }

  const FREE_STEP = 4;
  const observedHolders = new WeakSet();
  let redecorateQueued = false;

  function snapFree(value) {
    return Math.round(value / FREE_STEP) * FREE_STEP;
  }

  function scheduleRedecorate() {
    if (redecorateQueued) return;
    redecorateQueued = true;
    requestAnimationFrame(() => {
      redecorateQueued = false;
      if (state) decorateStageControls();
    });
  }

  function observeHolder(holder) {
    if (!holder || observedHolders.has(holder) || typeof ResizeObserver !== "function") return;
    observedHolders.add(holder);
    const observer = new ResizeObserver(() => scheduleRedecorate());
    observer.observe(holder);
  }

  function updateCustomSpan(el, control) {
    const holder = el.parentElement;
    if (!holder) return;
    const isFree = Boolean(
      control && control.size === "custom" && Number.isFinite(Number(control.x)) && Number.isFinite(Number(control.y)),
    );
    if (el.dataset.size !== "custom" || isFree) {
      el.style.removeProperty("grid-column");
      return;
    }
    const customW = parseFloat(el.style.getPropertyValue("--custom-w"));
    const target = Number.isFinite(customW) ? customW : 160;
    const style = getComputedStyle(holder);
    const tmpl = style.gridTemplateColumns;
    const tracks = tmpl && tmpl !== "none" ? tmpl.split(" ").filter(Boolean) : [];
    const cols = tracks.length;
    const colW = tracks.length ? parseFloat(tracks[0]) : 0;
    const gap = parseFloat(style.columnGap) || 0;
    if (cols <= 1 || !Number.isFinite(colW) || colW <= 0) {
      el.style.removeProperty("grid-column");
      return;
    }
    const span = clamp(Math.ceil((Math.min(target, holder.clientWidth) + gap) / (colW + gap)), 1, cols);
    if (span > 1) el.style.gridColumn = `span ${span}`;
    else el.style.removeProperty("grid-column");
  }

  function tileLabel(el) {
    const ref = controlRefFromElement(el);
    const control = ref ? state?.decks.find((d) => d.id === ref.deckId)?.controls.find((c) => c.id === ref.controlId) : null;
    return control?.label || "A tile";
  }

  function tileLayoutBox(holder, tile) {
    const baseLeft = holder.getBoundingClientRect().left;
    const baseTop = holder.getBoundingClientRect().top;
    let x = tile.offsetLeft;
    let y = tile.offsetTop;
    if (tile.dataset.free === "1") {
      const fx = parseFloat(tile.style.getPropertyValue("--free-x"));
      const fy = parseFloat(tile.style.getPropertyValue("--free-y"));
      if (Number.isFinite(fx)) x = fx;
      if (Number.isFinite(fy)) y = fy;
    }
    return {
      left: baseLeft + x,
      top: baseTop + y,
      right: baseLeft + x + tile.offsetWidth,
      bottom: baseTop + y + tile.offsetHeight,
    };
  }

  function findTileOverlaps(holder) {
    const tiles = Array.from(holder.children).filter(
      (child) => !child.classList.contains("arrange-placeholder") && controlRefFromElement(child),
    );
    const pairs = [];
    for (let i = 0; i < tiles.length; i++) {
      const a = tiles[i];
      if (a.dataset.free !== "1") continue;
      const ra = tileLayoutBox(holder, a);
      for (let j = 0; j < tiles.length; j++) {
        if (i === j) continue;
        const b = tiles[j];
        if (b.dataset.free === "1" && j < i) continue;
        const rb = tileLayoutBox(holder, b);
        const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (ox > 2 && oy > 2) pairs.push([a, b]);
      }
    }
    return pairs;
  }

  function collectObstacleBoxes(holder, ignoreEl, placedFree = null) {
    const baseLeft = holder.getBoundingClientRect().left;
    const baseTop = holder.getBoundingClientRect().top;
    const boxes = [];
    for (const child of holder.children) {
      if (child === ignoreEl || child.classList.contains("arrange-placeholder") || child.classList.contains("is-floating")) continue;
      if (!controlRefFromElement(child)) continue;
      if (child.dataset.free === "1") {
        if (placedFree) continue;
        const fx = parseFloat(child.style.getPropertyValue("--free-x"));
        const fy = parseFloat(child.style.getPropertyValue("--free-y"));
        const bx = Number.isFinite(fx) ? fx : child.offsetLeft;
        const by = Number.isFinite(fy) ? fy : child.offsetTop;
        boxes.push({
          left: baseLeft + bx,
          top: baseTop + by,
          right: baseLeft + bx + child.offsetWidth,
          bottom: baseTop + by + child.offsetHeight,
        });
      } else {
        boxes.push({
          left: baseLeft + child.offsetLeft,
          top: baseTop + child.offsetTop,
          right: baseLeft + child.offsetLeft + child.offsetWidth,
          bottom: baseTop + child.offsetTop + child.offsetHeight,
        });
      }
    }
    if (placedFree) for (const box of placedFree) boxes.push(box);
    return boxes;
  }

  /*
   * Find the nearest snap slot near the wanted position that does not cover
   * another tile. Tiles never land on top of each other.
   */
  function resolveClearPosition(holder, ignoreEl, width, height, desiredX, desiredY, placedFree = null) {
    const baseLeft = holder.getBoundingClientRect().left;
    const baseTop = holder.getBoundingClientRect().top;
    const maxX = Math.max(0, Math.floor((holder.clientWidth - width) / FREE_STEP) * FREE_STEP);
    const x0 = clamp(snapFree(desiredX), 0, maxX);
    const y0 = Math.max(0, snapFree(desiredY));
    const obstacles = collectObstacleBoxes(holder, ignoreEl, placedFree).map((o) => ({
      left: o.left - baseLeft,
      top: o.top - baseTop,
      right: o.right - baseLeft,
      bottom: o.bottom - baseTop,
    }));
    const fits = (cx, cy) => {
      for (const o of obstacles) {
        if (cx < o.right - 1 && cx + width > o.left + 1 && cy < o.bottom - 1 && cy + height > o.top + 1) return false;
      }
      return true;
    };
    if (fits(x0, y0)) return { x: x0, y: y0, adjusted: false, failed: false };
    for (let cy = y0; cy <= 4000; cy += FREE_STEP) {
      const candidates = [x0];
      for (const o of obstacles) {
        if (!(cy < o.bottom - 1 && cy + height > o.top + 1)) continue;
        const leftX = Math.floor((o.left + 1 - width) / FREE_STEP) * FREE_STEP;
        const rightX = Math.ceil((o.right - 1) / FREE_STEP) * FREE_STEP;
        if (leftX >= 0 && leftX <= maxX) candidates.push(leftX);
        if (rightX >= 0 && rightX <= maxX) candidates.push(rightX);
      }
      candidates.sort((a, b) => Math.abs(a - x0) - Math.abs(b - x0));
      for (const cx of candidates) {
        if (fits(cx, cy)) return { x: cx, y: cy, adjusted: true, failed: false };
      }
    }
    return { x: x0, y: y0, adjusted: false, failed: true };
  }

  function applyFreePlacement(el, control, placedFree = null) {
    const holder = el.parentElement;
    if (!holder) return null;
    if (controlSize(control) === "custom" && Number.isFinite(Number(control.x)) && Number.isFinite(Number(control.y))) {
      const [w, h] = controlCustomSize(control);
      const width = Math.min(w, holder.clientWidth || w);
      const height = h;
      const res = resolveClearPosition(holder, el, width, height, Number(control.x), Number(control.y), placedFree);
      el.dataset.free = "1";
      el.style.setProperty("--free-x", `${res.x}px`);
      el.style.setProperty("--free-y", `${res.y}px`);
      if (res.adjusted) el.dataset.adjusted = "1";
      else delete el.dataset.adjusted;
      if (placedFree) {
        const baseLeft = holder.getBoundingClientRect().left;
        const baseTop = holder.getBoundingClientRect().top;
        placedFree.push({
          left: baseLeft + res.x,
          top: baseTop + res.y,
          right: baseLeft + res.x + width,
          bottom: baseTop + res.y + height,
        });
      }
      return res.adjusted ? { adjusted: true, label: control.label || "A tile" } : null;
    }
    delete el.dataset.free;
    delete el.dataset.adjusted;
    el.style.removeProperty("--free-x");
    el.style.removeProperty("--free-y");
    return null;
  }

  function refreshGroupFreeHeight(holder) {
    if (!holder) return;
    let bottom = 0;
    let hasFree = false;
    for (const child of holder.children) {
      if (child.classList.contains("arrange-placeholder") || child.classList.contains("is-floating")) continue;
      if (child.dataset?.free === "1") {
        hasFree = true;
        const top = parseFloat(child.style.getPropertyValue("--free-y")) || 0;
        bottom = Math.max(bottom, top + child.offsetHeight);
      } else {
        bottom = Math.max(bottom, child.offsetTop + child.offsetHeight);
      }
    }
    if (hasFree) holder.style.minHeight = `${bottom + 16}px`;
    else holder.style.removeProperty("min-height");
    holder.classList.toggle("has-free", hasFree);
  }

  function decorateStageControls() {
    const selector =
      "#stage-controls .pad, #stage-controls .fader, #stage-controls .knob, #stage-controls .xy, #stage-controls .toggle, #stage-controls .color-control";
    const entries = [];
    const holders = new Set();
    for (const el of $$(selector)) {
      if (!$("[data-resize-handle]", el)) {
        el.insertAdjacentHTML(
          "beforeend",
          '<span class="arrange-handle" data-resize-handle aria-hidden="true" title="Drag to resize"></span>',
        );
      }
      if (!$("[data-arrange-add]", el)) {
        el.insertAdjacentHTML(
          "beforeend",
          '<span class="arrange-add" data-arrange-add aria-hidden="true" title="Add one more like this">+</span>',
        );
      }
      const ref = controlRefFromElement(el);
      const control = ref ? state?.decks.find((d) => d.id === ref.deckId)?.controls.find((c) => c.id === ref.controlId) : null;
      if (control && el.parentElement) {
        updateCustomSpan(el, control);
        entries.push({ el, control, holder: el.parentElement });
        holders.add(el.parentElement);
      }
    }
    for (const holder of holders) observeHolder(holder);
    const placed = new Map();
    for (const holder of holders) placed.set(holder, []);
    const adjustedLabels = [];
    for (const { el, control, holder } of entries) {
      const result = applyFreePlacement(el, control, placed.get(holder));
      if (result?.adjusted) adjustedLabels.push(result.label);
    }
    for (const holder of holders) refreshGroupFreeHeight(holder);
    for (const el of $$("#stage-controls [data-overlap='1']")) delete el.dataset.overlap;
    const clashes = [];
    for (const holder of holders) {
      for (const [a, b] of findTileOverlaps(holder)) {
        a.dataset.overlap = "1";
        b.dataset.overlap = "1";
        clashes.push([tileLabel(a), tileLabel(b)]);
      }
    }
    const key = clashes
      .map((pair) => pair.join("|"))
      .sort()
      .join(";");
    lastOverlapKey = key;
    clearTimeout(overlapToastTimer);
    /* Layout can settle one frame later. Warn only if the overlap is still there. */
    if (key && isLocal && state) {
      const [a, b] = clashes[0];
      overlapToastTimer = window.setTimeout(() => {
        if (!document.querySelector("#stage-controls [data-overlap='1']")) return;
        toast(`"${a}" overlaps "${b}". Move it or right-click it and choose Reset position.`, "error", "overlap-warning", 4200);
      }, 220);
    }
    const adjustKey = adjustedLabels.slice().sort().join("|");
    if (adjustKey !== lastAdjustedKey) {
      lastAdjustedKey = adjustKey;
      if (adjustKey && isLocal && state && arrangeMode && performance.now() - lastPlacementActionAt < 2500) {
        toast(`"${adjustedLabels[0]}" moved to a clear spot so it does not cover another tile.`, "info", "overlap-move", 3600);
      }
    }
  }

  function renderStageTools() {
    const btn = $("#arrange-btn");
    if (!btn) return;
    const show = Boolean(state) && !layoutLocked;
    btn.hidden = !show;
    btn.classList.toggle("is-active", arrangeMode && !layoutLocked);
    btn.setAttribute("aria-pressed", String(arrangeMode && !layoutLocked));
    btn.textContent = arrangeMode ? "Done" : "Arrange";
    document.body.classList.toggle("is-arranging", arrangeMode && !layoutLocked);
  }

  function renderLockUi() {
    if (layoutLocked) arrangeMode = false;
    const locked = layoutLocked;
    document.body.classList.toggle("is-locked", locked);
    const btn = $("#lock-btn");
    if (btn) {
      btn.classList.toggle("is-active", locked);
      btn.setAttribute("aria-pressed", String(locked));
      const label = $("[data-lock-label]", btn);
      if (label) label.textContent = locked ? "Locked" : "Lock";
      btn.title = locked ? "Layout is locked. Click to unlock editing." : "Lock the layout for a show.";
    }
    renderStageTools();
  }

  function renderMasterBar() {
    const bar = $("#master-bar");
    if (!bar || !state) return;
    const protocol = currentProtocol();
    const channel = state.midi.channel;
    const offline = protocol === "midi" && !state.midi.connected;
    const items = [];
    for (const deck of state.decks) {
      const counters = {};
      for (const control of deck.controls) {
        const index = counters[control.type] || 0;
        counters[control.type] = index + 1;
        if (!control.pinned) continue;
        if (control.type === "pad") {
          const active = state.activePads?.[deck.id] === control.id;
          items.push(renderPad(control, index, deck.id, active, false, channel, protocol));
        } else if (control.type === "fader" || control.type === "knob") {
          items.push(renderFader(control, index, deck.id, channel, offline, protocol));
        } else if (control.type === "toggle") {
          items.push(renderToggle(control, index, deck.id, channel, offline, protocol));
        } else if (control.type === "xy") {
          items.push(renderXY(control, index, deck.id, protocol));
        } else if (control.type === "color") {
          items.push(renderColor(control, index, deck.id, protocol));
        }
      }
    }
    bar.hidden = items.length === 0;
    const strip = $(".master-strip", bar);
    if (strip) {
      strip.innerHTML = items.join("");
      for (const el of $$(".pad, .fader, .knob, .xy, .toggle, .color-control", strip)) {
        el.classList.add("is-master");
      }
    }
  }

  function midiNoteHtml(midi) {
    if (!midi.supported) return "MIDI output is available in the Windows desktop app.";
    if (midi.connected) {
      return `Sending to <strong>${escapeHtml(midi.openPortName)}</strong> on channel ${midi.channel}.`;
    }
    if (midi.error) return `<span class="danger-text">${escapeHtml(midi.error)}</span>`;
    if (midi.selectedPortName) {
      return `<span class="danger-text">Port "${escapeHtml(midi.selectedPortName)}" is not available. Open it in loopMIDI or choose another port.</span>`;
    }
    if (!midi.loopbackAvailable) {
      return `No loopback MIDI port found. Install <a href="https://www.tobias-erichsen.de/software/loopmidi.html" target="_blank" rel="noopener">loopMIDI</a>, create a port named <strong>VoidCTRL</strong>, then press refresh.`;
    }
    return "Choose a port to start sending MIDI.";
  }

  function oscNoteHtml(osc) {
    if (STANDALONE) {
      if (!(osc?.host || "").trim()) {
        return "Enter the IP address of your PC in Setup. Example: 192.168.1.20.";
      }
      if (osc?.error) return `<span class="danger-text">${escapeHtml(osc.error)}</span>`;
      const target = currentTarget();
      const port = osc?.port || defaultOscPort(target);
      const where =
        target === "resolume"
          ? `In Resolume, open Preferences → OSC and check the OSC Input port. The default is <strong>${defaultOscPort("resolume")}</strong>.`
          : target === "madmapper"
            ? "In MadMapper, open Tools → Control List, choose OSC, then click Learn."
            : "Turn on OSC input in your software.";
      return `Sending OSC to <strong>${escapeHtml(osc.host)}:${port}</strong>. ${where}`;
    }
    if (osc?.error) return `<span class="danger-text">${escapeHtml(osc.error)}</span>`;
    const target = currentTarget();
    const port = osc?.port || defaultOscPort(target);
    const where =
      target === "resolume"
        ? `In Resolume, open Preferences → OSC and check the OSC Input port. The default is <strong>${defaultOscPort("resolume")}</strong>.`
        : target === "madmapper"
          ? "In MadMapper, open Tools → Control List, choose OSC, then click Learn."
          : "Turn on OSC input in your software.";
    return `Sending OSC to <strong>${escapeHtml(osc?.host || "127.0.0.1")}:${port}</strong>. ${where}`;
  }

  function renderSidebar() {
    if (!state) return;
    const midi = state.midi;
    const protocol = currentProtocol();

    const badge = $("#midi-badge");
    let badgeState = "idle";
    let badgeText = "Not connected";
    if (protocol === "osc") {
      if (STANDALONE && !(state.osc?.host || "").trim()) {
        badgeState = "warn";
        badgeText = "Set host";
      } else if (state.osc?.error) {
        badgeState = "error";
        badgeText = "OSC error";
      } else {
        badgeState = "live";
        badgeText = "OSC ready";
      }
    } else if (!midi.supported) {
      badgeState = "error";
      badgeText = "Unavailable";
    } else if (midi.connected) {
      badgeState = "live";
      badgeText = "Live";
    } else if (!midi.loopbackAvailable) {
      badgeState = "warn";
      badgeText = "Setup needed";
    } else {
      badgeState = "error";
      badgeText = "Offline";
    }
    badge.dataset.state = badgeState;
    badge.textContent = badgeText;

    const target = currentTarget();
    const targetSwitch = $("#target-switch");
    if (targetSwitch) {
      for (const button of $$(".target-btn", targetSwitch)) {
        const active = button.dataset.target === target;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-pressed", String(active));
      }
    }
    const targetHint = $("#target-hint");
    if (targetHint) targetHint.textContent = targetHintText(target, protocol);

    const protocolSwitch = $("#protocol-switch");
    if (protocolSwitch) {
      for (const button of $$(".target-btn", protocolSwitch)) {
        const active = button.dataset.protocol === protocol;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-pressed", String(active));
      }
    }
    const midiSettings = $("#midi-settings");
    const oscSettings = $("#osc-settings");
    if (midiSettings) midiSettings.hidden = protocol === "osc";
    if (oscSettings) oscSettings.hidden = protocol !== "osc";
    const oscHost = $("#osc-host");
    if (oscHost) {
      oscHost.value = STANDALONE ? state.osc?.host || "" : state.osc?.host || "127.0.0.1";
      oscHost.placeholder = STANDALONE ? "192.168.1.20" : "127.0.0.1";
    }
    const oscPort = $("#osc-port");
    if (oscPort) {
      oscPort.value = String(state.osc?.port || defaultOscPort(target));
      oscPort.placeholder = String(defaultOscPort(target));
    }

    const portSelect = $("#port-select");
    const ports = midi.ports || [];
    const selected = midi.selectedPortName || "";
    let options = `<option value="">${escapeHtml(midi.autoPortName ? `Auto — ${midi.autoPortName}` : "Auto — find loopMIDI port")}</option>`;
    if (selected && !ports.some((port) => port.name === selected)) {
      options += `<option value="${escapeHtml(selected)}" selected>${escapeHtml(selected)} (not found)</option>`;
    }
    options += ports
      .map(
        (port) =>
          `<option value="${escapeHtml(port.name)}"${port.name === selected ? " selected" : ""}>${escapeHtml(port.name)}</option>`,
      )
      .join("");
    portSelect.innerHTML = options;
    portSelect.value = selected;
    portSelect.disabled = !midi.supported;

    const channelSelect = $("#channel-select");
    channelSelect.innerHTML = Array.from(
      { length: 16 },
      (_, index) => `<option value="${index + 1}">Channel ${index + 1}</option>`,
    ).join("");
    channelSelect.value = String(midi.channel);
    channelSelect.disabled = !midi.supported;

    $("#midi-note").innerHTML = midiNoteHtml(midi);
    const oscNote = $("#osc-note");
    if (oscNote) oscNote.innerHTML = oscNoteHtml(state.osc);
    renderPairCard();
  }

  function renderPairCard() {
    if (!state) return;
    const content = $("#pair-content");
    const empty = $("#pair-empty");
    const urls = state.pairing?.urls || [];

    if (urls.length === 0) {
      content.hidden = true;
      empty.hidden = false;
      return;
    }
    content.hidden = false;
    empty.hidden = true;

    if (networkIndex < 0 || networkIndex >= urls.length) networkIndex = 0;
    const selected = urls[networkIndex];

    $("#qr-box").innerHTML = selected.qrSvg;
    $("#pair-url").textContent = selected.url.split("#")[0];
    $("#pair-code").textContent = state.pairing.code;
    const apkQr = $("#apk-qr-box");
    if (apkQr) apkQr.innerHTML = selected.apkQrSvg || "";
    const apkUrl = $("#apk-url");
    if (apkUrl) apkUrl.textContent = selected.apkUrl || "";

    const networkSelect = $("#network-select");
    if (urls.length > 1) {
      networkSelect.hidden = false;
      networkSelect.innerHTML = urls
        .map(
          (item, index) =>
            `<option value="${index}"${index === networkIndex ? " selected" : ""}>${escapeHtml(item.label)} — ${escapeHtml(item.address)}</option>`,
        )
        .join("");
      networkSelect.value = String(networkIndex);
    } else {
      networkSelect.hidden = true;
      networkSelect.innerHTML = "";
    }
  }

  function renderSetupSheet() {
    const body = $("#setup-body");
    if (!body || !state) return;

    const midi = state.midi;
    const protocol = currentProtocol();
    const remote = !isLocal;

    if (STANDALONE) {
      $("#setup-eyebrow").textContent = "Standalone";
      const target = currentTarget();
      const host = state.osc?.host || "";
      const port = state.osc?.port || defaultOscPort(target);
      const statusLine = !host.trim()
        ? "Enter the IP address of your PC (for example 192.168.1.20)."
        : state.osc?.error
          ? `<span class="danger-text">${escapeHtml(state.osc.error)}</span>`
          : `OSC to <strong>${escapeHtml(host)}:${port}</strong>`;
      let html = "";
      html += '<p class="setup-tip">Standalone mode. This phone sends OSC directly to MadMapper or Resolume on your PC. No desktop app is needed.</p>';
      html += '<span class="field-label">Target software</span>';
      html += `<div class="target-switch" id="setup-target-switch" role="group" aria-label="Target software">
        <button type="button" class="target-btn${target === "resolume" ? " is-active" : ""}" data-setup-target="resolume" aria-pressed="${target === "resolume"}">Resolume</button>
        <button type="button" class="target-btn${target === "madmapper" ? " is-active" : ""}" data-setup-target="madmapper" aria-pressed="${target === "madmapper"}">MadMapper</button>
        <button type="button" class="target-btn${target === "other" ? " is-active" : ""}" data-setup-target="other" aria-pressed="${target === "other"}">Other</button>
      </div>`;
      html += '<label class="field-label" for="setup-osc-host">PC IP address (OSC host)</label>';
      html += `<input id="setup-osc-host" class="text-input" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="192.168.1.20" value="${escapeHtml(host)}" />`;
      html += '<label class="field-label" for="setup-osc-port">OSC port</label>';
      html += `<input id="setup-osc-port" class="text-input" type="text" inputmode="numeric" autocomplete="off" placeholder="${defaultOscPort(target)}" value="${escapeHtml(port)}" />`;
      html += `<div class="setup-row"><span class="setup-label">Status</span><span>${statusLine}</span></div>`;
      html += '<button type="button" class="btn btn-primary btn-wide" id="setup-save-connection">Save connection</button>';
      html += '<button type="button" class="btn btn-ghost btn-wide" id="setup-switch-mode">Switch mode</button>';
      html += `<p class="setup-tip">${escapeHtml(targetHintText(target, protocol))}</p>`;
      html += '<p class="setup-tip">Keep this phone and your PC on the same Wi-Fi. Find the PC IP address in the VoidCTRL app on your PC, or in your Wi-Fi settings.</p>';
      body.innerHTML = html;
      return;
    }

    $("#setup-eyebrow").textContent = remote ? "Phone remote" : "Desktop host";

    let outputLine;
    if (protocol === "osc") {
      outputLine = state.osc?.error
        ? `<span class="danger-text">${escapeHtml(state.osc.error)}</span>`
        : `OSC to <strong>${escapeHtml(state.osc?.host || "127.0.0.1")}:${state.osc?.port || defaultOscPort()}</strong>`;
    } else if (midi.connected) {
      outputLine = `MIDI live on <strong>${escapeHtml(midi.openPortName)}</strong> · channel ${midi.channel}`;
    } else if (midi.error) {
      outputLine = `<span class="danger-text">${escapeHtml(midi.error)}</span>`;
    } else if (!midi.supported) {
      outputLine = "MIDI output needs the Windows desktop app.";
    } else if (!midi.loopbackAvailable) {
      outputLine = 'No loopback MIDI port found. Open loopMIDI and create a port named "VoidCTRL".';
    } else {
      outputLine = "No MIDI port is selected yet.";
    }

    const target = currentTarget();
    const targetLabel = TARGET_LABELS[target];
    let html = "";
    if (remote) {
      html += `<div class="setup-row"><span class="setup-label">Paired with</span><strong>${escapeHtml(state.hostname)}</strong></div>`;
      html += `<div class="setup-row"><span class="setup-label">Target software</span><strong>${escapeHtml(targetLabel)}</strong></div>`;
      html += `<div class="setup-row"><span class="setup-label">Output</span><span>${outputLine}</span></div>`;
      html += `<p class="setup-tip">${escapeHtml(targetHintText(target, protocol))}</p>`;
      html += `<p class="setup-tip"><a href="${downloadUrl("VoidCTRL-Android.apk")}" download>Download Android app (APK)</a></p>`;
      html += `<p class="setup-tip"><a href="${downloadUrl("VoidCTRL.exe")}" download>Download Windows app (EXE)</a></p>`;
      html += '<p class="setup-tip">Keep VoidCTRL open on the desktop. To change layouts, pad notes, or faders, use the desktop app.</p>';
    } else {
      html += `<div class="setup-row"><span class="setup-label">Target software</span><strong>${escapeHtml(targetLabel)}</strong></div>`;
      html += `<div class="setup-row"><span class="setup-label">Output</span><span>${outputLine}</span></div>`;
      html += `<p class="setup-tip">${escapeHtml(targetHintText(target, protocol))}</p>`;
      html += `<p class="setup-tip"><a href="${downloadUrl("VoidCTRL-Android.apk")}" download>Download Android app (APK)</a></p>`;
      html += `<p class="setup-tip"><a href="${downloadUrl("VoidCTRL.exe")}" download>Download Windows app (EXE)</a></p>`;
      html += `<p class="setup-tip">Widen this window, or open <strong>${escapeHtml(location.host)}</strong> on a larger screen, to change layouts and show the phone QR code.</p>`;
    }
    body.innerHTML = html;
  }

  function helpGuideHtml(target, protocol = "midi") {
    if (STANDALONE) {
      const listen =
        target === "resolume"
          ? "Open Resolume <strong>Preferences → OSC</strong> and turn on <strong>OSC Input</strong>. The default port is <strong>7000</strong>."
          : target === "madmapper"
            ? "Open MadMapper <strong>Preferences → OSC</strong> and check the <strong>OSC Input</strong> port. The default is <strong>8010</strong>."
            : "Turn on OSC input in your software.";
      const pads =
        target === "madmapper"
          ? "In MadMapper, open <strong>Tools → Control List</strong>, choose <strong>OSC</strong>, and click <strong>Learn</strong>. Right-click a Scene or Cue and choose <strong>Add Control → OSC</strong>. Then tap the matching pad in VoidCTRL."
          : target === "resolume"
            ? "In Resolume, open the <strong>Shortcuts</strong> panel and add an <strong>OSC</strong> shortcut. Then tap the matching pad in VoidCTRL."
            : "Start OSC learn for a cue or trigger, then tap the matching pad in VoidCTRL.";
      const faders =
        target === "madmapper"
          ? "Click <strong>Learn</strong>, click a parameter such as opacity or strobe speed, then drag the matching fader in VoidCTRL."
          : "Start OSC learn for a slider parameter, then drag the matching fader in VoidCTRL.";
      return `<ol class="steps">
        <li>
          <h3>Use the same Wi-Fi</h3>
          <p>Connect this phone and your PC to the same Wi-Fi network. No desktop app is needed.</p>
        </li>
        <li>
          <h3>Set the PC address</h3>
          <p>Open <strong>Setup</strong>, tap <strong>Resolume</strong>, <strong>MadMapper</strong>, or <strong>Other</strong>, then enter the IP address of your PC, for example <strong>192.168.1.20</strong>. Keep the OSC port at its default unless you changed it in your software. Tap <strong>Save connection</strong>.</p>
        </li>
        <li>
          <h3>Let your software listen</h3>
          <p>${listen}</p>
        </li>
        <li>
          <h3>Teach your pads</h3>
          <p>${pads} Pads send <strong>/voidctrl/cue/&lt;number&gt;</strong> with value 1, where the number counts from 1 in the layout. Pads latch: release does not send 0.</p>
        </li>
        <li>
          <h3>Teach your faders</h3>
          <p>${faders} Faders send <strong>/voidctrl/fader/&lt;number&gt;</strong> from 0 to 1, where the number counts from 1 in the layout.</p>
        </li>
        <li>
          <h3>Teach your other controls</h3>
          <p>Knobs send <strong>/voidctrl/knob/&lt;number&gt;</strong>. Toggles send <strong>/voidctrl/toggle/&lt;number&gt;</strong> with 1 for on and 0 for off. XY pads send <strong>/voidctrl/xy/&lt;number&gt;/x</strong> and <strong>/y</strong>. The colour picker sends <strong>/voidctrl/color/&lt;number&gt;/r</strong>, <strong>/g</strong>, <strong>/b</strong> (or h, s, v). The <strong>Tap tempo</strong> button measures your taps. From the second tap it sends <strong>/voidctrl/taptempo</strong> as a float from 0 to 1, where 1.0 is 1000 BPM. In the layout editor, tap <strong>OSC</strong> next to any control to set your own address, type (Float or Int), value range, or several messages.</p>
        </li>
      </ol>
      <div class="help-note"><strong>Good to know:</strong> OSC mappings live inside your software, not inside VoidCTRL. Address numbers follow the order of pads and faders in each layout. All settings are saved on this phone. To link to the PC app instead, open Setup and tap <strong>Switch mode</strong>.</div>`;
    }
    if (target === "resolume" && protocol === "osc") {
      return `<ol class="steps">
        <li>
          <h3>Set Resolume to listen</h3>
          <p>Open Resolume <strong>Preferences → OSC</strong>. Turn on <strong>OSC Input</strong>. The default port is <strong>7000</strong>.</p>
        </li>
        <li>
          <h3>Connect VoidCTRL</h3>
          <p>In <strong>Output</strong>, choose <strong>OSC</strong>. Set host to <strong>127.0.0.1</strong> and port to <strong>7000</strong>. No loopMIDI or virtual MIDI port is needed.</p>
        </li>
        <li>
          <h3>Teach your pads</h3>
          <p>In Resolume, open the <strong>Shortcuts</strong> panel and add an <strong>OSC</strong> shortcut. Then tap the matching pad in VoidCTRL. Pads send <strong>/voidctrl/cue/&lt;number&gt;</strong> with value 1, where the number counts from 1 in the layout. Pads latch: release does not send 0.</p>
        </li>
        <li>
          <h3>Teach your faders</h3>
          <p>Add an <strong>OSC</strong> shortcut on a slider, then drag the matching fader in VoidCTRL. Faders send <strong>/voidctrl/fader/&lt;number&gt;</strong> from 0 to 1, where the number counts from 1 in the layout.</p>
        </li>
        <li>
          <h3>Go wireless</h3>
          <p>Put your phone on the same Wi-Fi. Scan the download QR code under <strong>Phone remote</strong> to get the Android app. Or scan the top QR code to open the remote in Chrome. Tap pads and drag faders from the phone.</p>
        </li>
      </ol>
      <div class="help-note"><strong>Good to know:</strong> OSC mappings live inside Resolume, not inside VoidCTRL. Address numbers follow the order of pads and faders in each layout. If you add or remove a control, check that address in Resolume. Fader positions are saved with the session.</div>`;
    }
    if (target === "madmapper" && protocol === "osc") {
      return `<ol class="steps">
        <li>
          <h3>Set MadMapper to listen</h3>
          <p>Open <strong>Preferences → OSC</strong>. Check the <strong>OSC Input</strong> port. The default is <strong>8010</strong>.</p>
        </li>
        <li>
          <h3>Connect VoidCTRL</h3>
          <p>In <strong>Output</strong>, choose <strong>OSC</strong>. Set host to <strong>127.0.0.1</strong> and port to <strong>8010</strong>. No loopMIDI or virtual MIDI port is needed.</p>
        </li>
        <li>
          <h3>Teach your pads</h3>
          <p>In MadMapper, open <strong>Tools → Control List</strong>, choose <strong>OSC</strong>, and click <strong>Learn</strong>. Right-click a Scene or Cue and choose <strong>Add Control → OSC</strong>. Then tap the matching pad in VoidCTRL. Pads send <strong>/voidctrl/cue/&lt;number&gt;</strong> with value 1, where the number counts from 1 in the layout. Pads latch: release does not send 0, so the cue stays on. Learn each pad to the cue or light material you want. When the target is MadMapper, VoidCTRL adds a layout with 16 cue pads and 4 knobs. Then open <strong>Edit scenes</strong> to pick which pads fire together.</p>
        </li>
        <li>
          <h3>Teach your faders</h3>
          <p>Click <strong>Learn</strong>, click a parameter such as opacity or strobe speed, then drag the matching fader in VoidCTRL. Faders send <strong>/voidctrl/fader/&lt;number&gt;</strong> from 0 to 1, where the number counts from 1 in the layout.</p>
        </li>
        <li>
          <h3>Go wireless</h3>
          <p>Put your phone on the same Wi-Fi. Scan the download QR code under <strong>Phone remote</strong> to get the Android app. Or scan the top QR code to open the remote in Chrome. Tap pads and drag faders from the phone.</p>
        </li>
      </ol>
      <div class="help-note"><strong>Good to know:</strong> OSC mappings live inside MadMapper, not inside VoidCTRL. Address numbers follow the order of pads and faders in each layout. If you add or remove a control, check that address in MadMapper. A latched pad stays on until you trigger another pad or change the cue in MadMapper. <strong>Scenes</strong> send value 1 for each pad you pick, so one scene button can fire a visual cue and its light cues together. Fader positions are saved with the session.</div>`;
    }
    const isResolume = target === "resolume";
    const isMadMapper = target === "madmapper";
    const autoHint = isResolume
      ? "Auto mode looks for Resolume, loopMIDI, VoidCTRL, or similar ports."
      : isMadMapper
        ? "Auto mode looks for MadMapper, loopMIDI, VoidCTRL, or similar ports."
        : "Auto mode looks for loopMIDI, virtual, VoidCTRL, or similar ports.";
    const listen = isResolume
      ? "<strong>Resolume:</strong> open <strong>Preferences → MIDI</strong> and turn on <strong>MIDI Input</strong> for the same port."
      : isMadMapper
        ? "<strong>MadMapper:</strong> open <strong>Preferences → Project → MIDI</strong> and enable the same port under <strong>MIDI Inputs</strong>."
        : "Enable the same port as a MIDI input in your software.";
    const pads = isResolume
      ? "<strong>Resolume:</strong> open the <strong>Shortcuts</strong> panel (or press <strong>Shift+Ctrl+M</strong>), choose <strong>MIDI</strong>, click a clip, column, or button, then click the matching pad in VoidCTRL. The default <strong>Toggle</strong> mode works for clips. Use <strong>Piano</strong> mode if the pad should act only while held."
      : isMadMapper
        ? "<strong>MadMapper:</strong> turn on <strong>Learn</strong> in <strong>Tools → Control List</strong>, right-click a Scene or Cue and choose <strong>Add Control → MIDI</strong>, then click the matching pad in VoidCTRL."
        : "Start MIDI learn for a clip, cue, or trigger, then click the matching pad in VoidCTRL.";
    const faders = isResolume
      ? "<strong>Resolume:</strong> open the <strong>Shortcuts</strong> panel, choose <strong>MIDI</strong>, click a slider parameter such as opacity or effect amount, then drag the matching fader in VoidCTRL. Resolume uses <strong>Absolute</strong> mode for CC faders."
      : isMadMapper
        ? "<strong>MadMapper:</strong> turn on <strong>Learn</strong> in <strong>Tools → Control List</strong>, click a parameter such as opacity or strobe speed, then drag the matching fader in VoidCTRL."
        : "Turn on MIDI learn or mapping for a parameter, then drag the matching fader in VoidCTRL.";
    const note = isResolume
      ? "MIDI mappings live inside Resolume, not inside VoidCTRL. If you change a pad's note or a fader's CC number, learn that control again. Fader positions are saved with the session."
      : isMadMapper
        ? "MIDI mappings live inside MadMapper, not inside VoidCTRL. If you change a pad's note or a fader's CC number, learn that control again. Fader positions are saved with the session."
        : "MIDI mappings live inside your MIDI software, not inside VoidCTRL. If you change a pad's note or a fader's CC number, learn that control again. Fader positions are saved with the session.";
    return `<ol class="steps">
      <li>
        <h3>Make a virtual MIDI port</h3>
        <p>On Windows, install <a href="https://www.tobias-erichsen.de/software/loopmidi.html" target="_blank" rel="noopener">loopMIDI</a> (free) and create a port named <strong>VoidCTRL</strong>. Keep loopMIDI running while you perform. Another loopback MIDI tool works too.</p>
      </li>
      <li>
        <h3>Connect VoidCTRL</h3>
        <p>In <strong>MIDI output</strong>, choose the VoidCTRL port. If you named it differently, pick it from the list. ${autoHint}</p>
      </li>
      <li>
        <h3>Let your MIDI software listen</h3>
        <p>${listen}</p>
      </li>
      <li>
        <h3>Teach your pads</h3>
        <p>${pads} Pads send Note On with velocity 127, then Note Off 80 ms later.</p>
      </li>
      <li>
        <h3>Teach your faders</h3>
        <p>${faders} Faders send Control Change (CC) values from 0 to 127.</p>
      </li>
      <li>
        <h3>Go wireless</h3>
        <p>Put your phone on the same Wi-Fi. Scan the QR code under <strong>Phone remote</strong>, then add the page to your home screen. Tap pads and drag faders from the phone.</p>
      </li>
    </ol>
    <div class="help-note"><strong>Good to know:</strong> ${note}</div>`;
  }

  function renderHelpGuide() {
    const body = $("#help-body");
    if (!body) return;
    body.innerHTML = helpGuideHtml(currentTarget(), currentProtocol());
  }

  // ---------------------------------------------------------------------------
  // Pads and faders
  // ---------------------------------------------------------------------------

  function findPadElement(deckId, controlId) {
    return (
      $$("#stage-controls .pad").find(
        (element) => element.dataset.deckId === deckId && element.dataset.padId === controlId,
      ) || null
    );
  }

  function findFaderElement(deckId, controlId) {
    return (
      $$("#stage-controls .fader, #stage-controls .knob").find(
        (element) => element.dataset.deckId === deckId && element.dataset.faderId === controlId,
      ) || null
    );
  }

  function findXYElement(deckId, controlId) {
    return (
      $$("#stage-controls .xy").find(
        (element) => element.dataset.deckId === deckId && element.dataset.xyId === controlId,
      ) || null
    );
  }

  function findColorElement(deckId, controlId) {
    return (
      $$("#stage-controls .color-control").find(
        (element) => element.dataset.deckId === deckId && element.dataset.colorId === controlId,
      ) || null
    );
  }

  function flashPad(element) {
    element.classList.add("is-pressed");
    setTimeout(() => element.classList.remove("is-pressed"), 190);
  }

  function fireAction(message, fallbackError) {
    const socketLooksOpen = wsOpen && ws && ws.readyState === WebSocket.OPEN;
    if (socketLooksOpen && Date.now() - lastSocketMessageAt >= SOCKET_DEAD_AFTER_MS) {
      // The socket went quiet (for example after the phone woke up). Use HTTP and connect again.
      recoverSocket();
    } else if (socketLooksOpen) {
      const requestId = nextRequestId(message.type === "scene" ? "s" : "t");
      const timer = setTimeout(() => {
        pendingTriggers.delete(requestId);
        toast("The desktop app did not answer. Check the connection.", "error", "trigger-timeout");
        recoverSocket();
      }, TRIGGER_TIMEOUT_MS);
      pendingTriggers.set(requestId, timer);
      try {
        ws.send(JSON.stringify({ ...message, requestId }));
      } catch {
        clearTimeout(timer);
        pendingTriggers.delete(requestId);
        toast("The connection dropped. Reconnecting…", "error", "trigger-send");
      }
      return;
    }

    void (async () => {
      try {
        const res = await apiFetch(`/api/${message.type}`, { method: "POST", body: message });
        if (res.status === 401) {
          handleUnauthorized();
          return;
        }
        if (!res.ok || !res.data?.ok) {
          toast(res.data?.error || fallbackError, "error", "trigger-http");
          return;
        }
        applyState(res.data.state);
      } catch {
        toast("Cannot reach the desktop app. Check that VoidCTRL is still open.", "error", "offline-trigger");
      }
    })();
  }

  function triggerControl(deckId, controlId) {
    fireAction({ type: "trigger", deckId, controlId }, "Could not fire that pad.");
  }

  function nextTapTempoValue() {
    const now = performance.now();
    if (tapTempoTimes.length > 0 && now - tapTempoTimes[tapTempoTimes.length - 1] > TAP_TEMPO_RESET_MS) {
      tapTempoTimes = [];
    }
    tapTempoTimes.push(now);
    if (tapTempoTimes.length < 2) return null;
    // Keep the newest taps so the average follows a tempo change.
    if (tapTempoTimes.length > TAP_TEMPO_MAX_INTERVALS + 1) {
      tapTempoTimes = tapTempoTimes.slice(-(TAP_TEMPO_MAX_INTERVALS + 1));
    }
    let total = 0;
    for (let i = 1; i < tapTempoTimes.length; i += 1) total += tapTempoTimes[i] - tapTempoTimes[i - 1];
    const averageMs = total / (tapTempoTimes.length - 1);
    if (!Number.isFinite(averageMs) || averageMs <= 0) return null;
    const bpm = 60000 / averageMs;
    return Math.min(1, Math.max(0, bpm / TAP_TEMPO_FULL_BPM));
  }

  function flashTapTempoLabel(text) {
    const btn = $("#tap-tempo-btn");
    if (!btn) return;
    clearTimeout(tapTempoLabelTimer);
    btn.textContent = text;
    tapTempoLabelTimer = setTimeout(() => {
      const current = $("#tap-tempo-btn");
      if (current) current.textContent = "Tap tempo";
    }, 1200);
  }

  async function sendTapTempo() {
    const btn = $("#tap-tempo-btn");
    if (btn) {
      btn.classList.add("is-tapped");
      setTimeout(() => btn.classList.remove("is-tapped"), 140);
    }
    const value = nextTapTempoValue();
    // The first tap has no interval yet. Tap again on the beat to send a tempo.
    if (value === null) {
      flashTapTempoLabel("Tap again");
      return;
    }
    flashTapTempoLabel(`${Math.round(value * TAP_TEMPO_FULL_BPM)} BPM`);
    try {
      const res = await apiFetch("/api/taptempo", { method: "POST", body: { value } });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok || !res.data?.ok) {
        toast(res.data?.error || "Could not send tap tempo.", "error", "taptempo");
        return;
      }
      if (res.data.state) applyState(res.data.state);
    } catch {
      toast("Cannot reach the desktop app. Check that VoidCTRL is still open.", "error", "offline-taptempo");
    }
  }

  function triggerScene(sceneId) {
    fireAction({ type: "scene", sceneId }, "Could not fire that scene.");
  }

  function flashScene(button, sceneId) {
    button.classList.add("is-fired");
    setTimeout(() => button.classList.remove("is-fired"), 240);
    const scene = (state?.scenes || []).find((item) => item.id === sceneId);
    const padIds = new Set(scene?.padIds || []);
    for (const pad of $$("#stage-controls .pad")) {
      if (padIds.has(pad.dataset.padId)) flashPad(pad);
    }
  }

  function handleStageClick(event) {
    if (performance.now() < suppressClickUntil) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const addBtn = event.target.closest("[data-arrange-add]");
    if (addBtn) {
      if (!arrangeMode || layoutLocked) return;
      const tile = addBtn.closest(ARRANGE_TILE_SELECTOR);
      const ref = tile ? controlRefFromElement(tile) : null;
      if (ref) void addControlQuick(ref.deckId, ref.controlId);
      return;
    }
    if (arrangeMode && event.target.closest("#stage-controls")) return;
    const lockBtn = event.target.closest("[data-fader-lock]");
    if (lockBtn) {
      void toggleControlLock(lockBtn.dataset.deckId, lockBtn.dataset.faderLock);
      return;
    }
    const sceneBtn = event.target.closest(".scene-btn");
    if (sceneBtn) {
      flashScene(sceneBtn, sceneBtn.dataset.sceneId);
      triggerScene(sceneBtn.dataset.sceneId);
      return;
    }
    const toggle = event.target.closest(".toggle");
    if (toggle) {
      if (toggle.getAttribute("aria-disabled") === "true") {
        toast("Connect a MIDI port first. Open the Setup guide for help.", "error", "toggle-midi-offline");
        return;
      }
      flashToggle(toggle);
      triggerControl(toggle.dataset.deckId, toggle.dataset.toggleId);
      return;
    }
    const color = event.target.closest(".color-control");
    if (color) {
      openColorPicker(color.dataset.deckId, color.dataset.colorId);
      return;
    }
    const pad = event.target.closest(".pad");
    if (!pad) return;
    flashPad(pad);
    triggerControl(pad.dataset.deckId, pad.dataset.padId);
  }

  function flashToggle(element) {
    element.classList.add("is-pulsing");
    setTimeout(() => element.classList.remove("is-pulsing"), 190);
  }

  function updateFaderElement(element, rawValue) {
    const value = clamp(Math.round(Number(rawValue) || 0), 0, 127);
    const percent = (value / 127) * 100;
    const shown = Math.round(percent);
    element.dataset.value = String(value);
    element.style.setProperty("--pos", `${percent}%`);
    element.style.setProperty("--angle", `${Math.round(percent * 2.7 - 135)}deg`);
    element.style.setProperty("--sweep", `${percent * 2.7}deg`);
    element.setAttribute("aria-valuenow", String(shown));
    element.setAttribute("aria-valuetext", `${shown} percent`);
    const valueEl = $(".fader-value", element);
    if (valueEl) valueEl.textContent = String(shown).padStart(3, "0");
  }

  function updateXYElement(element, rawX, rawY) {
    const x = clamp(Math.round(Number(rawX) || 0), 0, 127);
    const y = clamp(Math.round(Number(rawY) || 0), 0, 127);
    element.dataset.x = String(x);
    element.dataset.y = String(y);
    const dot = $(".xy-dot", element);
    if (dot) {
      dot.style.left = `${(x / 127) * 100}%`;
      dot.style.bottom = `${(y / 127) * 100}%`;
    }
    const shownX = Math.round((x / 127) * 100);
    const shownY = Math.round((y / 127) * 100);
    const xEl = $(".xy-x", element);
    const yEl = $(".xy-y", element);
    if (xEl) xEl.textContent = String(shownX).padStart(3, "0");
    if (yEl) yEl.textContent = String(shownY).padStart(3, "0");
    element.setAttribute("aria-valuenow", String(shownX));
    const label = $(".xy-label", element)?.textContent || "XY pad";
    element.setAttribute("aria-label", `${label}. X ${shownX} percent, Y ${shownY} percent.`);
  }

  function updateColorElement(element, rgb) {
    element.dataset.r = String(rgb[0]);
    element.dataset.g = String(rgb[1]);
    element.dataset.b = String(rgb[2]);
    element.style.setProperty("--swatch", `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`);
    const hexEl = $(".color-hex", element);
    if (hexEl) hexEl.textContent = rgbToHex(rgb);
    const label = $(".color-label", element)?.textContent || "Colour";
    element.setAttribute("aria-label", `${label}. Colour ${rgbToHex(rgb)}.`);
  }

  function canMoveFaders() {
    if (STANDALONE) {
      if (!state) return false;
      if (!(state.osc?.host || "").trim()) {
        toast("Set the OSC host to the IP address of your PC in Setup.", "error", "fader-no-host");
        return false;
      }
      return true;
    }
    if (!state) return false;
    if (currentProtocol() === "midi" && !state.midi.connected) {
      toast("Connect a MIDI port first. Open the Setup guide for help.", "error", "fader-midi-offline");
      return false;
    }
    if (!wsOpen) {
      toast("Not connected to the desktop app. Reconnecting…", "error", "fader-offline");
      return false;
    }
    return true;
  }

  function handleFaderPointerDown(event) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const hit = event.target.closest("[data-fader-hit]");
    if (!hit) return;
    const fader = hit.closest(".fader, .knob");
    if (!fader) return;
    if (fader.classList.contains("is-locked")) {
      const name = $(".fader-name", fader)?.textContent?.trim() || "This slider";
      toast(`"${name}" is locked. Unlock it to change the value.`, "error", "fader-locked");
      return;
    }
    if (!canMoveFaders()) return;

    event.preventDefault();
    try {
      hit.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture may not be available in old browsers.
    }

    const isKnob = fader.classList.contains("knob");
    draggingFader = {
      el: fader,
      hit,
      track: $(".fader-track", fader),
      mode: isKnob ? "knob" : "fader",
      startY: event.clientY,
      startValue: clamp(Number(fader.dataset.value) || 0, 0, 127),
      deckId: fader.dataset.deckId,
      controlId: fader.dataset.faderId,
      pointerId: event.pointerId,
      lastValue: null,
    };
    fader.classList.add("is-dragging");
    updateFaderFromPointer(event);
  }

  function valueFromPointer(event) {
    if (!draggingFader) return 0;
    if (draggingFader.mode === "knob") {
      const travel = Math.max(90, (draggingFader.hit.getBoundingClientRect().height || 72) * 2);
      const delta = ((draggingFader.startY - event.clientY) / travel) * 127;
      return clamp(Math.round(draggingFader.startValue + delta), 0, 127);
    }
    if (!draggingFader.track) return 0;
    const rect = draggingFader.track.getBoundingClientRect();
    if (rect.height <= 0) return 0;
    const ratio = 1 - (event.clientY - rect.top) / rect.height;
    return clamp(Math.round(ratio * 127), 0, 127);
  }

  function updateFaderFromPointer(event) {
    if (!draggingFader) return;
    const value = valueFromPointer(event);
    if (draggingFader.lastValue === value) return;
    draggingFader.lastValue = value;
    updateFaderElement(draggingFader.el, value);
    queueFaderSend(draggingFader.deckId, draggingFader.controlId, value);
  }

  function handleFaderPointerMove(event) {
    if (!draggingFader || event.pointerId !== draggingFader.pointerId) return;
    event.preventDefault();
    updateFaderFromPointer(event);
  }

  function endFaderDrag(event) {
    if (!draggingFader) return;
    if (event && event.pointerId !== undefined && event.pointerId !== draggingFader.pointerId) return;
    const drag = draggingFader;
    draggingFader = null;
    drag.el.classList.remove("is-dragging");
    try {
      drag.hit.releasePointerCapture(drag.pointerId);
    } catch {
      // Ignore release errors.
    }
    flushPendingFaderSend();
    if (statePendingRender) {
      statePendingRender = false;
      renderAll();
    }
    if (resyncAfterDrag) {
      resyncAfterDrag = false;
      void refreshState();
    }
  }

  function sendPendingFader() {
    if (!pendingFader) return;
    const job = pendingFader;
    pendingFader = null;
    if (STANDALONE) {
      lastFaderSend = performance.now();
      const result = standaloneSetFader(job.deckId, job.controlId, job.value);
      if (!result.ok) {
        toast(result.error, "error", "fader-osc");
        renderTopbar();
        renderSetupSheet();
      }
      return;
    }
    if (!wsOpen || !ws || ws.readyState !== WebSocket.OPEN) return;
    lastFaderSend = performance.now();
    try {
      ws.send(
        JSON.stringify({
          type: "fader",
          deckId: job.deckId,
          controlId: job.controlId,
          value: job.value,
          requestId: nextRequestId("f"),
        }),
      );
    } catch {
      toast("The connection dropped. Reconnecting…", "error", "fader-send");
    }
  }

  function queueFaderSend(deckId, controlId, value) {
    pendingFader = { deckId, controlId, value };
    const wait = Math.max(0, 28 - (performance.now() - lastFaderSend));
    if (wait === 0) {
      if (faderSendTimer) {
        clearTimeout(faderSendTimer);
        faderSendTimer = null;
      }
      sendPendingFader();
    } else if (!faderSendTimer) {
      faderSendTimer = setTimeout(() => {
        faderSendTimer = null;
        sendPendingFader();
      }, wait);
    }
  }

  function flushPendingFaderSend() {
    if (faderSendTimer) {
      clearTimeout(faderSendTimer);
      faderSendTimer = null;
    }
    sendPendingFader();
  }

  // XY pads ----------------------------------------------------------------

  function handleStagePointerDown(event) {
    if (event.target.closest("[data-arrange-add]")) return;
    const tile = event.target.closest(".pad, .fader, .knob, .xy, .toggle, .color-control");
    if (tile) {
      rememberTouchedControl(tile);
      if (layoutLocked) return;
      if (arrangeMode) {
        beginArrangePointer(event, tile);
        return;
      }
      if (tile.closest("#stage-controls")) scheduleLongPress(event, tile);
    }
    if (event.target.closest("[data-fader-hit]")) {
      handleFaderPointerDown(event);
      return;
    }
    const xyHit = event.target.closest("[data-xy-hit]");
    if (xyHit) handleXYPointerDown(event, xyHit);
  }

  function handleMasterPointerDown(event) {
    const tile = event.target.closest(".pad, .fader, .knob, .xy, .toggle, .color-control");
    if (!tile) return;
    rememberTouchedControl(tile);
    if (layoutLocked || arrangeMode) return;
    scheduleLongPress(event, tile);
    if (event.target.closest("[data-fader-hit]")) {
      handleFaderPointerDown(event);
      return;
    }
    const xyHit = event.target.closest("[data-xy-hit]");
    if (xyHit) handleXYPointerDown(event, xyHit);
  }

  function handleStagePointerMove(event) {
    handleFaderPointerMove(event);
    handleXYPointerMove(event);
  }

  function endStageDrags(event) {
    if (arrangeDrag) endArrangeDrag(event);
    endFaderDrag(event);
    endXYDrag(event);
  }

  function xyValueFromPointer(event, element) {
    const pad = $(".xy-pad", element);
    if (!pad) return { x: 0, y: 0 };
    const rect = pad.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    return {
      x: clamp(Math.round(((event.clientX - rect.left) / rect.width) * 127), 0, 127),
      y: clamp(Math.round((1 - (event.clientY - rect.top) / rect.height) * 127), 0, 127),
    };
  }

  function handleXYPointerDown(event, hit) {
    if (event.pointerType === "mouse" && event.button !== 0) return false;
    const el = hit.closest(".xy");
    if (!el) return false;
    if (currentProtocol() !== "osc" && !STANDALONE) {
      toast("XY pads send OSC only. Choose OSC in Output.", "error", "xy-needs-osc");
      return false;
    }
    if (STANDALONE && !(state?.osc?.host || "").trim()) {
      toast("Set the OSC host to the IP address of your PC in Setup.", "error", "xy-no-host");
      return false;
    }
    if (!STANDALONE && !wsOpen) {
      toast("Not connected to the desktop app. Reconnecting…", "error", "xy-offline");
      return false;
    }
    event.preventDefault();
    try {
      hit.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture may not be available in old browsers.
    }
    draggingXY = {
      el,
      hit,
      deckId: el.dataset.deckId,
      controlId: el.dataset.xyId,
      pointerId: event.pointerId,
      lastX: null,
      lastY: null,
    };
    el.classList.add("is-dragging");
    updateXYFromPointer(event);
    return true;
  }

  function updateXYFromPointer(event) {
    if (!draggingXY) return;
    const { x, y } = xyValueFromPointer(event, draggingXY.el);
    if (draggingXY.lastX === x && draggingXY.lastY === y) return;
    draggingXY.lastX = x;
    draggingXY.lastY = y;
    updateXYElement(draggingXY.el, x, y);
    queueXYSend(draggingXY.deckId, draggingXY.controlId, x, y);
    const deck = findDeck(draggingXY.deckId);
    const control = deck?.controls.find((item) => item.id === draggingXY.controlId);
    if (control) {
      control.value = x;
      control.value2 = y;
    }
  }

  function handleXYPointerMove(event) {
    if (!draggingXY || event.pointerId !== draggingXY.pointerId) return;
    event.preventDefault();
    updateXYFromPointer(event);
  }

  function endXYDrag(event) {
    if (!draggingXY) return;
    if (event && event.pointerId !== undefined && event.pointerId !== draggingXY.pointerId) return;
    const drag = draggingXY;
    draggingXY = null;
    drag.el.classList.remove("is-dragging");
    try {
      drag.hit.releasePointerCapture(drag.pointerId);
    } catch {
      // Ignore release errors.
    }
    flushPendingXYSend();
    if (statePendingRender) {
      statePendingRender = false;
      renderAll();
    }
    if (resyncAfterDrag) {
      resyncAfterDrag = false;
      void refreshState();
    }
  }

  function sendPendingXY() {
    if (!pendingXY) return;
    const job = pendingXY;
    pendingXY = null;
    if (STANDALONE) {
      lastXYSend = performance.now();
      const result = standaloneSetXY(job.deckId, job.controlId, job.x, job.y);
      if (!result.ok) {
        toast(result.error, "error", "xy-osc");
        renderTopbar();
        renderSetupSheet();
      }
      return;
    }
    if (!wsOpen || !ws || ws.readyState !== WebSocket.OPEN) return;
    lastXYSend = performance.now();
    try {
      ws.send(
        JSON.stringify({
          type: "xy",
          deckId: job.deckId,
          controlId: job.controlId,
          x: job.x,
          y: job.y,
          requestId: nextRequestId("x"),
        }),
      );
    } catch {
      toast("The connection dropped. Reconnecting…", "error", "xy-send");
    }
  }

  function queueXYSend(deckId, controlId, x, y) {
    pendingXY = { deckId, controlId, x, y };
    const wait = Math.max(0, 28 - (performance.now() - lastXYSend));
    if (wait === 0) {
      if (xySendTimer) {
        clearTimeout(xySendTimer);
        xySendTimer = null;
      }
      sendPendingXY();
    } else if (!xySendTimer) {
      xySendTimer = setTimeout(() => {
        xySendTimer = null;
        sendPendingXY();
      }, wait);
    }
  }

  function flushPendingXYSend() {
    if (xySendTimer) {
      clearTimeout(xySendTimer);
      xySendTimer = null;
    }
    sendPendingXY();
  }

  // Colour picker -----------------------------------------------------------

  function openColorPicker(deckId, controlId) {
    const deck = findDeck(deckId);
    const control = deck?.controls.find((item) => item.id === controlId && item.type === "color");
    if (!deck || !control) return;
    if (currentProtocol() !== "osc" && !STANDALONE) {
      toast("The colour picker sends OSC only. Choose OSC in Output.", "error", "color-needs-osc");
      return;
    }
    const dialog = $("#color-dialog");
    if (!dialog) return;
    const rgb = controlRgb(control);
    const [h, s, v] = rgbToHsv(rgb[0], rgb[1], rgb[2]);
    colorPicker = { deckId, controlId, hue: h, sat: s, val: v, rgb };
    $("#color-dialog-title").textContent = control.label;
    const modeLabel = $("#color-mode-label");
    if (modeLabel) modeLabel.textContent = control.colorMode === "hsv" ? "OUTPUT · HSV" : "OUTPUT · RGB";
    renderColorPicker();
    if (!dialog.open) dialog.showModal();
  }

  function renderColorPicker() {
    if (!colorPicker) return;
    const { hue, sat, val, rgb } = colorPicker;
    const area = $("#color-area");
    const dot = $("#color-area-dot");
    const hueInput = $("#color-hue");
    const preview = $("#color-preview");
    const hexEl = $("#color-hex");
    if (area) area.style.setProperty("--picker-hue", `hsl(${Math.round(hue * 360)} 100% 50%)`);
    if (dot) {
      dot.style.left = `${sat * 100}%`;
      dot.style.top = `${(1 - val) * 100}%`;
    }
    if (hueInput && document.activeElement !== hueInput) hueInput.value = String(Math.round(hue * 360));
    if (preview) preview.style.background = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
    if (hexEl) hexEl.textContent = rgbToHex(rgb);
  }

  function syncColorPickerFromRgb(rgb) {
    if (!colorPicker) return;
    const [h, s, v] = rgbToHsv(rgb[0], rgb[1], rgb[2]);
    // Keep the hue when the colour is grey so the hue slider does not jump.
    colorPicker.hue = s === 0 ? colorPicker.hue : h;
    colorPicker.sat = s;
    colorPicker.val = v;
    colorPicker.rgb = rgb;
    renderColorPicker();
  }

  function applyPickerColor() {
    if (!colorPicker) return;
    const rgb = hsvToRgb(colorPicker.hue, colorPicker.sat, colorPicker.val);
    colorPicker.rgb = rgb;
    renderColorPicker();
    const deck = findDeck(colorPicker.deckId);
    const control = deck?.controls.find((item) => item.id === colorPicker.controlId);
    if (control) control.rgb = rgb;
    const el = findColorElement(colorPicker.deckId, colorPicker.controlId);
    if (el) updateColorElement(el, rgb);
    queueColorSend(colorPicker.deckId, colorPicker.controlId, rgb);
  }

  function colorAreaPoint(event) {
    const area = $("#color-area");
    if (!area || !colorPicker) return;
    const rect = area.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    colorPicker.sat = clamp((event.clientX - rect.left) / rect.width, 0, 1);
    colorPicker.val = clamp(1 - (event.clientY - rect.top) / rect.height, 0, 1);
    applyPickerColor();
  }

  function handleColorAreaPointerDown(event) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (!colorPicker) return;
    const area = event.target.closest("#color-area");
    if (!area) return;
    event.preventDefault();
    try {
      area.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture may not be available in old browsers.
    }
    draggingColor = true;
    colorPicker.areaPointer = event.pointerId;
    colorAreaPoint(event);
  }

  function handleColorAreaPointerMove(event) {
    if (!draggingColor || !colorPicker || event.pointerId !== colorPicker.areaPointer) return;
    event.preventDefault();
    colorAreaPoint(event);
  }

  function endColorAreaDrag(event) {
    if (!draggingColor || !colorPicker) return;
    if (event && event.pointerId !== undefined && event.pointerId !== colorPicker.areaPointer) return;
    const area = $("#color-area");
    try {
      if (area && colorPicker.areaPointer !== undefined) area.releasePointerCapture(colorPicker.areaPointer);
    } catch {
      // Ignore release errors.
    }
    draggingColor = false;
    delete colorPicker.areaPointer;
    flushPendingColorSend();
  }

  function handleColorHueInput(event) {
    if (!colorPicker) return;
    colorPicker.hue = clamp(Number(event.target.value) || 0, 0, 359) / 360;
    applyPickerColor();
  }

  function handleColorDialogClosed() {
    flushPendingColorSend();
    draggingColor = false;
    colorPicker = null;
    if (statePendingRender) {
      statePendingRender = false;
      renderAll();
    }
    if (resyncAfterDrag) {
      resyncAfterDrag = false;
      void refreshState();
    }
  }

  function sendPendingColor() {
    if (!pendingColor) return;
    const job = pendingColor;
    pendingColor = null;
    if (STANDALONE) {
      lastColorSend = performance.now();
      const result = standaloneSetColor(job.deckId, job.controlId, job.rgb);
      if (!result.ok) {
        toast(result.error, "error", "color-osc");
        renderTopbar();
        renderSetupSheet();
      }
      return;
    }
    if (!wsOpen || !ws || ws.readyState !== WebSocket.OPEN) return;
    lastColorSend = performance.now();
    try {
      ws.send(
        JSON.stringify({
          type: "color",
          deckId: job.deckId,
          controlId: job.controlId,
          rgb: job.rgb,
          requestId: nextRequestId("o"),
        }),
      );
    } catch {
      toast("The connection dropped. Reconnecting…", "error", "color-send");
    }
  }

  function queueColorSend(deckId, controlId, rgb) {
    pendingColor = { deckId, controlId, rgb };
    const wait = Math.max(0, 28 - (performance.now() - lastColorSend));
    if (wait === 0) {
      if (colorSendTimer) {
        clearTimeout(colorSendTimer);
        colorSendTimer = null;
      }
      sendPendingColor();
    } else if (!colorSendTimer) {
      colorSendTimer = setTimeout(() => {
        colorSendTimer = null;
        sendPendingColor();
      }, wait);
    }
  }

  function flushPendingColorSend() {
    if (colorSendTimer) {
      clearTimeout(colorSendTimer);
      colorSendTimer = null;
    }
    sendPendingColor();
  }

  function handleFaderKeyDown(event) {
    const xy = event.target.closest?.(".xy");
    if (xy && event.target === xy) {
      const keys = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
      if (!keys.includes(event.key)) return;
      if (currentProtocol() !== "osc" && !STANDALONE) return;
      event.preventDefault();
      const step = event.shiftKey ? 8 : 1;
      let x = clamp(Number(xy.dataset.x) || 0, 0, 127);
      let y = clamp(Number(xy.dataset.y) || 0, 0, 127);
      if (event.key === "ArrowLeft") x = clamp(x - step, 0, 127);
      if (event.key === "ArrowRight") x = clamp(x + step, 0, 127);
      if (event.key === "ArrowDown") y = clamp(y - step, 0, 127);
      if (event.key === "ArrowUp") y = clamp(y + step, 0, 127);
      updateXYElement(xy, x, y);
      queueXYSend(xy.dataset.deckId, xy.dataset.xyId, x, y);
      const deck = findDeck(xy.dataset.deckId);
      const control = deck?.controls.find((item) => item.id === xy.dataset.xyId);
      if (control) {
        control.value = x;
        control.value2 = y;
      }
      return;
    }
    const fader = event.target.closest?.(".fader, .knob");
    if (!fader || event.target !== fader) return;
    const keys = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    if (fader.classList.contains("is-locked")) {
      toast("This slider is locked. Unlock it to change the value.", "error", "fader-locked");
      return;
    }
    if (!canMoveFaders()) return;

    const current = clamp(Number(fader.dataset.value) || 0, 0, 127);
    const step = event.shiftKey ? 8 : 1;
    let next = current;
    if (event.key === "ArrowUp" || event.key === "ArrowRight") next = current + step;
    else if (event.key === "ArrowDown" || event.key === "ArrowLeft") next = current - step;
    else if (event.key === "PageUp") next = current + 16;
    else if (event.key === "PageDown") next = current - 16;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = 127;
    next = clamp(next, 0, 127);
    if (next === current) return;

    updateFaderElement(fader, next);
    queueFaderSend(fader.dataset.deckId, fader.dataset.faderId, next);
  }

  // ---------------------------------------------------------------------------
  // Layout picker
  // ---------------------------------------------------------------------------

  function templatePreviewHtml(template) {
    const pads = Array.from({ length: template.pads }, (_, index) => {
      return `<span class="mini-pad" style="--mini-accent:${padAccent(index)}"></span>`;
    }).join("");
    const miniCols = 4;
    const faders = Array.from({ length: template.faders }, (_, index) => {
      const fill = 48 + ((index * 17) % 40);
      return `<span class="mini-fader" style="--mini-accent:${faderAccent(index)};--mini-fill:${fill}%"><i></i></span>`;
    }).join("");
    return `<span class="template-preview" aria-hidden="true">
      ${pads ? `<span class="mini-pad-grid" data-count="${template.pads}" style="--mini-cols:${miniCols}">${pads}</span>` : ""}
      ${faders ? `<span class="mini-fader-grid" data-count="${template.faders}">${faders}</span>` : ""}
    </span>`;
  }

  function renderTemplateGrid() {
    const templates = state?.templates || [];
    $("#template-grid").innerHTML = templates
      .map(
        (template) => `<button type="button" class="template-card" data-template="${escapeHtml(template.id)}">
          ${templatePreviewHtml(template)}
          <span class="template-copy">
            <strong>${escapeHtml(template.name)}</strong>
            <span>${escapeHtml(template.tagline)}</span>
            <em class="mono">${escapeHtml(countLabel(template.pads, template.faders))}</em>
          </span>
        </button>`,
      )
      .join("");
  }

  function openLayoutDialog() {
    if (!state) return;
    $("#layout-name").value = "";
    const errorEl = $("#layout-error");
    errorEl.hidden = true;
    errorEl.textContent = "";
    renderTemplateGrid();
    const dialog = $("#layout-dialog");
    if (!dialog.open) dialog.showModal();
    setTimeout(() => $("#layout-name").focus(), 40);
  }

  async function createLayoutFromTemplate(templateId) {
    if (layoutBusy) return;
    layoutBusy = true;
    const errorEl = $("#layout-error");
    errorEl.hidden = true;
    const cards = $$(".template-card", $("#template-grid"));
    cards.forEach((card) => {
      card.disabled = true;
    });

    try {
      const res = await apiFetch("/api/layouts", {
        method: "POST",
        body: { template: templateId, name: $("#layout-name").value },
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok || !res.data?.ok) {
        errorEl.textContent = res.data?.error || "Could not add that layout.";
        errorEl.hidden = false;
        return;
      }

      const newDeckId =
        res.data.deckId && res.data.state.decks.some((deck) => deck.id === res.data.deckId)
          ? res.data.deckId
          : null;
      if (newDeckId) {
        currentDeckId = newDeckId;
        persistDeckChoice();
      }
      applyState(res.data.state);
      const dialog = $("#layout-dialog");
      if (dialog.open) dialog.close();
      toast("New layout added. Use Edit layout to rename its pads and faders.", "success");
    } catch {
      errorEl.textContent = "Cannot reach the desktop app. Check that VoidCTRL is still open.";
      errorEl.hidden = false;
    } finally {
      layoutBusy = false;
      cards.forEach((card) => {
        card.disabled = false;
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Layout editor
  // ---------------------------------------------------------------------------

  function editDeck() {
    return editDraft?.find((deck) => deck.id === editDeckId) || null;
  }

  function openEditDialog(options = {}) {
    if (!state) return;
    const deck = options.deckId ? findDeck(options.deckId) : currentDeck();
    if (!deck) return;
    if (deck.id !== currentDeckId) selectDeck(deck.id);
    editDraft = structuredClone(state.decks);
    editDeckId = deck.id;
    deleteArmed = false;
    editOscId = options.oscOpen && options.controlId ? options.controlId : null;
    renderEditDialog();
    const dialog = $("#edit-dialog");
    if (!dialog.open) dialog.showModal();
    setTimeout(() => {
      const nameInput = $("#edit-deck-name");
      if (options.controlId) {
        const item = $$("#edit-controls .edit-item").find(
          (el) => el.dataset.controlId === options.controlId,
        );
        if (item && options.oscOpen) {
          item.scrollIntoView({ block: "center" });
          const first = $('[data-osc-field="address"]', item);
          if (first) {
            first.focus();
            first.select();
            return;
          }
        }
        const row = item ? $(".edit-row", item) : null;
        const labelInput = row ? $('[data-field="label"]', row) : null;
        if (labelInput) {
          row.scrollIntoView({ block: "center" });
          labelInput.focus();
          labelInput.select();
          return;
        }
      }
      nameInput.focus();
      nameInput.select();
    }, 40);
  }

  function oscSlotLabels(control) {
    if (control.type === "xy") return ["X", "Y"];
    if (control.type === "color") return control.colorMode === "hsv" ? ["H", "S", "V"] : ["R", "G", "B"];
    return [];
  }

  function renderOscPanel(deck, control) {
    const messages = oscMessagesFor(deck, control);
    const slots = oscSlotLabels(control);
    const isCustom = Boolean(validateOscMessages(control.messages, control.type));
    const multi = control.type === "xy" || control.type === "color";
    const destinations = state?.destinations || [];
    const mainLabel = `Main · ${state?.osc?.host || "127.0.0.1"}:${state?.osc?.port || state?.osc?.port || ""}`;
    const destSelect = (selected) => {
      const valid = destinations.some((item) => item.id === selected) ? selected : "";
      const options = [
        `<option value=""${valid === "" ? " selected" : ""}>${escapeHtml(mainLabel)}</option>`,
        ...destinations.map(
          (item) =>
            `<option value="${escapeHtml(item.id)}"${valid === item.id ? " selected" : ""}>${escapeHtml(`${item.name} · ${item.host}:${item.port}`)}</option>`,
        ),
      ].join("");
      return `<select class="text-input osc-destination" data-osc-field="destination" aria-label="Send to app" title="Send to app">${options}</select>`;
    };
    const rows = messages
      .map((message, index) => {
        const slot = slots[index] ? `<span class="osc-slot mono">${slots[index]}</span>` : "";
        return `<div class="osc-msg${slot ? " has-slot" : ""}" data-osc-index="${index}">
          ${slot}
          <input class="text-input osc-address mono" type="text" data-osc-field="address" value="${escapeHtml(message.address)}" maxlength="80" spellcheck="false" autocomplete="off" aria-label="OSC address">
          <select class="text-input osc-type mono" data-osc-field="type" aria-label="OSC value type">
            <option value="f"${message.type === "f" ? " selected" : ""}>Float</option>
            <option value="i"${message.type === "i" ? " selected" : ""}>Int</option>
          </select>
          <label class="osc-range"><span class="mono">Min</span><input class="text-input mono" type="number" data-osc-field="min" value="${escapeHtml(message.min)}" step="any" aria-label="Minimum value"></label>
          <label class="osc-range"><span class="mono">Max</span><input class="text-input mono" type="number" data-osc-field="max" value="${escapeHtml(message.max)}" step="any" aria-label="Maximum value"></label>
          ${destSelect(message.destination || "")}
          ${
            multi
              ? ""
              : `<button type="button" class="icon-btn square osc-remove" data-osc-action="remove-message" aria-label="Remove OSC message" title="Remove message"${messages.length <= 1 ? " disabled" : ""}>${TRASH_ICON}</button>`
          }
        </div>`;
      })
      .join("");
    const colorMode =
      control.type === "color"
        ? `<label class="osc-mode"><span class="field-label">Output</span><select class="text-input" data-osc-field="colorMode" aria-label="Colour output mode">
            <option value="rgb"${control.colorMode !== "hsv" ? " selected" : ""}>RGB</option>
            <option value="hsv"${control.colorMode === "hsv" ? " selected" : ""}>HSV</option>
          </select></label>`
        : "";
    const addBtn =
      !multi && messages.length < OSC_MESSAGE_LIMIT
        ? `<button type="button" class="btn btn-small" data-osc-action="add-message">+ Add message</button>`
        : "";
    const hint = multi
      ? `Each ${control.type === "xy" ? "axis" : "channel"} sends one OSC message.`
      : `Each move sends all ${messages.length} message${messages.length === 1 ? "" : "s"}. Values scale from Min at 0% to Max at 100%.`;
    return `<div class="edit-osc" data-osc-panel="${escapeHtml(control.id)}">
      <div class="edit-osc-head">
        <span class="field-label">OSC messages</span>
        <span class="edit-osc-state mono">${isCustom ? "CUSTOM" : "DEFAULT"}</span>
      </div>
      ${colorMode}
      <div class="osc-msgs">${rows}</div>
      <div class="edit-osc-foot">
        <span class="edit-osc-hint">${hint}</span>
        <div class="toolbar-actions">
          ${addBtn}
          <button type="button" class="btn btn-small" data-osc-action="manage-destinations">Extra apps…</button>
          ${isCustom ? `<button type="button" class="btn btn-small" data-osc-action="reset-messages">Reset to defaults</button>` : ""}
        </div>
      </div>
    </div>`;
  }

  function renderEditRow(control, deck) {
    const info = CONTROL_TYPE_WORDS[control.type] || CONTROL_TYPE_WORDS.pad;
    const label = escapeHtml(control.label);
    const needsMidi = controlNeedsMidi(control.type);
    const isNote = control.type === "pad" || control.type === "toggle";
    const midiValue =
      control.midi === null || control.midi === undefined || control.midi === ""
        ? ""
        : escapeHtml(control.midi);
    const midiField = needsMidi
      ? `<label class="edit-number">
        <span class="number-tag">${isNote ? "Note" : "CC"}</span>
        <input class="text-input edit-midi" type="number" data-field="midi" value="${midiValue}" min="0" max="127" step="1" inputmode="numeric" aria-label="${isNote ? "MIDI note number" : "MIDI CC number"}">
      </label>`
      : `<span class="edit-osc-only mono">OSC only</span>`;
    const oscOpen = editOscId === control.id;
    return `<div class="edit-item${oscOpen ? " is-osc-open" : ""}" data-control-id="${escapeHtml(control.id)}">
      <div class="edit-row" data-control-id="${escapeHtml(control.id)}" data-type="${control.type}">
        <span class="type-pill type-${control.type}">${info.upper}</span>
        <input class="text-input edit-label" type="text" data-field="label" value="${label}" maxlength="28" autocomplete="off" aria-label="${info.title} label">
        ${midiField}
        <button type="button" class="icon-btn square edit-osc-btn${oscOpen ? " is-active" : ""}${validateOscMessages(control.messages, control.type) ? " has-custom" : ""}" data-action="osc-config" aria-expanded="${oscOpen}" aria-label="OSC messages for ${label}" title="OSC messages">OSC</button>
        <button type="button" class="icon-btn square edit-remove" data-action="remove-control" aria-label="Remove ${label}" title="Remove control">${TRASH_ICON}</button>
      </div>
      ${oscOpen && deck ? renderOscPanel(deck, control) : ""}
    </div>`;
  }

  function renderEditRows() {
    const deck = editDeck();
    if (!deck) return;
    $("#edit-controls").innerHTML = deck.controls.map((control) => renderEditRow(control, deck)).join("");
  }

  function renderEditDialog() {
    const deck = editDeck();
    if (!deck) return;
    $("#edit-deck-name").value = deck.name;
    renderEditRows();
    const deleteBtn = $("#edit-delete-deck");
    deleteBtn.disabled = !editDraft || editDraft.length <= 1;
    deleteBtn.classList.remove("is-armed");
    deleteBtn.textContent = "Delete layout";
    deleteArmed = false;
    $("#edit-error").hidden = true;
    updateEditToolbar();
  }

  function resetEditState() {
    editDraft = null;
    editDeckId = null;
    editOscId = null;
    deleteArmed = false;
    if (deleteArmTimer) {
      clearTimeout(deleteArmTimer);
      deleteArmTimer = null;
    }
    const deleteBtn = $("#edit-delete-deck");
    if (deleteBtn) {
      deleteBtn.classList.remove("is-armed");
      deleteBtn.textContent = "Delete layout";
      deleteBtn.disabled = false;
    }
    const errorEl = $("#edit-error");
    if (errorEl) errorEl.hidden = true;
    updateEditToolbar();
  }

  function updateEditToolbar() {
    const deck = editDeck();
    for (const selector of [
      "#edit-add-pad",
      "#edit-add-fader",
      "#edit-add-knob",
      "#edit-add-xy",
      "#edit-add-toggle",
      "#edit-add-color",
    ]) {
      const button = $(selector);
      if (button) button.disabled = editBusy || !deck;
    }
  }

  function syncOscPanelFromDom() {
    if (!editOscId) return;
    const deck = editDeck();
    const control = deck?.controls.find((item) => item.id === editOscId);
    const panel = $(`[data-osc-panel="${editOscId}"]`);
    if (!control || !panel) return;
    const modeSelect = $('[data-osc-field="colorMode"]', panel);
    if (modeSelect && control.type === "color") {
      const nextMode = modeSelect.value === "hsv" ? "hsv" : "rgb";
      if (control.colorMode !== nextMode) {
        syncDraftFromDom();
        control.colorMode = nextMode;
        delete control.messages;
        renderEditRows();
        return;
      }
    }
    const destinations = state?.destinations || [];
    const messages = $$(".osc-msg", panel).map((row) => {
      const message = {
        address: $('[data-osc-field="address"]', row)?.value.trim() || "",
        type: $('[data-osc-field="type"]', row)?.value === "i" ? "i" : "f",
        min: Number($('[data-osc-field="min"]', row)?.value),
        max: Number($('[data-osc-field="max"]', row)?.value),
      };
      const dest = $('[data-osc-field="destination"]', row)?.value || "";
      if (dest && destinations.some((item) => item.id === dest)) message.destination = dest;
      return message;
    });
    if (messages.length === 0) return;
    control.messages = messages;
    const stateEl = $(".edit-osc-state", panel);
    if (stateEl) stateEl.textContent = "CUSTOM";
    const btn = $$("#edit-controls .edit-osc-btn").find(
      (item) => item.closest(".edit-item")?.dataset.controlId === control.id,
    );
    if (btn) btn.classList.add("has-custom");
  }

  function syncDraftFromDom() {
    const deck = editDeck();
    if (!deck) return;
    const nameInput = $("#edit-deck-name");
    if (nameInput) deck.name = nameInput.value;

    for (const row of $$("#edit-controls .edit-row")) {
      const control = deck.controls.find((item) => item.id === row.dataset.controlId);
      if (!control) continue;
      const labelInput = $('[data-field="label"]', row);
      const midiInput = $('[data-field="midi"]', row);
      if (labelInput) control.label = labelInput.value;
      if (midiInput) control.midi = midiInput.value === "" ? null : Number(midiInput.value);
    }
  }

  function handleEditInput(event) {
    if (event.target?.dataset?.oscField) {
      syncOscPanelFromDom();
      const errorEl = $("#edit-error");
      if (errorEl) errorEl.hidden = true;
      return;
    }
    const field = event.target?.dataset?.field;
    if (!field) return;
    syncDraftFromDom();
    const errorEl = $("#edit-error");
    if (errorEl) errorEl.hidden = true;
    if (deleteArmed) {
      deleteArmed = false;
      if (deleteArmTimer) {
        clearTimeout(deleteArmTimer);
        deleteArmTimer = null;
      }
      const deleteBtn = $("#edit-delete-deck");
      deleteBtn.classList.remove("is-armed");
      deleteBtn.textContent = "Delete layout";
    }
  }

  function addDraftControl(type) {
    const deck = editDeck();
    if (!deck || editBusy) return;
    syncDraftFromDom();
    const errorEl = $("#edit-error");
    const showError = (message) => {
      errorEl.textContent = message;
      errorEl.hidden = false;
    };

    if (deck.controls.length >= MAX_CONTROLS) {
      showError(`This layout already has ${MAX_CONTROLS} controls, the maximum.`);
      return;
    }

    const needsMidi = controlNeedsMidi(type);
    const isNote = type === "pad" || type === "toggle";
    let midi = null;
    if (needsMidi) {
      const used = new Set();
      for (const item of editDraft) {
        for (const control of item.controls) {
          const controlIsNote = control.type === "pad" || control.type === "toggle";
          if (controlNeedsMidi(control.type) && controlIsNote === isNote && Number.isInteger(control.midi)) {
            used.add(control.midi);
          }
        }
      }
      const start = isNote ? 36 : 1;
      let found = -1;
      for (let offset = 0; offset < 128; offset += 1) {
        const candidate = (start + offset) % 128;
        if (!used.has(candidate)) {
          found = candidate;
          break;
        }
      }
      if (found < 0) {
        showError(`All 128 ${isNote ? "MIDI notes" : "MIDI CC numbers"} are already in use.`);
        return;
      }
      midi = found;
    }

    const base = type === "xy" ? "XY" : CONTROL_TYPE_WORDS[type].title;
    const labels = new Set(deck.controls.map((control) => String(control.label).toLowerCase()));
    let number = deck.controls.filter((control) => control.type === type).length + 1;
    let label = `${base} ${number}`;
    while (labels.has(label.toLowerCase())) {
      number += 1;
      label = `${base} ${number}`;
    }

    const allIds = editDraft.flatMap((item) => item.controls.map((control) => control.id));
    const id = makeDraftId("c", allIds);
    const control = { id, type, label, midi, value: type === "fader" || type === "knob" ? 64 : 0 };
    if (type === "xy") {
      control.value = 64;
      control.value2 = 64;
    }
    if (type === "color") {
      control.rgb = [179, 136, 255];
      control.colorMode = "rgb";
    }
    deck.controls.push(control);
    editOscId = null;
    errorEl.hidden = true;
    renderEditRows();

    const row = $$("#edit-controls .edit-row").find((item) => item.dataset.controlId === id);
    if (row) {
      row.classList.add("is-new");
      row.scrollIntoView({ block: "nearest" });
      const labelInput = $('[data-field="label"]', row);
      if (labelInput) {
        labelInput.focus();
        labelInput.select();
      }
    }
  }

  function handleEditControlsClick(event) {
    const deck = editDeck();
    if (!deck || editBusy) return;

    const oscBtn = event.target.closest('[data-action="osc-config"]');
    if (oscBtn) {
      const id = oscBtn.closest(".edit-item")?.dataset.controlId || oscBtn.closest(".edit-row")?.dataset.controlId;
      if (!id) return;
      syncDraftFromDom();
      editOscId = editOscId === id ? null : id;
      renderEditRows();
      const row = $$("#edit-controls .edit-row").find((el) => el.dataset.controlId === id);
      if (row) row.scrollIntoView({ block: "nearest" });
      return;
    }

    const oscAction = event.target.closest("[data-osc-action]");
    if (oscAction) {
      const panel = oscAction.closest("[data-osc-panel]");
      const control = deck.controls.find((item) => item.id === panel?.dataset.oscPanel);
      if (!control) return;
      const action = oscAction.dataset.oscAction;
      if (action === "manage-destinations") {
        syncOscPanelFromDom();
        openDestDialog();
        return;
      }
      if (action === "reset-messages") {
        syncDraftFromDom();
        delete control.messages;
        renderEditRows();
        return;
      }
      if (action === "add-message") {
        syncOscPanelFromDom();
        const current = oscMessagesFor(deck, control);
        if (current.length >= OSC_MESSAGE_LIMIT || control.type === "xy" || control.type === "color") return;
        const last = current[current.length - 1];
        control.messages = [
          ...current.map((item) => ({ ...item })),
          {
            address: last?.address || "/voidctrl/value",
            type: last?.type || "f",
            min: last?.min ?? 0,
            max: last?.max ?? 1,
            ...(last?.destination ? { destination: last.destination } : {}),
          },
        ];
        renderEditRows();
        const inputs = $$(`[data-osc-panel="${control.id}"] .osc-address`);
        const newest = inputs[inputs.length - 1];
        if (newest) {
          newest.focus();
          newest.select();
        }
        return;
      }
      if (action === "remove-message") {
        syncOscPanelFromDom();
        const index = Number(oscAction.closest(".osc-msg")?.dataset.oscIndex);
        const current = oscMessagesFor(deck, control);
        if (current.length <= 1 || !Number.isInteger(index)) return;
        const next = current.filter((_, i) => i !== index).map((item) => ({ ...item }));
        control.messages = next;
        renderEditRows();
        return;
      }
    }

    const removeBtn = event.target.closest('[data-action="remove-control"]');
    if (!removeBtn) return;
    const row = removeBtn.closest(".edit-row");
    if (!row) return;
    syncDraftFromDom();

    if (deck.controls.length <= 1) {
      const errorEl = $("#edit-error");
      errorEl.textContent = "A layout needs at least one control. Delete the whole layout instead.";
      errorEl.hidden = false;
      return;
    }
    const index = deck.controls.findIndex((control) => control.id === row.dataset.controlId);
    if (index < 0) return;
    if (editOscId === row.dataset.controlId) editOscId = null;
    deck.controls.splice(index, 1);
    $("#edit-error").hidden = true;
    renderEditRows();

    const rows = $$("#edit-controls .edit-row");
    const focusRow = rows[Math.min(index, rows.length - 1)];
    if (focusRow) {
      const focusTarget = $('[data-field="label"]', focusRow);
      if (focusTarget) focusTarget.focus();
    }
  }

  function handleEditDeckNameInput() {
    const deck = editDeck();
    if (deck) deck.name = $("#edit-deck-name").value;
    $("#edit-error").hidden = true;
  }

  async function commitDecks(decks, options = {}) {
    if (editBusy) return;
    editBusy = true;
    const saveBtn = $("#edit-save");
    const deleteBtn = $("#edit-delete-deck");
    const errorEl = $("#edit-error");
    saveBtn.disabled = true;
    deleteBtn.disabled = true;
    saveBtn.textContent = options.busyLabel || "Saving…";
    errorEl.hidden = true;
    updateEditToolbar();

    try {
      const res = await apiFetch("/api/config", { method: "PUT", body: { decks } });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok || !res.data?.ok) {
        errorEl.textContent = res.data?.error || "Could not save the layout.";
        errorEl.hidden = false;
        return;
      }

      if (options.switchToDeckId && res.data.state.decks.some((deck) => deck.id === options.switchToDeckId)) {
        currentDeckId = options.switchToDeckId;
        persistDeckChoice();
      }
      applyState(res.data.state);
      const dialog = $("#edit-dialog");
      if (dialog.open) dialog.close();
      toast(options.successMessage || "Layout saved.", "success");
    } catch {
      errorEl.textContent = "Cannot reach the desktop app. Check that VoidCTRL is still open.";
      errorEl.hidden = false;
    } finally {
      editBusy = false;
      saveBtn.disabled = false;
      saveBtn.textContent = "Save layout";
      deleteArmed = false;
      if (deleteArmTimer) {
        clearTimeout(deleteArmTimer);
        deleteArmTimer = null;
      }
      deleteBtn.classList.remove("is-armed");
      deleteBtn.textContent = "Delete layout";
      deleteBtn.disabled = !editDraft || editDraft.length <= 1;
      updateEditToolbar();
    }
  }

  function handleEditSubmit(event) {
    event.preventDefault();
    if (editBusy) return;
    syncDraftFromDom();
    if (!editDraft) return;
    void commitDecks(editDraft, { successMessage: "Layout saved." });
  }

  function handleDeleteDeck() {
    const deck = editDeck();
    if (!deck || !editDraft || editBusy) return;
    if (editDraft.length <= 1) return;

    const deleteBtn = $("#edit-delete-deck");
    if (!deleteArmed) {
      deleteArmed = true;
      deleteBtn.classList.add("is-armed");
      deleteBtn.textContent = "Click again to delete";
      deleteArmTimer = setTimeout(() => {
        deleteArmed = false;
        deleteArmTimer = null;
        deleteBtn.classList.remove("is-armed");
        deleteBtn.textContent = "Delete layout";
      }, 3500);
      return;
    }

    if (deleteArmTimer) {
      clearTimeout(deleteArmTimer);
      deleteArmTimer = null;
    }
    deleteArmed = false;
    syncDraftFromDom();
    const remaining = editDraft.filter((item) => item.id !== editDeckId);
    void commitDecks(remaining, {
      busyLabel: "Deleting…",
      switchToDeckId: remaining[0]?.id || null,
      successMessage: `Layout "${deck.name}" deleted.`,
    });
  }

  // ---------------------------------------------------------------------------
  // Scenes editor
  // ---------------------------------------------------------------------------

  function syncSceneDraftFromDom() {
    if (!sceneDraft) return;
    for (const card of $$("#scenes-list .scene-edit-card")) {
      const scene = sceneDraft.find((item) => item.id === card.dataset.sceneId);
      if (!scene) continue;
      const nameInput = $('[data-field="scene-name"]', card);
      if (nameInput) scene.name = nameInput.value;
      scene.padIds = $$(".scene-pad-chip.is-picked:not(.scene-slider-chip)", card).map((chip) => chip.dataset.padId);
      if (scene.sliders) {
        const saved = scene.sliders;
        scene.sliders = $$(".scene-slider-chip.is-picked", card)
          .map((chip) => saved.find((item) => item.deckId === chip.dataset.deckId && item.controlId === chip.dataset.sliderId))
          .filter(Boolean);
      }
    }
  }

  function sceneSliderChipHtml(deck, control, pickedValue) {
    const picked = pickedValue !== null && pickedValue !== undefined;
    const shown = picked ? `${Math.round((Number(pickedValue) / 127) * 100)}%` : "";
    return `<button type="button" class="scene-pad-chip scene-slider-chip${picked ? " is-picked" : ""}" data-deck-id="${escapeHtml(deck.id)}" data-slider-id="${escapeHtml(control.id)}" aria-pressed="${picked}">${escapeHtml(control.label)}${picked ? `<span class="scene-slider-value mono">${shown}</span>` : ""}</button>`;
  }

  function renderScenesDialog() {
    const list = $("#scenes-list");
    const addBtn = $("#scene-add");
    if (!list || !sceneDraft) return;
    const max = Number(state?.maxScenes) || MAX_SCENES;

    if (sceneDraft.length === 0) {
      list.innerHTML =
        '<p class="scenes-empty">No scenes yet. Add a scene, name it, then tap the pads it should fire. For example, Scene 1 can fire pad 1, 5, and 9 together.</p>';
    } else {
      list.innerHTML = sceneDraft
        .map((scene) => {
          const picked = new Set(scene.padIds);
          const groups = (state?.decks || [])
            .map((deck) => {
              const deckPads = deck.controls.filter((control) => control.type === "pad");
              if (deckPads.length === 0) return "";
              const chips = deckPads
                .map(
                  (control) =>
                    `<button type="button" class="scene-pad-chip${picked.has(control.id) ? " is-picked" : ""}" data-pad-id="${escapeHtml(control.id)}" aria-pressed="${picked.has(control.id)}">${escapeHtml(control.label)}</button>`,
                )
                .join("");
              return `<div class="scene-pad-group">
                <span class="scene-pad-group-label">${escapeHtml(deck.name)}</span>
                ${chips}
              </div>`;
            })
            .join("");
          const savedSliders = new Map((scene.sliders || []).map((item) => [`${item.deckId}:${item.controlId}`, item.value]));
          const sliderGroups = (state?.decks || [])
            .map((deck) => {
              const deckSliders = deck.controls.filter((control) => (control.type === "fader" || control.type === "knob") && !control.locked);
              if (deckSliders.length === 0) return "";
              const chips = deckSliders
                .map((control) => sceneSliderChipHtml(deck, control, savedSliders.get(`${deck.id}:${control.id}`) ?? null))
                .join("");
              return `<div class="scene-pad-group">
                <span class="scene-pad-group-label">${escapeHtml(deck.name)}</span>
                ${chips}
              </div>`;
            })
            .join("");
          return `<div class="scene-edit-card" data-scene-id="${escapeHtml(scene.id)}">
            <div class="scene-edit-head">
              <span class="type-pill type-pad">SCENE</span>
              <input class="text-input" type="text" data-field="scene-name" value="${escapeHtml(scene.name)}" maxlength="28" autocomplete="off" aria-label="Scene name">
              <button type="button" class="icon-btn square" data-action="remove-scene" aria-label="Remove ${escapeHtml(scene.name)}" title="Remove scene">${TRASH_ICON}</button>
            </div>
            <div class="scene-pad-picker">${groups || '<p class="scenes-empty">Add pads to a layout first.</p>'}</div>
            ${sliderGroups ? `<div class="scene-pad-picker scene-slider-picker">
              <p class="hint">Sliders: tap one to save its current value in this scene.</p>
              ${sliderGroups}
            </div>` : ""}
          </div>`;
        })
        .join("");
    }

    addBtn.disabled = scenesBusy || sceneDraft.length >= max;
    $("#scenes-error").hidden = true;
  }

  function openScenesDialog() {
    if (!state) return;
    sceneDraft = (state.scenes || []).map((scene) => ({
      id: scene.id,
      name: scene.name,
      padIds: [...scene.padIds],
      sliders: (scene.sliders || []).map((item) => ({ ...item })),
    }));
    renderScenesDialog();
    const dialog = $("#scenes-dialog");
    if (!dialog.open) dialog.showModal();
  }

  function addDraftScene() {
    if (!sceneDraft || scenesBusy) return;
    const max = Number(state?.maxScenes) || MAX_SCENES;
    if (sceneDraft.length >= max) return;
    syncSceneDraftFromDom();
    const names = new Set(sceneDraft.map((scene) => scene.name.trim().toLowerCase()));
    let number = sceneDraft.length + 1;
    let name = `Scene ${number}`;
    while (names.has(name.toLowerCase())) {
      number += 1;
      name = `Scene ${number}`;
    }
    const id = makeDraftId(
      "s",
      sceneDraft.map((scene) => scene.id),
    );
    sceneDraft.push({ id, name, padIds: [], sliders: [] });
    renderScenesDialog();
    const card = $$("#scenes-list .scene-edit-card").find((item) => item.dataset.sceneId === id);
    if (card) {
      card.classList.add("is-new");
      card.scrollIntoView({ block: "nearest" });
      const input = $('[data-field="scene-name"]', card);
      if (input) {
        input.focus();
        input.select();
      }
    }
  }

  function handleScenesListClick(event) {
    if (!sceneDraft || scenesBusy) return;
    const removeBtn = event.target.closest('[data-action="remove-scene"]');
    if (removeBtn) {
      const card = removeBtn.closest(".scene-edit-card");
      if (!card) return;
      syncSceneDraftFromDom();
      sceneDraft = sceneDraft.filter((scene) => scene.id !== card.dataset.sceneId);
      renderScenesDialog();
      return;
    }
    const sliderChip = event.target.closest(".scene-slider-chip");
    if (sliderChip) {
      const card = sliderChip.closest(".scene-edit-card");
      if (!card) return;
      const scene = sceneDraft.find((item) => item.id === card.dataset.sceneId);
      if (!scene) return;
      const deckId = sliderChip.dataset.deckId;
      const controlId = sliderChip.dataset.sliderId;
      const deck = findDeck(deckId);
      const control = deck?.controls.find((item) => item.id === controlId);
      if (!deck || !control) return;
      scene.sliders = scene.sliders || [];
      const index = scene.sliders.findIndex((item) => item.deckId === deckId && item.controlId === controlId);
      if (index >= 0) {
        scene.sliders.splice(index, 1);
        sliderChip.outerHTML = sceneSliderChipHtml(deck, control, null);
      } else if (control.locked) {
        toast(`"${control.label}" is locked. Unlock it to save its value in a scene.`, "error", "scene-slider-locked");
        return;
      } else if (scene.sliders.length >= MAX_SCENE_SLIDERS) {
        toast(`A scene can save up to ${MAX_SCENE_SLIDERS} sliders.`, "error", "scene-slider-max");
        return;
      } else {
        const value = clamp(Math.round(Number(control.value) || 0), 0, 127);
        scene.sliders.push({ deckId, controlId, value });
        sliderChip.outerHTML = sceneSliderChipHtml(deck, control, value);
      }
      $("#scenes-error").hidden = true;
      return;
    }
    const chip = event.target.closest(".scene-pad-chip");
    if (!chip) return;
    const card = chip.closest(".scene-edit-card");
    if (!card) return;
    const scene = sceneDraft.find((item) => item.id === card.dataset.sceneId);
    if (!scene) return;
    const padId = chip.dataset.padId;
    if (scene.padIds.includes(padId)) {
      scene.padIds = scene.padIds.filter((id) => id !== padId);
      chip.classList.remove("is-picked");
      chip.setAttribute("aria-pressed", "false");
    } else {
      scene.padIds.push(padId);
      chip.classList.add("is-picked");
      chip.setAttribute("aria-pressed", "true");
    }
    $("#scenes-error").hidden = true;
  }

  function handleScenesListInput(event) {
    if (!sceneDraft) return;
    if (!event.target?.dataset?.field) return;
    syncSceneDraftFromDom();
    $("#scenes-error").hidden = true;
  }

  async function handleScenesSubmit(event) {
    event.preventDefault();
    if (!sceneDraft || scenesBusy) return;
    syncSceneDraftFromDom();
    scenesBusy = true;
    const saveBtn = $("#scenes-save");
    const errorEl = $("#scenes-error");
    saveBtn.disabled = true;
    saveBtn.textContent = "Saving…";
    errorEl.hidden = true;

    try {
      const res = await apiFetch("/api/config", { method: "PUT", body: { scenes: sceneDraft } });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok || !res.data?.ok) {
        errorEl.textContent = res.data?.error || "Could not save the scenes.";
        errorEl.hidden = false;
        return;
      }
      applyState(res.data.state);
      const dialog = $("#scenes-dialog");
      if (dialog.open) dialog.close();
      toast("Scenes saved.", "success");
    } catch {
      errorEl.textContent = "Cannot reach the desktop app. Check that VoidCTRL is still open.";
      errorEl.hidden = false;
    } finally {
      scenesBusy = false;
      saveBtn.disabled = false;
      saveBtn.textContent = "Save scenes";
    }
  }

  function resetScenesState() {
    sceneDraft = null;
    const errorEl = $("#scenes-error");
    if (errorEl) errorEl.hidden = true;
  }

  // ---------------------------------------------------------------------------
  // Setup, help, copy, toasts
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Settings hub: connection, outputs, themes, general
  // ---------------------------------------------------------------------------

  const THEMES = [
    { id: "void", name: "Void", hint: "Purple glow on deep black.", swatch: ["#b388ff", "#2f6b4f"] },
    { id: "ocean", name: "Ocean", hint: "Blue and teal, cool and calm.", swatch: ["#4aa8ff", "#5fd6c8"] },
    { id: "ember", name: "Ember", hint: "Warm orange and red tones.", swatch: ["#ff8a4c", "#ffbe7a"] },
    { id: "mono", name: "Mono", hint: "Clean grey and white.", swatch: ["#e2e6ec", "#9fb4c9"] },
  ];
  const THEME_KEY = "voidctrl.theme.v1";

  function applyTheme() {
    if (currentTheme === "void") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = currentTheme;
  }

  function loadTheme() {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (THEMES.some((item) => item.id === saved)) currentTheme = saved;
    } catch {
      currentTheme = "void";
    }
    applyTheme();
  }

  function setTheme(id) {
    if (!THEMES.some((item) => item.id === id)) return;
    currentTheme = id;
    try {
      localStorage.setItem(THEME_KEY, id);
    } catch {
      // Ignore storage errors.
    }
    applyTheme();
    renderSettings();
    const theme = THEMES.find((item) => item.id === id);
    if (theme) toast(`Theme: ${theme.name}.`, "success", "theme", 1800);
  }

  function openSettingsDialog(tab) {
    if (tab) settingsTab = tab;
    // Check again each time Settings opens, unless an update is running.
    if (updateBusy === null) {
      updateInfo = null;
      updateCheck = null;
    }
    renderSettings();
    const dialog = $("#settings-dialog");
    if (dialog && !dialog.open) dialog.showModal();
  }

  function settingsTabButtonState() {
    for (const btn of $$("#settings-dialog [data-settings-tab]")) {
      const active = btn.dataset.settingsTab === settingsTab;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
      btn.tabIndex = active ? 0 : -1;
    }
  }

  function renderSettings() {
    const body = $("#settings-body");
    if (!body || !state) return;
    settingsTabButtonState();
    if (settingsTab === "outputs") body.innerHTML = settingsOutputsHtml();
    else if (settingsTab === "themes") body.innerHTML = settingsThemesHtml();
    else if (settingsTab === "general") {
      body.innerHTML = settingsGeneralHtml();
      void loadProjects();
    } else body.innerHTML = settingsConnectionHtml();
    const downloads = $("#settings-downloads");
    if (downloads) downloads.hidden = STANDALONE;
  }

  function settingsConnectionHtml() {
    if (STANDALONE) {
      const target = currentTarget();
      const host = state.osc?.host || "";
      const port = state.osc?.port || defaultOscPort(target);
      const statusLine = !host.trim()
        ? "Enter the IP address of your PC (for example 192.168.1.20)."
        : state.osc?.error
          ? `<span class="danger-text">${escapeHtml(state.osc.error)}</span>`
          : `OSC to <strong>${escapeHtml(host)}:${port}</strong>`;
      return `<p class="setup-tip">Standalone mode. This phone sends OSC directly to your PC. No desktop app is needed.</p>
        <label class="field-label" for="set-osc-host">PC IP address</label>
        <input id="set-osc-host" class="text-input" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="192.168.1.20" value="${escapeHtml(host)}">
        <label class="field-label" for="set-osc-port">OSC port</label>
        <input id="set-osc-port" class="text-input" type="text" inputmode="numeric" autocomplete="off" placeholder="${defaultOscPort(target)}" value="${escapeHtml(port)}">
        <div class="setup-row"><span class="setup-label">Status</span><span>${statusLine}</span></div>
        <button type="button" class="btn btn-primary btn-wide" id="set-save-connection">Save connection</button>
        <button type="button" class="btn btn-ghost btn-wide" id="set-switch-mode">Switch mode</button>
        <p class="setup-tip">Keep this phone and your PC on the same Wi-Fi. You can find the PC IP address in the desktop app, or in your Wi-Fi settings.</p>
        <p class="setup-tip">Target software, ports and extra OSC apps are in <strong>Outputs</strong>.</p>`;
    }
    if (!isLocal) {
      return `<div class="setup-row"><span class="setup-label">Paired with</span><strong>${escapeHtml(state.hostname)}</strong></div>
        <div class="setup-row"><span class="setup-label">Connection</span><span>${wsOpen ? "Connected to the desktop app." : "Reconnecting to the desktop app…"}</span></div>
        <p class="setup-tip">Output settings for this session are on the desktop app. Open Settings there to change the target, output type and ports.</p>`;
    }
    const urls = state.pairing?.urls || [];
    const selected = urls.length ? urls[Math.min(Math.max(networkIndex, 0), urls.length - 1)] : null;
    let html = `<div class="setup-row"><span class="setup-label">This PC</span><strong>${escapeHtml(state.hostname)}</strong></div>
      <div class="setup-row"><span class="setup-label">Desktop app</span><span>${wsOpen ? "Running" : "Linking…"}</span></div>`;
    if (selected) {
      html += `<div class="settings-block">
        <h3>Phone remote</h3>
        <div class="pair-grid">
          <div class="qr-box" aria-label="QR code for the phone remote">${selected.qrSvg || ""}</div>
          <div class="pair-info">
            <p class="pair-lead">Scan with your phone camera, or open the link.</p>
            <p class="pair-url mono">${escapeHtml(selected.url.split("#")[0])}</p>
            <button type="button" class="btn btn-small" id="set-copy-link">Copy phone link</button>
          </div>
        </div>
        <div class="pair-code-row"><span class="pair-code-label">Pairing code</span><strong class="pair-code mono">${escapeHtml(state.pairing.code)}</strong></div>
        ${
          urls.length > 1
            ? `<select id="set-network-select" class="select-input sub-select" aria-label="Network address for the phone link">${urls
                .map(
                  (item, index) =>
                    `<option value="${index}"${index === networkIndex ? " selected" : ""}>${escapeHtml(item.label)} — ${escapeHtml(item.address)}</option>`,
                )
                .join("")}</select>`
            : ""
        }
        <p class="hint">Keep the phone and this PC on the same Wi-Fi.</p>
      </div>`;
    } else {
      html += '<p class="setup-tip">Connect this computer to Wi-Fi or Ethernet. The phone link appears here.</p>';
    }
    return html;
  }

  function settingsOutputsHtml() {
    const midi = state.midi;
    const protocol = currentProtocol();
    const target = currentTarget();
    if (!isLocal) {
      let outputLine;
      if (protocol === "osc") {
        outputLine = state.osc?.error
          ? `<span class="danger-text">${escapeHtml(state.osc.error)}</span>`
          : `OSC to <strong>${escapeHtml(state.osc?.host || "127.0.0.1")}:${state.osc?.port || defaultOscPort()}</strong>`;
      } else if (midi.connected) {
        outputLine = `MIDI live on <strong>${escapeHtml(midi.openPortName)}</strong> · channel ${midi.channel}`;
      } else {
        outputLine = "No MIDI port is selected on the desktop app.";
      }
      return `<div class="setup-row"><span class="setup-label">Target software</span><strong>${escapeHtml(TARGET_LABELS[target])}</strong></div>
        <div class="setup-row"><span class="setup-label">Output</span><span>${outputLine}</span></div>
        <p class="setup-tip">Change outputs on the desktop app. This phone remote uses the settings from the desktop app.</p>
        <p class="setup-tip">${escapeHtml(targetHintText(target, protocol))}</p>`;
    }
    const host = state.osc?.host || (STANDALONE ? "" : "127.0.0.1");
    const port = state.osc?.port || defaultOscPort(target);
    let html = `<span class="field-label">Target software</span>
      <div class="target-switch" role="group" aria-label="Target software">
        ${["resolume", "madmapper", "other"]
          .map(
            (id) =>
              `<button type="button" class="target-btn${target === id ? " is-active" : ""}" data-set-target="${id}" aria-pressed="${target === id}">${TARGET_LABELS[id]}</button>`,
          )
          .join("")}
      </div>
      <p class="hint">${escapeHtml(targetHintText(target, protocol))}</p>`;
    if (!STANDALONE) {
      html += `<span class="field-label">Output type</span>
        <div class="target-switch" role="group" aria-label="Output type">
          <button type="button" class="target-btn${protocol === "midi" ? " is-active" : ""}" data-set-protocol="midi" aria-pressed="${protocol === "midi"}">MIDI</button>
          <button type="button" class="target-btn${protocol === "osc" ? " is-active" : ""}" data-set-protocol="osc" aria-pressed="${protocol === "osc"}">OSC</button>
        </div>`;
      if (protocol === "midi") {
        const ports = midi.ports || [];
        const selected = midi.selectedPortName || "";
        let options = `<option value="">${escapeHtml(midi.autoPortName ? `Auto — ${midi.autoPortName}` : "Auto — find loopMIDI port")}</option>`;
        if (selected && !ports.some((port) => port.name === selected)) {
          options += `<option value="${escapeHtml(selected)}" selected>${escapeHtml(selected)} (not found)</option>`;
        }
        options += ports
          .map(
            (port) =>
              `<option value="${escapeHtml(port.name)}"${port.name === selected ? " selected" : ""}>${escapeHtml(port.name)}</option>`,
          )
          .join("");
        html += `<div class="settings-block">
          <h3>MIDI</h3>
          <label class="field-label" for="set-port-select">Output port</label>
          <div class="select-row">
            <select id="set-port-select" class="select-input"${midi.supported ? "" : " disabled"}>${options}</select>
            <button type="button" id="set-refresh-ports" class="icon-btn square" aria-label="Refresh MIDI ports" title="Refresh MIDI ports">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 6.3M20 4v7h-7" /></svg>
            </button>
          </div>
          <p class="hint">${midiNoteHtml(midi)}</p>
          <label class="field-label" for="set-channel-select">MIDI channel</label>
          <select id="set-channel-select" class="select-input"${midi.supported ? "" : " disabled"}>
            ${Array.from({ length: 16 }, (_, index) => `<option value="${index + 1}"${midi.channel === index + 1 ? " selected" : ""}>Channel ${index + 1}</option>`).join("")}
          </select>
          <p class="hint">Pads send Note On, then Note Off 80 ms later. Faders send CC values.</p>
        </div>`;
      }
    }
    const destinations = state.destinations || [];
    const destSummary =
      destinations.length > 0
        ? `Sends can go to: ${destinations.map((item) => `${escapeHtml(item.name)} (${escapeHtml(item.host)}:${item.port})`).join(" · ")}.`
        : "No extra apps yet. Add one so one control can send to several programs.";
    html += `<div class="settings-block">
      <h3>OSC</h3>
      <label class="field-label" for="set-osc-host">OSC host</label>
      <input id="set-osc-host" class="text-input" type="text" inputmode="url" autocomplete="off" spellcheck="false" placeholder="${STANDALONE ? "192.168.1.20" : "127.0.0.1"}" value="${escapeHtml(host)}">
      <label class="field-label" for="set-osc-port">OSC port</label>
      <input id="set-osc-port" class="text-input" type="number" inputmode="numeric" min="1" max="65535" step="1" placeholder="${defaultOscPort(target)}" value="${escapeHtml(port)}">
      <p class="hint">${oscNoteHtml(state.osc)}</p>
      ${STANDALONE ? '<button type="button" class="btn btn-primary btn-wide" id="set-save-connection">Save connection</button>' : ""}
      <p class="hint">Pads send <span class="mono">/voidctrl/cue/&lt;number&gt;</span> with value 1. Faders send <span class="mono">/voidctrl/fader/&lt;number&gt;</span> from 0 to 1. Change addresses in the OSC panel: right-click a control, then <strong>OSC messages &amp; macros…</strong>.</p>
    </div>
    <div class="settings-block">
      <h3>Extra apps</h3>
      <p class="hint">${destSummary}</p>
      <button type="button" class="btn btn-small" id="set-dest-btn">Manage extra apps…</button>
    </div>`;
    return html;
  }

  function settingsThemesHtml() {
    const cards = THEMES.map((theme) => {
      const active = currentTheme === theme.id;
      return `<button type="button" class="theme-card${active ? " is-active" : ""}" data-set-theme="${theme.id}" aria-pressed="${active}">
        <span class="theme-swatch" style="--sw1:${theme.swatch[0]};--sw2:${theme.swatch[1]}" aria-hidden="true"></span>
        <span class="theme-copy"><strong>${escapeHtml(theme.name)}</strong><span>${escapeHtml(theme.hint)}</span></span>
      </button>`;
    }).join("");
    return `<p class="setup-tip">Pick the colours of the app. Themes stay on this device.</p>
      <div class="theme-grid">${cards}</div>`;
  }

  function settingsUpdatesHtml() {
    if (!updateInfo) {
      if (!updateLoading) {
        updateLoading = true;
        void loadUpdateInfo();
      }
      return `<div class="settings-block"><h3>Updates</h3><p class="hint">Checking the update tool…</p></div>`;
    }
    if (updateInfo.error) {
      return `<div class="settings-block"><h3>Updates</h3><p class="hint danger-text">Could not read the update status.</p>
        <button type="button" class="btn btn-small" id="set-update-refresh">Try again</button></div>`;
    }
    const info = updateInfo;
    if (!info.packaged) {
      return `<div class="settings-block"><h3>Updates</h3><p class="hint">Updates work in the desktop app (VoidCTRL.exe). This page runs from the source folder.</p></div>`;
    }
    const busy = updateBusy !== null;
    const build = info.build && info.build !== "unknown" ? ` · build ${escapeHtml(info.build)}` : "";
    const nowLabel = updateBusy === "download" ? "Downloading…" : updateBusy === "install" ? "Restarting…" : "Update now";
    const messageClass = updateMessage && updateMessage.kind === "error" ? "hint danger-text" : "hint";
    const status = `<p class="${messageClass}" id="set-update-status"${updateMessage ? "" : " hidden"}>${updateMessage ? escapeHtml(updateMessage.text) : ""}</p>`;
    const locked = busy || info.restarting;
    return `<div class="settings-block">
      <h3>Updates</h3>
      <div class="settings-row">
        <div class="settings-row-copy"><strong>VoidCtrl ${escapeHtml(info.version || "")}${build}</strong><span>An update replaces only the app file. Your data folder, layouts, rig and scenes stay the same.</span></div>
        <button type="button" class="btn btn-small btn-primary" id="set-update-now"${locked ? " disabled" : ""}>${nowLabel}</button>
      </div>
      ${updateCheckHtml()}
      <label class="field-label" for="set-update-url">Update link</label>
      <div class="update-link-row">
        <input id="set-update-url" class="text-input" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(info.defaultUpdateUrl || "")}" value="${escapeHtml(info.updateUrl || "")}">
        <button type="button" class="btn btn-small" id="set-update-save"${locked ? " disabled" : ""}>Save link</button>
      </div>
      <p class="hint">Update now downloads VoidCTRL.exe from this link. The default link is the exe in the GitHub repo. Clear the field to use the default link.</p>
      <div class="settings-row">
        <div class="settings-row-copy"><strong>Downloaded file?</strong><span>Pick a VoidCTRL.exe you downloaded, for example from the chat.</span></div>
        <button type="button" class="btn btn-small" id="set-update-file-btn"${locked ? " disabled" : ""}>Install from file</button>
        <input id="set-update-file" type="file" accept=".exe" hidden>
      </div>
      ${info.hasPublicFolder ? '<p class="hint danger-text">A public folder sits next to the app. Old web files in it can hide the new version. Delete or update that folder.</p>' : ""}
      ${status}
    </div>`;
  }

  function updateCheckView() {
    if (!updateCheck || updateCheck.state === "checking") {
      return { text: "Checking for the latest version…", kind: "info" };
    }
    if (updateCheck.state === "error") {
      return { text: updateCheck.error || "Could not check for the latest version.", kind: "error" };
    }
    if (updateCheck.upToDate) {
      const version = updateCheck.latestVersion ? ` (${updateCheck.latestVersion})` : "";
      return { text: `You have the latest version${version}.`, kind: "ok" };
    }
    return { text: `A new version is ready: ${updateCheck.latestVersion}. Tap Update now to install it.`, kind: "info" };
  }

  function updateCheckHtml() {
    const view = updateCheckView();
    const cls = view.kind === "error" ? "hint danger-text" : "hint";
    return `<p class="${cls}" id="set-update-check">${escapeHtml(view.text)}</p>`;
  }

  /** Changes only the check line, so the link field keeps the typed text. */
  function refreshUpdateCheckLine() {
    const el = $("#set-update-check");
    if (!el) return;
    const view = updateCheckView();
    el.className = view.kind === "error" ? "hint danger-text" : "hint";
    el.textContent = view.text;
  }

  // Asks the app to compare its own file with the version file in the update link.
  async function checkLatestVersion() {
    if (!updateInfo || updateInfo.error || !updateInfo.packaged || updateInfo.restarting) return;
    if (updateCheck && updateCheck.state === "checking") return;
    updateCheck = { state: "checking" };
    refreshUpdateCheckLine();
    try {
      const res = await apiFetch("/api/update/check");
      if (res.ok && res.data && res.data.ok) {
        updateCheck = {
          state: "done",
          upToDate: !!res.data.upToDate,
          latestVersion: typeof res.data.latestVersion === "string" ? res.data.latestVersion : "",
        };
      } else {
        const message = res.data && typeof res.data.error === "string" ? res.data.error : "";
        updateCheck = { state: "error", error: message || "Could not check for the latest version." };
      }
    } catch {
      updateCheck = { state: "error", error: "Could not check for the latest version." };
    }
    refreshUpdateCheckLine();
  }

  async function loadUpdateInfo() {
    try {
      updateLoading = true;
      const res = await apiFetch("/api/update/status");
      if (res.ok && res.data && res.data.ok) updateInfo = res.data;
      else updateInfo = { error: true };
    } catch {
      updateInfo = { error: true };
    } finally {
      updateLoading = false;
    }
    if (updateInfo && !updateInfo.error && updateInfo.packaged && !updateInfo.restarting) {
      updateCheck = null;
      void checkLatestVersion();
    }
    if (settingsTab === "general") renderSettings();
  }

  function showUpdateMessage(text, kind, busy = null) {
    updateBusy = busy;
    updateMessage = text ? { text, kind: kind || "info" } : null;
    if (settingsTab === "general") renderSettings();
  }

  let updatePollTimer = 0;

  function stopUpdatePolling() {
    if (updatePollTimer) clearInterval(updatePollTimer);
    updatePollTimer = 0;
  }

  function formatMegabytes(bytes) {
    return `${Math.max(0, Math.round(bytes / 1048576))} MB`;
  }

  /** Changes only the status line, so the link field keeps the typed text. */
  function setUpdateProgressText(text) {
    if (updateMessage) updateMessage.text = text;
    const el = $("#set-update-status");
    if (el) {
      el.textContent = text;
      el.hidden = false;
    }
  }

  // Shows how many MB have arrived, and lets the user see that the update moves.
  function startUpdatePolling(verb) {
    stopUpdatePolling();
    updatePollTimer = setInterval(async () => {
      try {
        const res = await apiFetch("/api/update/status");
        const dl = res.ok && res.data && res.data.ok ? res.data.download : null;
        if (!dl || !dl.active || updateBusy === null || updateBusy === "install") return;
        const got = formatMegabytes(dl.received || 0);
        const all = dl.total > 0 ? ` of ${formatMegabytes(dl.total)}` : "";
        setUpdateProgressText(`${verb} ${got}${all}. This can take a minute.`);
      } catch {
        // The app may be restarting. The main request reports the result.
      }
    }, 1000);
  }

  async function saveUpdateLink() {
    const input = $("#set-update-url");
    const value = (input && input.value ? input.value : "").trim();
    const ok = await saveConfig({ updateUrl: value });
    if (!ok) return;
    updateInfo = null;
    updateCheck = null;
    updateMessage = { text: value ? "Update link saved." : "Update link reset to the default." };
    if (settingsTab === "general") renderSettings();
  }

  async function handleUpdateResponse(response) {
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!response.ok || !data || !data.ok) {
      const error = data && typeof data.error === "string" && data.error ? data.error : "The update did not work.";
      showUpdateMessage(error, "error");
      return;
    }
    if (data.upToDate) {
      const message = data.message || "You already have the latest version.";
      updateCheck = {
        state: "done",
        upToDate: true,
        latestVersion: updateCheck && updateCheck.latestVersion ? updateCheck.latestVersion : "",
      };
      showUpdateMessage(message);
      toast(message, "success", "update", 3000);
      return;
    }
    try {
      sessionStorage.setItem(UPDATE_FLAG, "1");
    } catch {
      // Ignore storage errors.
    }
    updateBusy = "install";
    updateMessage = { text: data.message || "VoidCtrl is installing the update and will restart in a moment." };
    renderSettings();
    toast("VoidCtrl is restarting with the new version.", "success", "update", 4000);
  }

  async function startUpdateFromLink() {
    if (updateBusy) return;
    updateBusy = "download";
    updateMessage = { text: "Downloading the new version. This can take a minute." };
    renderSettings();
    startUpdatePolling("Downloading…");
    // The server stops a stalled download after 4 minutes. This is the last guard.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 260_000);
    try {
      const res = await fetch("/api/update/install", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ source: "link" }),
        cache: "no-store",
        signal: controller.signal,
      });
      await handleUpdateResponse(res);
    } catch {
      if (controller.signal.aborted) {
        showUpdateMessage("The update took too long. Check the internet connection and try again.", "error");
      } else {
        showUpdateMessage("Cannot reach VoidCtrl. It may be restarting. Check the app, then try again.", "error");
      }
    } finally {
      clearTimeout(timer);
      stopUpdatePolling();
    }
  }

  async function startUpdateFromFile(file) {
    if (updateBusy) return;
    if (!/\.exe$/i.test(file.name || "")) {
      showUpdateMessage("Choose the VoidCTRL.exe file you downloaded.", "error");
      return;
    }
    updateBusy = "upload";
    updateMessage = { text: "Installing the new version…" };
    renderSettings();
    startUpdatePolling("Installing…");
    try {
      const res = await fetch("/api/update/install", {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: file,
        cache: "no-store",
      });
      await handleUpdateResponse(res);
    } catch {
      showUpdateMessage("Cannot reach VoidCtrl. It may be restarting. Check the app, then try again.", "error");
    } finally {
      stopUpdatePolling();
    }
  }

  // After an update restart, the page reconnects to the new copy.
  function markUpdateIfRestarted() {
    try {
      if (sessionStorage.getItem(UPDATE_FLAG) !== "1") return;
      sessionStorage.removeItem(UPDATE_FLAG);
    } catch {
      return;
    }
    updateBusy = null;
    updateInfo = null;
    updateCheck = null;
    updateMessage = { text: "VoidCtrl updated to the new version." };
    toast("VoidCtrl updated to the new version.", "success", "update", 4000);
    const dialog = $("#settings-dialog");
    if (dialog && dialog.open && settingsTab === "general") {
      updateLoading = false;
      renderSettings();
    }
  }

  function formatProjectDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "Saved in VoidCTRL";
    return `Saved ${date.toLocaleDateString()} ${date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  }

  async function loadProjects(force = false) {
    if (savedProjectsLoading) return;
    if (savedProjects !== null && !force) return;
    savedProjectsLoading = true;
    try {
      const res = await apiFetch("/api/projects");
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      savedProjects = res.ok && res.data?.ok && Array.isArray(res.data.projects) ? res.data.projects : [];
    } catch {
      savedProjects = [];
    } finally {
      savedProjectsLoading = false;
    }
    if (settingsTab === "general" && $("#settings-body")) renderSettings();
  }

  function settingsProjectsHtml() {
    const list = savedProjects || [];
    const busy = projectBusy;
    const rows = list.length
      ? list
          .map((item) => {
            const armed = projectDeleteArmed === item.name;
            return `<div class="settings-row">
              <div class="settings-row-copy"><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(formatProjectDate(item.savedAt))}</span></div>
              <div class="project-actions">
                <button type="button" class="btn btn-small" data-project-open="${escapeHtml(item.name)}"${busy ? " disabled" : ""}>Open</button>
                <button type="button" class="btn btn-small btn-ghost" data-project-delete="${escapeHtml(item.name)}"${busy ? " disabled" : ""}>${armed ? "Tap again" : "Delete"}</button>
              </div>
            </div>`;
          })
          .join("")
      : `<p class="hint">${savedProjects === null ? "Loading saved projects…" : "No saved projects yet."}</p>`;
    const where = STANDALONE ? "Projects stay on this phone." : "Projects are saved in the VoidCTRL data folder on this PC.";
    return `<div class="settings-block">
      <h3>Projects</h3>
      <p class="hint">Save your layouts, scenes, OSC mappings and outputs under a name. Open a project later to switch back to it. ${where}</p>
      <div class="update-link-row">
        <input id="set-project-name" class="text-input" type="text" maxlength="${PROJECT_NAME_MAX}" autocomplete="off" spellcheck="false" placeholder="Project name">
        <button type="button" class="btn btn-small btn-primary" id="set-project-save"${busy ? " disabled" : ""}>Save project</button>
      </div>
      ${list.length ? `<p class="hint">Saved projects</p>${rows}` : rows}
    </div>`;
  }

  function projectConfigPatch(project) {
    if (!project || typeof project !== "object" || Array.isArray(project)) return null;
    if (project.app !== "voidctrl" || project.kind !== "project") return null;
    if (!Array.isArray(project.decks) || project.decks.length < 1) return null;
    const patch = { decks: project.decks };
    if (project.target === "resolume" || project.target === "madmapper" || project.target === "other") {
      patch.target = project.target;
    }
    if (project.protocol === "midi" || project.protocol === "osc") patch.protocol = project.protocol;
    const host = typeof project.oscHost === "string" ? project.oscHost.trim() : "";
    if (host && !/\s/.test(host)) patch.oscHost = host;
    const port = Number(project.oscPort);
    if (Number.isInteger(port) && port >= 1 && port <= 65535) patch.oscPort = port;
    if (Array.isArray(project.scenes)) patch.scenes = project.scenes;
    if (Array.isArray(project.destinations)) patch.destinations = project.destinations;
    return patch;
  }

  async function saveCurrentProject() {
    if (projectBusy || !state) return;
    const input = $("#set-project-name");
    const name = cleanProjectName(input ? input.value : "");
    if (!name) {
      toast("Enter a project name. Use letters, numbers, spaces, dashes or underscores.", "error", "project-name");
      if (input) input.focus();
      return;
    }
    projectBusy = true;
    try {
      const res = await apiFetch("/api/projects/save", { method: "POST", body: { name } });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok || !res.data?.ok) {
        toast(res.data?.error || "Could not save the project.", "error", "project-save");
        return;
      }
      savedProjects = res.data.projects || [];
      if (input) input.value = "";
      toast(`Project "${name}" saved.`, "success", "project-save");
    } catch {
      toast("Cannot reach the desktop app. Check that VoidCTRL is still open.", "error", "project-save");
    } finally {
      projectBusy = false;
      if (settingsTab === "general" && $("#settings-body")) renderSettings();
    }
  }

  async function openSavedProject(name) {
    if (projectBusy || !state) return;
    projectBusy = true;
    try {
      const res = await apiFetch("/api/projects/open", { method: "POST", body: { name } });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok || !res.data?.ok || !res.data.project) {
        toast(res.data?.error || "Could not open the project.", "error", "project-open");
        return;
      }
      const patch = projectConfigPatch(res.data.project);
      if (!patch) {
        toast("That project is not valid. Save it again with this version.", "error", "project-open");
        return;
      }
      const saved = await apiFetch("/api/config", { method: "PUT", body: patch });
      if (saved.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!saved.ok || !saved.data?.ok) {
        toast(saved.data?.error || "Could not load the project.", "error", "project-open");
        return;
      }
      applyState(saved.data.state);
      toast(`Project "${name}" opened.`, "success", "project-open");
    } catch {
      toast("Cannot reach the desktop app. Check that VoidCTRL is still open.", "error", "project-open");
    } finally {
      projectBusy = false;
      if (settingsTab === "general" && $("#settings-body")) renderSettings();
    }
  }

  async function deleteSavedProject(name) {
    if (projectBusy || !state) return;
    if (projectDeleteArmed !== name) {
      projectDeleteArmed = name;
      clearTimeout(projectDeleteTimer);
      projectDeleteTimer = setTimeout(() => {
        projectDeleteArmed = "";
        if (settingsTab === "general" && $("#settings-body")) renderSettings();
      }, 3000);
      renderSettings();
      return;
    }
    clearTimeout(projectDeleteTimer);
    projectDeleteArmed = "";
    projectBusy = true;
    try {
      const res = await apiFetch("/api/projects/delete", { method: "POST", body: { name } });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok || !res.data?.ok) {
        toast(res.data?.error || "Could not delete the project.", "error", "project-delete");
        return;
      }
      savedProjects = res.data.projects || [];
      toast(`Project "${name}" deleted.`, "success", "project-delete");
    } catch {
      toast("Cannot reach the desktop app. Check that VoidCTRL is still open.", "error", "project-delete");
    } finally {
      projectBusy = false;
      if (settingsTab === "general" && $("#settings-body")) renderSettings();
    }
  }

  function settingsGeneralHtml() {
    let html = "";
    {
      html += settingsProjectsHtml();
      html += `<div class="settings-block">
        <h3>Show</h3>
        <div class="settings-row">
          <div class="settings-row-copy"><strong>Lock layout</strong><span>Stop edit menus, paste, drag and resize during a show. Controls keep working.</span></div>
          <button type="button" class="btn btn-small${layoutLocked ? " btn-primary" : ""}" id="set-lock-btn" aria-pressed="${layoutLocked}">${layoutLocked ? "Unlock" : "Lock layout"}</button>
        </div>
        <div class="settings-row">
          <div class="settings-row-copy"><strong>Setup guide</strong><span>Steps to connect Resolume, MadMapper or a phone.</span></div>
          <button type="button" class="btn btn-small" id="set-help-btn">Open guide</button>
        </div>
      </div>`;
    }
    if (isLocal && !STANDALONE) html += settingsUpdatesHtml();
    const mode = STANDALONE ? "Standalone phone" : isLocal ? "Desktop host" : "Phone remote";
    const bridge = window.VoidCTRLNative;
    html += `<div class="settings-block">
      <h3>About</h3>
      <div class="settings-row"><div class="settings-row-copy"><strong>VoidCTRL</strong><span>Build, Map, Control</span></div><span class="badge badge-soft">${escapeHtml(mode)}</span></div>
      <p class="hint">VoidCTRL works offline. No account and no internet connection are needed.</p>`;
    if (STANDALONE && bridge && typeof bridge.openChooser === "function") {
      html += '<button type="button" class="btn btn-ghost btn-wide" id="set-switch-mode">Switch mode</button>';
    }
    html += "</div>";
    return html;
  }

  async function saveSettingsOscConnection() {
    const host = ($("#set-osc-host")?.value || "").trim();
    const rawPort = $("#set-osc-port")?.value ?? "";
    const port = Number(rawPort);
    if (!host) {
      toast("Enter the IP address of your PC. Example: 192.168.1.20.", "error");
      return;
    }
    if (/\s/.test(host)) {
      toast("The IP address cannot have spaces.", "error");
      return;
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      toast("Choose an OSC port from 1 to 65535.", "error");
      return;
    }
    const patch = {};
    if (host !== state?.osc?.host) patch.oscHost = host;
    if (port !== state?.osc?.port) patch.oscPort = port;
    if (Object.keys(patch).length === 0) {
      toast("Connection is already saved.", "success");
      return;
    }
    const ok = await saveConfig(patch);
    if (ok) {
      toast("Connection saved.", "success");
      renderSettings();
    }
  }

  function handleSettingsClick(event) {
    const tabBtn = event.target.closest("[data-settings-tab]");
    if (tabBtn) {
      settingsTab = tabBtn.dataset.settingsTab;
      renderSettings();
      const body = $("#settings-body");
      if (body) body.scrollTop = 0;
      return;
    }
    if (!state) return;
    const targetPick = event.target.closest("[data-set-target]");
    if (targetPick) {
      const target = targetPick.dataset.setTarget;
      if (target === state.target) return;
      const patch = { target };
      if (!STANDALONE) {
        if (target === "madmapper" && currentProtocol() !== "osc") patch.protocol = "osc";
        else if (target !== "madmapper" && currentProtocol() === "osc") patch.protocol = "midi";
      }
      void saveConfig(patch);
      return;
    }
    const protocolPick = event.target.closest("[data-set-protocol]");
    if (protocolPick) {
      const protocol = protocolPick.dataset.setProtocol;
      if (protocol === state.protocol) return;
      void saveConfig({ protocol });
      return;
    }
    if (event.target.closest("#set-refresh-ports")) {
      void refreshPorts().then(() => renderSettings());
      return;
    }
    if (event.target.closest("#set-save-connection")) {
      void saveSettingsOscConnection();
      return;
    }
    if (event.target.closest("#set-switch-mode")) {
      const bridge = window.VoidCTRLNative;
      if (bridge && typeof bridge.openChooser === "function") {
        try {
          bridge.openChooser();
        } catch {
          // Ignore bridge errors.
        }
      }
      return;
    }
    if (event.target.closest("#set-project-save")) {
      void saveCurrentProject();
      return;
    }
    const openProjectBtn = event.target.closest("[data-project-open]");
    if (openProjectBtn) {
      void openSavedProject(openProjectBtn.dataset.projectOpen);
      return;
    }
    const deleteProjectBtn = event.target.closest("[data-project-delete]");
    if (deleteProjectBtn) {
      void deleteSavedProject(deleteProjectBtn.dataset.projectDelete);
      return;
    }
    if (event.target.closest("#set-dest-btn")) {
      openDestDialog();
      return;
    }
    if (event.target.closest("#set-lock-btn")) {
      toggleLayoutLock();
      renderSettings();
      return;
    }
    if (event.target.closest("#set-help-btn")) {
      const dialog = $("#settings-dialog");
      if (dialog && dialog.open) dialog.close();
      openHelpDialog();
      return;
    }
    if (event.target.closest("#set-copy-link")) {
      void copyPhoneLink();
      return;
    }
    if (event.target.closest("#set-update-now")) {
      void startUpdateFromLink();
      return;
    }
    if (event.target.closest("#set-update-save")) {
      void saveUpdateLink();
      return;
    }
    if (event.target.closest("#set-update-file-btn")) {
      const input = $("#set-update-file");
      if (input) input.click();
      return;
    }
    if (event.target.closest("#set-update-refresh")) {
      updateInfo = null;
      renderSettings();
      return;
    }
    const themePick = event.target.closest("[data-set-theme]");
    if (themePick) setTheme(themePick.dataset.setTheme);
  }

  function handleSettingsChange(event) {
    if (!state) return;
    const el = event.target;
    if (el.id === "set-update-file") {
      const file = el.files && el.files[0];
      el.value = "";
      if (file) void startUpdateFromFile(file);
      return;
    }
    if (el.id === "set-port-select") {
      void saveConfig({ portName: el.value || null });
      return;
    }
    if (el.id === "set-channel-select") {
      const channel = Number(el.value);
      if (Number.isInteger(channel) && channel >= 1 && channel <= 16) void saveConfig({ channel });
      return;
    }
    if (el.id === "set-network-select") {
      networkIndex = Number(el.value) || 0;
      renderPairCard();
      renderSettings();
      return;
    }
    if (STANDALONE) return;
    if (el.id === "set-osc-host") {
      const host = el.value.trim();
      if (!host) {
        renderSettings();
        return;
      }
      void saveConfig({ oscHost: host });
      return;
    }
    if (el.id === "set-osc-port") {
      const port = Number(el.value);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        renderSettings();
        return;
      }
      void saveConfig({ oscPort: port });
    }
  }

  function openSetupDialog() {
    renderSetupSheet();
    const dialog = $("#setup-dialog");
    if (!dialog.open) dialog.showModal();
  }

  function openHelpDialog() {
    renderHelpGuide();
    const dialog = $("#help-dialog");
    if (!dialog.open) dialog.showModal();
  }

  function closeAllDialogs() {
    for (const dialog of $$("dialog[open]")) {
      if (dialog.id !== "edit-dialog" || !editBusy) dialog.close();
    }
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fall through to the textarea method.
    }
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.top = "0";
      area.style.left = "0";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.focus();
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }

  async function copyPhoneLink() {
    const urls = state?.pairing?.urls || [];
    const selected = urls[networkIndex] || urls[0];
    if (!selected) return;
    const ok = await copyText(selected.url);
    toast(ok ? "Phone link copied." : "Could not copy the link. Select it and copy it by hand.", ok ? "success" : "error");
  }

  function toast(message, tone = "info", throttleKey = null, ttl = 3600) {
    const now = Date.now();
    if (throttleKey) {
      const last = toastHistory.get(throttleKey) || 0;
      if (now - last < 2200) return;
      toastHistory.set(throttleKey, now);
    }
    const region = $("#toast-region");
    if (!region) return;
    while (region.children.length >= 3) region.firstElementChild.remove();

    const element = document.createElement("div");
    element.className = `toast toast-${tone}`;
    element.textContent = message;
    region.appendChild(element);

    const remove = () => {
      element.classList.add("is-leaving");
      setTimeout(() => element.remove(), 220);
    };
    setTimeout(remove, ttl);
    element.addEventListener("click", remove);
  }

  // ---------------------------------------------------------------------------
  // Right-click edit menu (pads, faders, layout tabs)
  // ---------------------------------------------------------------------------

  const SIZE_KEYS = ["sm", "md", "lg", "custom"];
  const SIZE_LABELS = { sm: "Small", md: "Medium", lg: "Large", custom: "Custom" };
  const CUSTOM_SIZE_DEFAULTS = {
    pad: [160, 120],
    fader: [100, 240],
    knob: [110, 200],
    xy: [240, 240],
    toggle: [190, 60],
    color: [200, 80],
  };
  const ACCENT_RE = /^#[0-9a-f]{6}$/i;

  function controlSize(control) {
    return control?.size === "sm" || control?.size === "lg" || control?.size === "custom" ? control.size : "md";
  }

  function controlAccent(control, fallback) {
    return typeof control?.accent === "string" && ACCENT_RE.test(control.accent) ? control.accent.toLowerCase() : fallback;
  }

  /** Text colour that stays readable on a filled accent colour. */
  function accentInk(hex) {
    const match = /^#([0-9a-f]{6})$/i.exec(String(hex || ""));
    if (!match) return "#ffffff";
    const value = parseInt(match[1], 16);
    const r = (value >> 16) & 255;
    const g = (value >> 8) & 255;
    const b = value & 255;
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6 ? "#08100c" : "#ffffff";
  }

  function accentFillAttr(control) {
    return control?.accent ? ' data-accent="custom"' : "";
  }

  function accentFillStyle(control) {
    return control?.accent ? `--accent-ink:${accentInk(control.accent)};` : "";
  }

  function controlCustomSize(control) {
    const defaults = CUSTOM_SIZE_DEFAULTS[control?.type] || [160, 120];
    return [
      clamp(Math.round(Number(control?.width) || defaults[0]), 40, 600),
      clamp(Math.round(Number(control?.height) || defaults[1]), 40, 600),
    ];
  }

  function sizeStyle(control) {
    if (controlSize(control) !== "custom") return "";
    const [width, height] = controlCustomSize(control);
    return `--custom-w:${width}px;--custom-h:${height}px;`;
  }

  function findControlElement(deckId, controlId) {
    return (
      $$("#stage-controls .pad, #stage-controls [data-control-id], #master-bar .pad, #master-bar [data-control-id]").find((element) => {
        const id = element.dataset.padId || element.dataset.controlId;
        return element.dataset.deckId === deckId && id === controlId;
      }) || null
    );
  }

  function openContextMenu(x, y, html, target, options) {
    const menu = $("#context-menu");
    if (!menu) return;
    contextTarget = target;
    menu.innerHTML = html;
    menu.hidden = false;
    if (options?.fromLongPress) {
      keepLongPressMenu = true;
      if (options.touch) touchLongPressAt = performance.now();
    }
    const rect = menu.getBoundingClientRect();
    const edge = 8;
    const left = Math.max(edge, Math.min(x, window.innerWidth - rect.width - edge));
    const top = Math.max(edge, Math.min(y, window.innerHeight - rect.height - edge));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    if (options?.skipFocus) return;
    const first = $(".context-menu-item:not([disabled]), .context-menu-select", menu);
    if (first) first.focus({ preventScroll: true });
  }

  function closeContextMenu() {
    const menu = $("#context-menu");
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    menu.innerHTML = "";
    contextTarget = null;
    keepLongPressMenu = false;
  }

  // A touch long press makes the phone fire blur, scroll or resize events while the
  // gesture settles. Ignore them for a short time so the edit menu stays open.
  function inTouchLongPressWindow() {
    return touchLongPressAt > 0 && performance.now() - touchLongPressAt < 1200;
  }

  function closeContextMenuOnViewChange() {
    if (inTouchLongPressWindow()) return;
    closeContextMenu();
  }

  function contextHeader(title, sub) {
    return `<div class="context-menu-head">
      <span class="context-menu-title">${escapeHtml(title)}</span>
      <span class="context-menu-sub">${escapeHtml(sub)}</span>
    </div>
    <div class="context-menu-sep"></div>`;
  }

  function showControlMenu(deckId, controlId, x, y, options) {
    if (layoutLocked) {
      toast("Layout is locked. Unlock it to edit controls.", "error", "locked-edit");
      return;
    }
    const deck = findDeck(deckId);
    const control = deck?.controls.find((item) => item.id === controlId);
    if (!deck || !control) return;
    const canDelete = deck.controls.length > 1;
    const size = controlSize(control);
    const [customW, customH] = controlCustomSize(control);
    const sameKind = deck.controls.filter((item) => item.type === control.type);
    const position = Math.max(0, sameKind.findIndex((item) => item.id === control.id));
    const defaultAccent =
      control.type === "fader" || control.type === "knob"
        ? faderAccent(position)
        : control.type === "color"
          ? "#b388ff"
          : padAccent(position);
    const currentAccent = controlAccent(control, defaultAccent);
    const sizeOptions = SIZE_KEYS.map(
      (key) => `<option value="${key}"${key === size ? " selected" : ""}>${SIZE_LABELS[key]}</option>`,
    ).join("");
    const lockRow =
      control.type === "fader" || control.type === "knob"
        ? `<button type="button" class="context-menu-item" role="menuitem" data-menu-action="toggle-lock">${control.locked ? "Unlock slider" : "Lock slider"}</button>`
        : "";
    const colourRow =
      control.type === "color"
        ? ""
        : `<div class="context-menu-row">
        <span class="context-menu-label">Colour</span>
        <div class="context-menu-colour">
          <input type="color" class="context-menu-color" data-menu-colour value="${escapeHtml(currentAccent)}" aria-label="Control colour">
          <button type="button" class="size-chip${control.accent ? "" : " is-active"}" data-menu-action="reset-colour" title="Default colour" aria-label="Default colour">Auto</button>
        </div>
      </div>`;
    const html = `${contextHeader(control.label, `${deck.name} · ${CONTROL_TYPE_WORDS[control.type]?.title || "Control"}`)}
      <button type="button" class="context-menu-item" role="menuitem" data-menu-action="rename-control">Rename…</button>
      <button type="button" class="context-menu-item" role="menuitem" data-menu-action="duplicate-control">Duplicate</button>
      <button type="button" class="context-menu-item" role="menuitem" data-menu-action="paste-osc">Paste OSC address</button>
      <button type="button" class="context-menu-item" role="menuitem" data-menu-action="edit-osc">OSC messages &amp; macros…</button>
      <button type="button" class="context-menu-item" role="menuitem" data-menu-action="toggle-pin">${control.pinned ? "Unpin master" : "Pin as master"}</button>
      ${lockRow}
      <div class="context-menu-row">
        <span class="context-menu-label">Size</span>
        <select class="context-menu-select" data-menu-action="size-select" aria-label="Size">${sizeOptions}</select>
      </div>
      <div class="context-menu-custom" data-custom-size${size === "custom" ? "" : " hidden"}>
        <label><span>W</span><input type="number" data-custom-field="width" min="40" max="600" step="2" value="${customW}" aria-label="Custom width in pixels"></label>
        <label><span>H</span><input type="number" data-custom-field="height" min="40" max="600" step="2" value="${customH}" aria-label="Custom height in pixels"></label>
        <button type="button" class="size-chip context-menu-apply" data-menu-action="apply-custom-size">Apply</button>
      </div>
      ${control.size === "custom" && (control.x !== undefined || control.y !== undefined) ? '<button type="button" class="context-menu-item" role="menuitem" data-menu-action="reset-position">Reset position</button>' : ""}
      ${colourRow}
      <div class="context-menu-sep"></div>
      <button type="button" class="context-menu-item is-danger" role="menuitem" data-menu-action="delete-control"${canDelete ? "" : ' disabled title="A layout needs at least one control."'}>Delete</button>`;
    openContextMenu(x, y, html, { type: "control", deckId, controlId }, options);
  }

  function showDeckMenu(deckId, x, y, options) {
    const deck = findDeck(deckId);
    if (!deck) return;
    const counts = deckCounts(deck);
    const canDelete = state.decks.length > 1;
    const html = `${contextHeader(deck.name, countLabel(counts.pads, counts.faders, counts))}
      <button type="button" class="context-menu-item" role="menuitem" data-menu-action="rename-deck">Rename layout…</button>
      <div class="context-menu-sep"></div>
      <button type="button" class="context-menu-item is-danger" role="menuitem" data-menu-action="delete-deck"${canDelete ? "" : ' disabled title="Keep at least one layout."'}>Delete layout</button>`;
    openContextMenu(x, y, html, { type: "deck", deckId }, options);
  }

  function handlePageContextMenu(event) {
    const target = event.target;
    if (target instanceof Element && target.closest("input, textarea, select, [contenteditable='true']")) {
      return;
    }
    const menu = $("#context-menu");
    if (menu && target instanceof Node && menu.contains(target)) {
      event.preventDefault();
      return;
    }
    // On a phone the browser sends its own context menu event during the same long
    // press that opens our edit menu. Keep the open menu in that case.
    if (keepLongPressMenu) {
      keepLongPressMenu = false;
      event.preventDefault();
      return;
    }
    event.preventDefault();
    closeContextMenu();
    if (!state || !(target instanceof Element)) return;
    const touch = Boolean(event.sourceCapabilities?.firesTouchEvents) || performance.now() - lastTouchPointerAt < 1000;
    if (touch) touchLongPressAt = performance.now();
    const options = { skipFocus: touch };
    if (layoutLocked) {
      if (target.closest(".pad, .fader, .knob, .xy, .toggle, .color-control, .deck-tab[data-deck-id]")) {
        toast("Layout is locked. Unlock it to edit controls.", "error", "locked-edit");
      }
      return;
    }
    const controlEl = target.closest(".pad, .fader, .knob, .xy, .toggle, .color-control");
    if (controlEl) {
      const controlId = controlEl.dataset.controlId || controlEl.dataset.padId || controlEl.dataset.faderId;
      if (controlEl.dataset.deckId && controlId) {
        showControlMenu(controlEl.dataset.deckId, controlId, event.clientX, event.clientY, options);
      }
      return;
    }
    const tab = target.closest(".deck-tab[data-deck-id]");
    if (tab) showDeckMenu(tab.dataset.deckId, event.clientX, event.clientY, options);
  }

  async function deleteControlQuick(deckId, controlId) {
    if (!state) return;
    const decks = structuredClone(state.decks);
    const deck = decks.find((item) => item.id === deckId);
    const index = deck ? deck.controls.findIndex((item) => item.id === controlId) : -1;
    if (!deck || index < 0) return;
    if (deck.controls.length <= 1) {
      toast("A layout needs at least one control. Delete the layout instead.", "error");
      return;
    }
    const [removed] = deck.controls.splice(index, 1);
    await commitDecks(decks, { successMessage: `"${removed.label}" deleted.` });
  }

  async function duplicateControlQuick(deckId, controlId) {
    if (!state) return;
    const decks = structuredClone(state.decks);
    const deck = decks.find((item) => item.id === deckId);
    const index = deck ? deck.controls.findIndex((item) => item.id === controlId) : -1;
    if (!deck || index < 0) return;
    if (deck.controls.length >= MAX_CONTROLS) {
      toast(`This layout already has ${MAX_CONTROLS} controls, the maximum.`, "error");
      return;
    }
    const source = deck.controls[index];
    const needsMidi = controlNeedsMidi(source.type);
    const isNote = source.type === "pad" || source.type === "toggle";
    let midi = null;
    if (needsMidi) {
      const used = new Set();
      for (const item of decks) {
        for (const control of item.controls) {
          const controlIsNote = control.type === "pad" || control.type === "toggle";
          if (controlNeedsMidi(control.type) && controlIsNote === isNote && Number.isInteger(control.midi)) {
            used.add(control.midi);
          }
        }
      }
      const start = isNote ? 36 : 1;
      let found = -1;
      for (let offset = 0; offset < 128; offset += 1) {
        const candidate = (start + offset) % 128;
        if (!used.has(candidate)) {
          found = candidate;
          break;
        }
      }
      if (found < 0) {
        toast(`All 128 ${isNote ? "MIDI notes" : "MIDI CC numbers"} are already in use.`, "error");
        return;
      }
      midi = found;
    }
    const allIds = decks.flatMap((item) => item.controls.map((control) => control.id));
    const suffix = " copy";
    const base =
      source.label.length + suffix.length > 28
        ? source.label.slice(0, 28 - suffix.length).trim()
        : source.label;
    const copy = {
      ...structuredClone(source),
      id: makeDraftId("c", allIds),
      label: `${base}${suffix}`,
      midi,
    };
    delete copy.pinned;
    if (source.type === "fader" || source.type === "knob") copy.value = 64;
    else if (source.type === "pad" || source.type === "toggle") copy.value = 0;
    deck.controls.splice(index + 1, 0, copy);
    await commitDecks(decks, { successMessage: `"${source.label}" duplicated.` });
  }

  function nextAddedLabel(sourceLabel, deck) {
    const taken = new Set(deck.controls.map((control) => String(control.label).toLowerCase()));
    const raw = String(sourceLabel || "").trim() || "Control";
    const match = /^(.*?)(\d+)$/.exec(raw);
    if (match && match[1].trim()) {
      const base = match[1];
      const digits = match[2];
      for (let attempt = 0, number = Number(digits) + 1; attempt < 100; attempt += 1, number += 1) {
        const label = `${base}${String(number).padStart(digits.length, "0")}`.slice(0, 28).trim();
        if (!taken.has(label.toLowerCase())) return label;
      }
    }
    for (let number = 2; number < 100; number += 1) {
      const suffix = ` ${number}`;
      const base = raw.length + suffix.length > 28 ? raw.slice(0, 28 - suffix.length).trim() : raw;
      const label = `${base}${suffix}`;
      if (!taken.has(label.toLowerCase())) return label;
    }
    return raw.slice(0, 28);
  }

  async function addControlQuick(deckId, controlId) {
    if (!state || layoutLocked) return;
    const decks = structuredClone(state.decks);
    const deck = decks.find((item) => item.id === deckId);
    const index = deck ? deck.controls.findIndex((item) => item.id === controlId) : -1;
    if (!deck || index < 0) return;
    if (deck.controls.length >= MAX_CONTROLS) {
      toast(`This layout already has ${MAX_CONTROLS} controls, the maximum.`, "error", "arrange-add-max");
      return;
    }
    const source = deck.controls[index];
    const needsMidi = controlNeedsMidi(source.type);
    const isNote = source.type === "pad" || source.type === "toggle";
    let midi = null;
    if (needsMidi) {
      const used = new Set();
      for (const item of decks) {
        for (const control of item.controls) {
          const controlIsNote = control.type === "pad" || control.type === "toggle";
          if (controlNeedsMidi(control.type) && controlIsNote === isNote && Number.isInteger(control.midi)) {
            used.add(control.midi);
          }
        }
      }
      const start = isNote ? 36 : 1;
      let found = -1;
      for (let offset = 0; offset < 128; offset += 1) {
        const candidate = (start + offset) % 128;
        if (!used.has(candidate)) {
          found = candidate;
          break;
        }
      }
      if (found < 0) {
        toast(`All 128 ${isNote ? "MIDI notes" : "MIDI CC numbers"} are already in use.`, "error", "arrange-add-midi");
        return;
      }
      midi = found;
    }
    const allIds = decks.flatMap((item) => item.controls.map((control) => control.id));
    const copy = {
      ...structuredClone(source),
      id: makeDraftId("c", allIds),
      label: nextAddedLabel(source.label, deck),
      midi,
    };
    delete copy.pinned;
    delete copy.locked;
    if (source.type === "fader" || source.type === "knob") copy.value = 64;
    else if (source.type === "pad" || source.type === "toggle") copy.value = 0;
    else if (source.type === "xy") {
      copy.value = 64;
      copy.value2 = 64;
    }
    deck.controls.splice(index + 1, 0, copy);
    await commitDecks(decks, { successMessage: `"${copy.label}" added.` });
  }

  async function setControlSizeQuick(deckId, controlId, size, custom) {
    if (!state || !SIZE_KEYS.includes(size)) return;
    const decks = structuredClone(state.decks);
    const deck = decks.find((item) => item.id === deckId);
    const control = deck?.controls.find((item) => item.id === controlId);
    if (!control) return;
    if (size === "md") {
      delete control.size;
      delete control.width;
      delete control.height;
      delete control.x;
      delete control.y;
    } else if (size === "custom") {
      const [defaultW, defaultH] = controlCustomSize(control);
      control.size = "custom";
      control.width = clamp(Math.round(Number(custom?.width) || defaultW), 40, 600);
      control.height = clamp(Math.round(Number(custom?.height) || defaultH), 40, 600);
      if (custom && Number.isFinite(Number(custom.x))) control.x = clamp(snapFree(Number(custom.x)), 0, 4000);
      if (custom && Number.isFinite(Number(custom.y))) control.y = clamp(snapFree(Number(custom.y)), 0, 4000);
    } else {
      control.size = size;
      delete control.width;
      delete control.height;
      delete control.x;
      delete control.y;
    }
    const message =
      size === "custom"
        ? `Size set to custom ${control.width} × ${control.height}.`
        : `Size set to ${SIZE_LABELS[size].toLowerCase()}.`;
    await commitDecks(decks, { successMessage: message });
  }

  async function resetControlPositionQuick(deckId, controlId) {
    if (!state) return;
    const decks = structuredClone(state.decks);
    const deck = decks.find((item) => item.id === deckId);
    const control = deck?.controls.find((item) => item.id === controlId);
    if (!control || (control.x === undefined && control.y === undefined)) return;
    delete control.x;
    delete control.y;
    await commitDecks(decks, { successMessage: `"${control.label}" moved back into the grid.` });
  }

  async function swapControlQuick(drag, target) {
    if (!state) return;
    const decks = structuredClone(state.decks);
    const deck = decks.find((item) => item.id === drag.ref.deckId);
    const original = deck?.controls.find((item) => item.id === drag.ref.controlId);
    const other = deck?.controls.find((item) => item.id === target.ref.controlId);
    if (!deck || !original || !other) return;
    if (target.free) {
      if (controlSize(other) !== "custom" || controlSize(original) !== "custom") return;
      const otherX = Number(other.x) || 0;
      const otherY = Number(other.y) || 0;
      original.x = clamp(snapFree(otherX), 0, 4000);
      original.y = clamp(snapFree(otherY), 0, 4000);
      other.x = clamp(snapFree(drag.originX), 0, 4000);
      other.y = clamp(snapFree(drag.originY), 0, 4000);
    } else {
      const iA = deck.controls.indexOf(original);
      const iB = deck.controls.indexOf(other);
      deck.controls[iA] = other;
      deck.controls[iB] = original;
      delete original.x;
      delete original.y;
    }
    await commitDecks(decks, { successMessage: `"${original.label}" and "${other.label}" swapped places.` });
  }

  async function setControlPositionQuick(deckId, controlId, x, y) {
    if (!state) return;
    const decks = structuredClone(state.decks);
    const deck = decks.find((item) => item.id === deckId);
    const control = deck?.controls.find((item) => item.id === controlId);
    if (!control || controlSize(control) !== "custom") return;
    const nx = clamp(snapFree(Number(x) || 0), 0, 4000);
    const ny = clamp(snapFree(Number(y) || 0), 0, 4000);
    if (control.x === nx && control.y === ny) return;
    control.x = nx;
    control.y = ny;
    await commitDecks(decks, { successMessage: `Position saved at ${nx} × ${ny} on the snap grid.` });
  }

  async function setControlAccentQuick(deckId, controlId, accent) {
    if (!state) return;
    const decks = structuredClone(state.decks);
    const deck = decks.find((item) => item.id === deckId);
    const control = deck?.controls.find((item) => item.id === controlId);
    if (!control) return;
    if (accent === null) {
      delete control.accent;
    } else if (typeof accent === "string" && ACCENT_RE.test(accent.trim())) {
      control.accent = accent.trim().toLowerCase();
    } else {
      return;
    }
    await commitDecks(decks, {
      successMessage: accent === null ? "Colour reset to default." : "Colour saved.",
    });
  }

  async function toggleControlLock(deckId, controlId) {
    if (!state || layoutLocked) return;
    const decks = structuredClone(state.decks);
    const deck = decks.find((item) => item.id === deckId);
    const control = deck?.controls.find((item) => item.id === controlId);
    if (!control || (control.type !== "fader" && control.type !== "knob")) return;
    if (control.locked) delete control.locked;
    else control.locked = true;
    await commitDecks(decks, {
      successMessage: control.locked
        ? `"${control.label}" locked. Its value stays fixed until you unlock it.`
        : `"${control.label}" unlocked.`,
    });
  }

  async function togglePinQuick(deckId, controlId) {
    if (!state || layoutLocked) return;
    const decks = structuredClone(state.decks);
    const deck = decks.find((item) => item.id === deckId);
    const control = deck?.controls.find((item) => item.id === controlId);
    if (!control) return;
    if (control.pinned) {
      delete control.pinned;
    } else {
      control.pinned = true;
    }
    await commitDecks(decks, {
      successMessage: control.pinned ? `"${control.label}" pinned as master.` : `"${control.label}" unpinned.`,
    });
  }

  function parseOscAddresses(text) {
    const cleaned = String(text || "")
      .replace(/\b(?:osc\.)?(?:udp|tcp):\/\/[^\s/]+/gi, " ")
      .replace(/[\u201c\u201d\u201e\u00ab\u00bb]/g, " ");
    const matches = cleaned.match(/\/[^\s"'`,;<>()\[\]]*/g) || [];
    const seen = new Set();
    const out = [];
    for (const raw of matches) {
      const address = raw.replace(/[.,;:!?]+$/g, "");
      if (address.length < 2 || address.length > 80) continue;
      if (!/^\/[^\s\u0000-\u001f\u007f]+$/.test(address)) continue;
      if (seen.has(address)) continue;
      seen.add(address);
      out.push(address);
      if (out.length >= OSC_MESSAGE_LIMIT) break;
    }
    return out;
  }

  async function applyOscText(deckId, controlId, text) {
    if (!state) return false;
    if (layoutLocked) {
      toast("Layout is locked. Unlock it to edit controls.", "error", "locked-edit");
      return false;
    }
    const parsed = parseOscAddresses(text);
    if (parsed.length === 0) {
      toast("No OSC address found. Copy an address that starts with /.", "error", "paste-osc");
      return false;
    }
    const decks = structuredClone(state.decks);
    const deck = decks.find((item) => item.id === deckId);
    const control = deck?.controls.find((item) => item.id === controlId);
    if (!deck || !control) return false;
    const current = oscMessagesFor(deck, control).map((item) => ({ ...item }));
    const multi = control.type === "xy" || control.type === "color";
    let next;
    if (multi) {
      if (parsed.length < current.length) {
        const need = current.length;
        toast(
          `Paste ${need} addresses for this ${control.type === "xy" ? "XY pad" : "colour control"}.`,
          "error",
          "paste-osc",
        );
        return false;
      }
      next = current.map((item, index) => ({ ...item, address: parsed[index] }));
    } else if (parsed.length === 1) {
      next = current.map((item, index) => (index === 0 ? { ...item, address: parsed[0] } : item));
    } else {
      const base = current[0];
      next = parsed.map((address) => ({ ...base, address }));
    }
    control.messages = next;
    await commitDecks(decks, {
      successMessage: parsed.length === 1 ? "OSC address pasted." : `${parsed.length} OSC addresses pasted.`,
    });
    return true;
  }

  async function pasteOscToControl(deckId, controlId, textOverride) {
    let text = typeof textOverride === "string" ? textOverride : "";
    if (!text) {
      try {
        if (!navigator.clipboard || typeof navigator.clipboard.readText !== "function") {
          throw new Error("no clipboard");
        }
        text = await navigator.clipboard.readText();
      } catch {
        toast("Cannot read the clipboard here. Open OSC messages and paste the address there.", "error", "paste-osc");
        return;
      }
    }
    await applyOscText(deckId, controlId, text);
  }

  function loadLocalUiFlags() {
    try {
      layoutLocked = localStorage.getItem(STORAGE_LOCK) === "1";
    } catch {
      layoutLocked = false;
    }
  }

  function toggleLayoutLock() {
    layoutLocked = !layoutLocked;
    if (layoutLocked) arrangeMode = false;
    try {
      localStorage.setItem(STORAGE_LOCK, layoutLocked ? "1" : "0");
    } catch {
      // Ignore storage errors.
    }
    closeContextMenu();
    toast(
      layoutLocked ? "Layout locked. Edit menus, drag and resize are off." : "Layout unlocked. You can edit controls again.",
      "success",
      "lock-toggle",
    );
    renderLockUi();
    renderTabs();
    if (state) renderDeck();
  }

  function toggleArrangeMode() {
    if (layoutLocked) return;
    arrangeMode = !arrangeMode;
    closeContextMenu();
    if (state) renderDeck();
  }

  function rememberTouchedControl(el) {
    const ref = controlRefFromElement(el);
    if (!ref) return;
    lastTouched = { ...ref, at: Date.now() };
  }

  function cancelLongPress() {
    if (longPress?.timer) clearTimeout(longPress.timer);
    longPress = null;
  }

  function scheduleLongPress(event, el) {
    if (!state || layoutLocked || arrangeMode) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const ref = controlRefFromElement(el);
    if (!ref) return;
    cancelLongPress();
    const press = {
      timer: null,
      pointerId: event.pointerId,
      pointerType: event.pointerType || "mouse",
      x: event.clientX,
      y: event.clientY,
      ref,
      fired: false,
    };
    press.timer = setTimeout(() => {
      press.timer = null;
      if (layoutLocked || arrangeMode) return;
      press.fired = true;
      suppressClickUntil = performance.now() + 1200;
      if (navigator.vibrate) {
        try {
          navigator.vibrate(12);
        } catch {
          // Ignore vibration errors.
        }
      }
      const touch = press.pointerType !== "mouse";
      showControlMenu(ref.deckId, ref.controlId, press.x + 6, press.y + 6, {
        fromLongPress: true,
        touch,
        skipFocus: touch,
      });
    }, 480);
    longPress = press;
  }

  function handleLongPressMove(event) {
    if (!longPress || event.pointerId !== longPress.pointerId) return;
    if (Math.hypot(event.clientX - longPress.x, event.clientY - longPress.y) > 10) cancelLongPress();
  }

  function handleLongPressEnd(event) {
    if (!longPress) return;
    if (event && event.pointerId !== undefined && event.pointerId !== longPress.pointerId) return;
    const fired = longPress.fired;
    cancelLongPress();
    if (fired) {
      suppressClickUntil = performance.now() + 450;
      // Ignore a click that the phone may send when the held finger lifts.
      suppressMenuClickUntil = performance.now() + 120;
    }
  }

  const ARRANGE_TILE_SELECTOR = ".pad, .fader, .knob, .xy, .toggle, .color-control";
  const SORT_OVERLAP_RATIO = 0.3;
  const ARRANGE_START_DISTANCE = 6;

  function startMoveDrag(drag) {
    const el = drag.el;
    const holder = el.parentElement;
    if (!holder) return;
    const rect = el.getBoundingClientRect();
    drag.prevStyle = el.getAttribute("style");
    drag.grabX = drag.startX - rect.left;
    drag.grabY = drag.startY - rect.top;
    drag.free = el.dataset.size === "custom" || el.dataset.free === "1";
    drag.w = rect.width;
    drag.h = rect.height;
    drag.raf = 0;
    const placeholder = document.createElement("div");
    placeholder.className = "arrange-placeholder";
    placeholder.setAttribute("aria-hidden", "true");
    placeholder.style.width = `${rect.width}px`;
    placeholder.style.height = `${rect.height}px`;
    drag.placeholder = placeholder;
    if (drag.free) {
      const holderRect = holder.getBoundingClientRect();
      drag.holderBaseMin = holder.style.minHeight;
      const maxX = Math.max(0, Math.floor((holderRect.width - rect.width) / FREE_STEP) * FREE_STEP);
      drag.freeX = clamp(snapFree(rect.left - holderRect.left), 0, maxX);
      drag.freeY = Math.max(0, snapFree(rect.top - holderRect.top));
      drag.originX = drag.freeX;
      drag.originY = drag.freeY;
      drag.swapTarget = null;
      placeholder.classList.add("is-free");
      placeholder.style.left = `${drag.freeX}px`;
      placeholder.style.top = `${drag.freeY}px`;
      holder.appendChild(placeholder);
      holder.classList.add("has-free");
      // A custom tile that still lives in the grid keeps its cell while dragged.
      if (el.dataset.free !== "1") {
        const spacer = document.createElement("div");
        spacer.className = "arrange-placeholder is-spacer";
        spacer.setAttribute("aria-hidden", "true");
        spacer.style.width = `${rect.width}px`;
        spacer.style.height = `${rect.height}px`;
        if (el.style.gridColumn) spacer.style.gridColumn = el.style.gridColumn;
        holder.insertBefore(spacer, el.nextSibling);
        drag.spacer = spacer;
      }
    } else {
      holder.insertBefore(placeholder, el.nextSibling);
    }
    el.classList.add("is-floating");
    el.style.position = "fixed";
    el.style.left = `${rect.left}px`;
    el.style.top = `${rect.top}px`;
    el.style.width = `${rect.width}px`;
    el.style.height = `${rect.height}px`;
    el.style.maxWidth = "none";
    el.style.margin = "0";
    el.style.zIndex = "80";
    el.style.pointerEvents = "none";
    el.style.transition = "none";
    el.style.willChange = "transform";
    el.style.transform = "translate3d(0px, 0px, 0) scale(1.03) rotate(0.4deg)";
    el.style.boxShadow =
      "0 30px 54px -18px rgba(0, 0, 0, 0.85), 0 0 0 1px color-mix(in srgb, var(--accent) 55%, transparent)";
    el.style.opacity = "0.97";
  }

  function animateReflow(holder, excludeEl, mutate) {
    const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const kids = Array.from(holder.children).filter((child) => child !== excludeEl);
    const first = new Map();
    for (const kid of kids) {
      if (typeof kid.getAnimations === "function") {
        for (const animation of kid.getAnimations()) animation.cancel();
      }
      first.set(kid, kid.getBoundingClientRect());
    }
    mutate();
    if (reduceMotion) return;
    for (const kid of kids) {
      const before = first.get(kid);
      if (!before) continue;
      const after = kid.getBoundingClientRect();
      const ox = before.left - after.left;
      const oy = before.top - after.top;
      if (Math.abs(ox) < 0.5 && Math.abs(oy) < 0.5) continue;
      if (typeof kid.animate === "function") {
        kid.animate(
          [{ transform: `translate(${ox}px, ${oy}px)` }, { transform: "none" }],
          { duration: 180, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
        );
      }
    }
  }

  function moveFloatingTile(drag) {
    const dx = drag.pointerX - drag.startX;
    const dy = drag.pointerY - drag.startY;
    drag.el.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(1.03) rotate(0.4deg)`;
  }

  function clearSwapHint(drag) {
    if (drag.swapTarget?.el) drag.swapTarget.el.classList.remove("is-swap-target");
    drag.swapTarget = null;
    if (drag.placeholder) drag.placeholder.style.opacity = "";
  }

  /* A custom tile dropped on another tile swaps places with it. */
  function findSwapTarget(drag, holder, left, top) {
    const hr = holder.getBoundingClientRect();
    const box = { left: left - hr.left, top: top - hr.top, right: left - hr.left + drag.w, bottom: top - hr.top + drag.h };
    const area = drag.w * drag.h;
    let best = null;
    for (const child of holder.children) {
      if (child === drag.el || child === drag.placeholder || child === drag.spacer) continue;
      if (child.classList.contains("arrange-placeholder") || child.classList.contains("is-floating")) continue;
      const ref = controlRefFromElement(child);
      if (!ref) continue;
      const b = tileLayoutBox(holder, child);
      const tl = b.left - hr.left;
      const tt = b.top - hr.top;
      const ox = Math.min(box.right, tl + child.offsetWidth) - Math.max(box.left, tl);
      const oy = Math.min(box.bottom, tt + child.offsetHeight) - Math.max(box.top, tt);
      if (ox <= 0 || oy <= 0) continue;
      const ratio = (ox * oy) / Math.min(area, child.offsetWidth * child.offsetHeight);
      if (ratio < SORT_OVERLAP_RATIO) continue;
      if (!best || ratio > best.ratio) best = { el: child, ref, free: child.dataset.free === "1", ratio };
    }
    return best;
  }

  function updateMoveFloat(drag) {
    const holder = drag.placeholder?.parentElement;
    if (!holder) return;
    const left = drag.pointerX - drag.grabX;
    const top = drag.pointerY - drag.grabY;
    if (drag.free) {
      const holderRect = holder.getBoundingClientRect();
      const target = findSwapTarget(drag, holder, left, top);
      if (target?.el !== drag.swapTarget?.el) {
        if (drag.swapTarget?.el) drag.swapTarget.el.classList.remove("is-swap-target");
        drag.swapTarget = target;
        if (target) target.el.classList.add("is-swap-target");
      }
      drag.placeholder.style.opacity = target ? "0" : "";
      if (target) {
        const base = parseFloat(drag.holderBaseMin) || 0;
        holder.style.minHeight = `${Math.max(base, drag.originY + drag.h + 16)}px`;
        return;
      }
      const res = resolveClearPosition(holder, drag.el, drag.w, drag.h, left - holderRect.left, top - holderRect.top, null);
      drag.freeX = res.x;
      drag.freeY = res.y;
      drag.placeholder.style.left = `${drag.freeX}px`;
      drag.placeholder.style.top = `${drag.freeY}px`;
      const need = drag.freeY + drag.h + 16;
      const base = parseFloat(drag.holderBaseMin) || 0;
      holder.style.minHeight = `${Math.max(base, need)}px`;
      return;
    }
    /*
     * Flow sorting. A tile changes places only when the dragged tile covers at
     * least 30% of a target tile. Positions come from offset* so running
     * reflow animations cannot feed back into the decision.
     */
    const holderRect = holder.getBoundingClientRect();
    const tiles = Array.from(holder.children).filter(
      (child) => child !== drag.el && child !== drag.placeholder && child.dataset?.free !== "1",
    );
    if (tiles.length === 0) return;
    const dragged = { left, top, right: left + drag.w, bottom: top + drag.h };
    const dragCx = left + drag.w / 2;
    const dragCy = top + drag.h / 2;
    let target = null;
    let targetOverlap = 0;
    let targetBox = null;
    for (const tile of tiles) {
      const tw = tile.offsetWidth;
      const th = tile.offsetHeight;
      if (tw <= 0 || th <= 0) continue;
      const tl = holderRect.left + tile.offsetLeft;
      const tt = holderRect.top + tile.offsetTop;
      const ix = Math.min(dragged.right, tl + tw) - Math.max(dragged.left, tl);
      const iy = Math.min(dragged.bottom, tt + th) - Math.max(dragged.top, tt);
      if (ix <= 0 || iy <= 0) continue;
      const overlap = ix * iy;
      if (overlap / (tw * th) < SORT_OVERLAP_RATIO) continue;
      if (overlap > targetOverlap) {
        targetOverlap = overlap;
        target = tile;
        targetBox = { left: tl, top: tt, width: tw, height: th };
      }
    }
    if (!target || !targetBox) return;
    const cx = targetBox.left + targetBox.width / 2;
    const cy = targetBox.top + targetBox.height / 2;
    const horizontal = Math.abs(dragCx - cx) >= Math.abs(dragCy - cy);
    const after = horizontal ? dragCx > cx : dragCy > cy;
    const others = Array.from(holder.children).filter((child) => child !== drag.el && child !== drag.placeholder);
    const targetIndex = others.indexOf(target);
    const desired = after ? targetIndex + 1 : targetIndex;
    const current = Array.from(holder.children).filter((child) => child !== drag.el);
    if (current.indexOf(drag.placeholder) === desired) return;
    const refNode = after ? others[targetIndex + 1] || null : target;
    animateReflow(holder, drag.el, () => {
      if (refNode && refNode.parentElement === holder) holder.insertBefore(drag.placeholder, refNode);
      else holder.appendChild(drag.placeholder);
    });
  }

  function applyArrangeFrame(drag) {
    moveFloatingTile(drag);
    const edge = 72;
    let scrolled = false;
    if (drag.pointerY > window.innerHeight - edge) {
      window.scrollBy(0, 14);
      scrolled = true;
    } else if (drag.pointerY < edge) {
      window.scrollBy(0, -14);
      scrolled = true;
    }
    updateMoveFloat(drag);
    if (scrolled && arrangeDrag === drag) {
      drag.raf = requestAnimationFrame(() => {
        drag.raf = 0;
        if (arrangeDrag === drag) applyArrangeFrame(drag);
      });
    }
  }

  function beginArrangePointer(event, el) {
    if (event.pointerType === "mouse" && event.button !== 0) return false;
    const ref = controlRefFromElement(el);
    if (!ref || !el.closest("#stage-controls")) return false;
    event.preventDefault();
    try {
      el.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture may be unavailable.
    }
    if (event.target.closest("[data-resize-handle]")) {
      const rect = el.getBoundingClientRect();
      arrangeDrag = {
        mode: "resize",
        pointerId: event.pointerId,
        el,
        ref,
        startX: event.clientX,
        startY: event.clientY,
        startW: Math.round(rect.width),
        startH: Math.round(rect.height),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        moved: false,
      };
      el.classList.add("is-resizing");
    } else {
      arrangeDrag = {
        mode: "move",
        pointerId: event.pointerId,
        el,
        ref,
        startX: event.clientX,
        startY: event.clientY,
        pointerX: event.clientX,
        pointerY: event.clientY,
        moved: false,
        placeholder: null,
        prevStyle: null,
        grabX: 0,
        grabY: 0,
        raf: 0,
      };
    }
    return true;
  }

  function updateArrangeDrag(event) {
    if (!arrangeDrag || event.pointerId !== arrangeDrag.pointerId) return;
    const drag = arrangeDrag;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (drag.mode === "resize") {
      if (!drag.moved && Math.hypot(dx, dy) < 3) return;
      drag.moved = true;
      event.preventDefault();
      drag.width = clamp(snapFree(drag.startW + dx), 40, 600);
      drag.height = clamp(snapFree(drag.startH + dy), 40, 600);
      drag.el.style.width = `${drag.width}px`;
      drag.el.style.height = `${drag.height}px`;
      drag.el.style.maxWidth = "none";
      drag.el.style.justifySelf = "start";
      drag.el.style.alignSelf = "start";
      drag.el.dataset.size = "custom";
      return;
    }
    drag.pointerX = event.clientX;
    drag.pointerY = event.clientY;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < ARRANGE_START_DISTANCE) return;
      drag.moved = true;
      startMoveDrag(drag);
    }
    event.preventDefault();
    if (!drag.raf) {
      drag.raf = requestAnimationFrame(() => {
        drag.raf = 0;
        if (arrangeDrag === drag) applyArrangeFrame(drag);
      });
    }
  }

  function endArrangeDrag(event) {
    if (!arrangeDrag) return;
    if (event && event.pointerId !== undefined && event.pointerId !== arrangeDrag.pointerId) return;
    const drag = arrangeDrag;
    arrangeDrag = null;
    if (drag.raf) cancelAnimationFrame(drag.raf);
    drag.raf = 0;
    const el = drag.el;
    try {
      el.releasePointerCapture(drag.pointerId);
    } catch {
      // Ignore release errors.
    }
    if (drag.mode === "resize") {
      el.classList.remove("is-resizing");
      if (!drag.moved) return;
      const holder = el.parentElement;
      const original = state?.decks
        .find((item) => item.id === drag.ref.deckId)
        ?.controls.find((item) => item.id === drag.ref.controlId);
      const wasFree = Boolean(
        original && original.size === "custom" && Number.isFinite(Number(original.x)) && Number.isFinite(Number(original.y)),
      );
      const custom = { width: drag.width, height: drag.height };
      if (wasFree && holder) {
        const hr = holder.getBoundingClientRect();
        const er = el.getBoundingClientRect();
        const maxX = Math.max(0, Math.floor((hr.width - er.width) / FREE_STEP) * FREE_STEP);
        custom.x = clamp(snapFree(er.left - hr.left), 0, maxX);
        custom.y = Math.max(0, snapFree(er.top - hr.top));
      }
      lastPlacementActionAt = performance.now();
      void setControlSizeQuick(drag.ref.deckId, drag.ref.controlId, "custom", custom);
      return;
    }
    const swapTarget = drag.swapTarget;
    clearSwapHint(drag);
    el.classList.remove("is-moving", "is-floating");
    if (!drag.moved || !drag.placeholder) return;
    if (drag.prevStyle === null) el.removeAttribute("style");
    else el.setAttribute("style", drag.prevStyle);
    const placeholder = drag.placeholder;
    drag.placeholder = null;
    const holder = placeholder.parentElement;
    let droppedInside = true;
    if (holder && event && Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
      const bounds = holder.getBoundingClientRect();
      const margin = 28;
      droppedInside =
        event.clientX >= bounds.left - margin &&
        event.clientX <= bounds.right + margin &&
        event.clientY >= bounds.top - margin &&
        event.clientY <= bounds.bottom + margin;
    }
    if (drag.free) {
      placeholder.remove();
      if (drag.spacer) {
        drag.spacer.remove();
        drag.spacer = null;
      }
      if (holder) {
        if (drag.holderBaseMin) holder.style.minHeight = drag.holderBaseMin;
        else holder.style.removeProperty("min-height");
        refreshGroupFreeHeight(holder);
      }
      if (!droppedInside) {
        if (holder) refreshGroupFreeHeight(holder);
        return;
      }
      if (swapTarget) {
        lastPlacementActionAt = performance.now();
        void swapControlQuick(drag, swapTarget);
        return;
      }
      lastPlacementActionAt = performance.now();
      void setControlPositionQuick(drag.ref.deckId, drag.ref.controlId, drag.freeX, drag.freeY);
      return;
    }
    if (holder) holder.insertBefore(el, placeholder);
    placeholder.remove();
    if (!droppedInside) {
      if (state) renderDeck();
      return;
    }
    const group = el.parentElement;
    if (!group || !state) return;
    const deck = state.decks.find((item) => item.id === drag.ref.deckId);
    const original = deck?.controls.find((item) => item.id === drag.ref.controlId);
    if (!deck || !original) return;
    const ids = Array.from(group.children)
      .map((child) => controlRefFromElement(child)?.controlId)
      .filter(Boolean);
    if (ids.length === 0) return;
    const type = original.type;
    const currentIds = deck.controls.filter((item) => item.type === type).map((item) => item.id);
    const sameOrder = ids.length === currentIds.length && ids.every((id, index) => id === currentIds[index]);
    if (sameOrder) return;
    const decks = structuredClone(state.decks);
    const targetDeck = decks.find((item) => item.id === drag.ref.deckId);
    if (!targetDeck) return;
    const byId = new Map(targetDeck.controls.map((item) => [item.id, item]));
    const ordered = ids.map((id) => byId.get(id)).filter((item) => item && item.type === type);
    if (ordered.length !== ids.length) return;
    const queue = [...ordered];
    targetDeck.controls = targetDeck.controls.map((item) => (item.type === type ? queue.shift() : item));
    lastPlacementActionAt = performance.now();
    void commitDecks(decks, { successMessage: "Layout order saved." });
  }

  function openDestDialog() {
    if (!state) return;
    destDraft = structuredClone(state.destinations || []);
    renderDestDialog();
    const dialog = $("#dest-dialog");
    if (dialog && !dialog.open) dialog.showModal();
  }

  function renderDestDialog() {
    const list = $("#dest-list");
    if (!list || !destDraft) return;
    const rows = destDraft
      .map(
        (item, index) => `<div class="dest-row" data-dest-index="${index}">
          <input class="text-input" type="text" data-dest-field="name" value="${escapeHtml(item.name)}" maxlength="20" aria-label="App name" placeholder="App name">
          <input class="text-input mono" type="text" data-dest-field="host" value="${escapeHtml(item.host)}" maxlength="100" aria-label="Host or IP address" placeholder="192.168.1.30" spellcheck="false" autocomplete="off">
          <input class="text-input mono" type="number" data-dest-field="port" value="${escapeHtml(item.port)}" min="1" max="65535" step="1" aria-label="OSC port" placeholder="Port">
          <button type="button" class="icon-btn square" data-dest-action="remove" aria-label="Remove app" title="Remove app">${TRASH_ICON}</button>
        </div>`,
      )
      .join("");
    list.innerHTML =
      rows || `<p class="hint">No extra apps yet. Add one for macros that control several programs.</p>`;
    const addBtn = $("#dest-add");
    if (addBtn) addBtn.disabled = destDraft.length >= 4;
    const errorEl = $("#dest-error");
    if (errorEl) errorEl.hidden = true;
  }

  function readDestDraftFromDom() {
    if (!destDraft) return;
    const list = $("#dest-list");
    if (!list) return;
    for (const row of $$(".dest-row", list)) {
      const index = Number(row.dataset.destIndex);
      const item = destDraft[index];
      if (!item) continue;
      item.name = $('[data-dest-field="name"]', row)?.value || "";
      item.host = $('[data-dest-field="host"]', row)?.value || "";
      item.port = Number($('[data-dest-field="port"]', row)?.value);
    }
  }

  function handleDestDialogClick(event) {
    if (!destDraft) return;
    if (event.target.closest("#dest-add")) {
      readDestDraftFromDom();
      if (destDraft.length >= 4) return;
      destDraft.push({ id: "", name: `App ${destDraft.length + 1}`, host: "", port: 8010 });
      renderDestDialog();
      const rows = $$("#dest-list .dest-row");
      const last = rows[rows.length - 1];
      const host = last ? $('[data-dest-field="host"]', last) : null;
      if (host) host.focus();
      return;
    }
    const removeBtn = event.target.closest('[data-dest-action="remove"]');
    if (removeBtn) {
      readDestDraftFromDom();
      const row = removeBtn.closest(".dest-row");
      const index = Number(row?.dataset.destIndex);
      if (Number.isInteger(index)) destDraft.splice(index, 1);
      renderDestDialog();
      return;
    }
    if (event.target.closest("#dest-save")) {
      readDestDraftFromDom();
      void saveDestinations();
    }
  }

  async function saveDestinations() {
    const errorEl = $("#dest-error");
    const fail = (message) => {
      if (errorEl) {
        errorEl.textContent = message;
        errorEl.hidden = false;
      }
    };
    const list = [];
    for (let index = 0; index < (destDraft || []).length; index += 1) {
      const item = destDraft[index];
      const name = String(item.name || "").trim().slice(0, 20) || `App ${index + 1}`;
      const host = String(item.host || "").trim();
      if (!host || /\s/.test(host)) {
        fail(`Enter a host for "${name}", for example 192.168.1.30.`);
        return;
      }
      const port = Number(item.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        fail(`Choose an OSC port from 1 to 65535 for "${name}".`);
        return;
      }
      list.push({ id: item.id || "", name, host, port });
    }
    const ok = await saveConfig({ destinations: list });
    if (!ok) {
      fail("Could not save the extra apps. Check the values and try again.");
      return;
    }
    const dialog = $("#dest-dialog");
    if (dialog && dialog.open) dialog.close();
    const editDialog = $("#edit-dialog");
    if (editDialog && editDialog.open) {
      syncOscPanelFromDom();
      renderEditRows();
    }
    toast(list.length === 0 ? "Extra apps removed." : "Extra apps saved.", "success");
  }

  function handleContextMenuChange(event) {
    const input = event.target;
    if (!input || !contextTarget) return;
    const target = contextTarget;
    if (input.matches('[data-menu-action="size-select"]')) {
      const size = input.value;
      if (size === "custom") {
        const box = $("[data-custom-size]", $("#context-menu"));
        if (box) {
          box.hidden = false;
          const widthInput = $('[data-custom-field="width"]', box);
          if (widthInput) {
            widthInput.focus();
            widthInput.select();
          }
        }
        return;
      }
      closeContextMenu();
      void setControlSizeQuick(target.deckId, target.controlId, size);
      return;
    }
    if (input.matches("[data-menu-colour]")) {
      void setControlAccentQuick(target.deckId, target.controlId, input.value);
    }
  }

  function handleContextMenuInput(event) {
    const target = event.target;
    if (!target || !contextTarget || !target.matches("[data-menu-colour]")) return;
    const element = findControlElement(contextTarget.deckId, contextTarget.controlId);
    if (element) {
      element.style.setProperty("--accent", target.value);
      element.style.setProperty("--accent-ink", accentInk(target.value));
      element.dataset.accent = "custom";
    }
  }

  async function deleteDeckQuick(deckId) {
    if (!state) return;
    if (state.decks.length <= 1) {
      toast("Keep at least one layout.", "error");
      return;
    }
    const deck = findDeck(deckId);
    if (!deck) return;
    const remaining = structuredClone(state.decks).filter((item) => item.id !== deckId);
    const switchTo = currentDeckId === deckId ? remaining[0]?.id || null : currentDeckId;
    await commitDecks(remaining, {
      switchToDeckId: switchTo,
      busyLabel: "Deleting…",
      successMessage: `Layout "${deck.name}" deleted.`,
    });
  }

  function handleContextMenuClick(event) {
    if (performance.now() < suppressMenuClickUntil) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const actionBtn = event.target.closest("[data-menu-action]");
    if (!actionBtn || actionBtn.disabled) return;
    const action = actionBtn.dataset.menuAction;
    const target = contextTarget;
    if (!target) return;
    if (action === "size-select") return;
    if (action === "apply-custom-size") {
      const menu = $("#context-menu");
      const width = Math.round(Number($('[data-custom-field="width"]', menu)?.value));
      const height = Math.round(Number($('[data-custom-field="height"]', menu)?.value));
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        toast("Enter a width and height from 40 to 600.", "error");
        return;
      }
      closeContextMenu();
      void setControlSizeQuick(target.deckId, target.controlId, "custom", { width, height });
      return;
    }
    if (action === "reset-position") {
      closeContextMenu();
      void resetControlPositionQuick(target.deckId, target.controlId);
      return;
    }
    if (action === "reset-colour") {
      closeContextMenu();
      void setControlAccentQuick(target.deckId, target.controlId, null);
      return;
    }
    closeContextMenu();
    if (action === "toggle-lock") {
      void toggleControlLock(target.deckId, target.controlId);
      return;
    }
    if (action === "paste-osc") {
      void pasteOscToControl(target.deckId, target.controlId);
      return;
    }
    if (action === "edit-osc") {
      openEditDialog({ deckId: target.deckId, controlId: target.controlId, oscOpen: true });
      return;
    }
    if (action === "toggle-pin") {
      void togglePinQuick(target.deckId, target.controlId);
      return;
    }
    if (action === "rename-control") {
      openEditDialog({ deckId: target.deckId, controlId: target.controlId });
      return;
    }
    if (action === "duplicate-control") {
      void duplicateControlQuick(target.deckId, target.controlId);
      return;
    }
    if (action === "delete-control") {
      void deleteControlQuick(target.deckId, target.controlId);
      return;
    }
    if (action === "rename-deck") {
      openEditDialog({ deckId: target.deckId });
      return;
    }
    if (action === "delete-deck") {
      void deleteDeckQuick(target.deckId);
    }
  }

  // ---------------------------------------------------------------------------
  // Events and startup
  // ---------------------------------------------------------------------------

  function selectDeck(deckId) {
    if (!state || !state.decks.some((deck) => deck.id === deckId)) return;
    if (deckId === currentDeckId) return;
    if (draggingFader) endFaderDrag();
    currentDeckId = deckId;
    persistDeckChoice();
    renderTabs();
    renderDeck();
    renderTopbar();
  }

  function handleGlobalKeyDown(event) {
    if (!state) return;
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if ($("dialog[open]")) return;
    const target = event.target;
    if (target instanceof Element && target.closest("input, textarea, select, [contenteditable='true']")) return;
    if (event.key.length !== 1 || !/[0-9]/.test(event.key)) return;

    const deck = currentDeck();
    if (!deck) return;
    const pads = deck.controls.filter((control) => control.type === "pad");
    if (pads.length === 0) return;
    const index = event.key === "0" ? 9 : Number(event.key) - 1;
    const pad = pads[index];
    if (!pad) return;

    event.preventDefault();
    const element = findPadElement(deck.id, pad.id);
    if (element) flashPad(element);
    triggerControl(deck.id, pad.id);
  }

  async function handleGateSubmit(event) {
    event.preventDefault();
    const input = $("#gate-code");
    const code = normalizeCode(input.value);
    if (code.length !== 8) {
      showGateError("Enter the 8-character pairing code from the desktop app.");
      input.focus();
      return;
    }

    showGateError("");
    authCode = code;
    try {
      localStorage.setItem(STORAGE_CODE, authCode);
    } catch {
      // Ignore storage errors.
    }

    try {
      const res = await apiFetch("/api/state");
      if (res.status === 401) {
        showGateError("That code was not recognized. Check the desktop app and try again.");
        input.focus();
        input.select();
        return;
      }
      if (!res.ok || !res.data?.ok) {
        showGateError(res.data?.error || "Could not connect. Check that the desktop app is running.");
        return;
      }
      enterApp(res.data);
    } catch {
      showGateError("Could not reach the VoidCTRL desktop app. Make sure it is running, then try again.");
    }
  }

  function setupEventListeners() {
    $("#gate-form").addEventListener("submit", handleGateSubmit);
    $("#gate-code").addEventListener("input", (event) => {
      const input = event.target;
      input.value = input.value.toUpperCase().replace(/[^A-Z0-9\- ]/g, "").slice(0, 12);
    });

    $("#deck-tabs").addEventListener("click", (event) => {
      const tab = event.target.closest("[data-deck-id]");
      if (tab) {
        selectDeck(tab.dataset.deckId);
        return;
      }
      if (event.target.closest("#new-layout-btn")) openLayoutDialog();
    });

    loadLocalUiFlags();
    const lockBtn = $("#lock-btn");
    if (lockBtn) lockBtn.addEventListener("click", toggleLayoutLock);
    const arrangeBtn = $("#arrange-btn");
    if (arrangeBtn) arrangeBtn.addEventListener("click", toggleArrangeMode);
    const tapTempoBtn = $("#tap-tempo-btn");
    if (tapTempoBtn) tapTempoBtn.addEventListener("click", () => void sendTapTempo());
    const destDialog = $("#dest-dialog");
    if (destDialog) {
      destDialog.addEventListener("click", handleDestDialogClick);
      destDialog.addEventListener("close", () => {
        destDraft = null;
      });
    }

    const masterBar = $("#master-bar");
    if (masterBar) {
      masterBar.addEventListener("click", handleStageClick);
      masterBar.addEventListener("pointerdown", handleMasterPointerDown);
      masterBar.addEventListener("pointermove", handleStagePointerMove);
      masterBar.addEventListener("keydown", handleFaderKeyDown);
    }
    window.addEventListener("pointermove", handleLongPressMove);
    window.addEventListener("pointerup", handleLongPressEnd);
    window.addEventListener("pointercancel", handleLongPressEnd);
    document.addEventListener("paste", (event) => {
      if (!state || layoutLocked || arrangeMode) return;
      if ($("dialog[open]")) return;
      const target = event.target;
      if (target instanceof Element && target.closest("input, textarea, select, [contenteditable='true']")) return;
      if (!lastTouched || Date.now() - lastTouched.at > 180000) return;
      const text = event.clipboardData?.getData("text/plain") || "";
      if (parseOscAddresses(text).length === 0) return;
      event.preventDefault();
      void applyOscText(lastTouched.deckId, lastTouched.controlId, text);
    });

    const stageControls = $("#stage-controls");
    stageControls.addEventListener("click", handleStageClick);
    stageControls.addEventListener("pointerdown", handleStagePointerDown);
    stageControls.addEventListener("pointermove", handleStagePointerMove);
    stageControls.addEventListener("keydown", handleFaderKeyDown);
    window.addEventListener("pointermove", (event) => {
      if (arrangeDrag) updateArrangeDrag(event);
    });
    window.addEventListener("pointerup", endStageDrags);
    window.addEventListener("pointercancel", endStageDrags);
    window.addEventListener("lostpointercapture", (event) => {
      if (arrangeDrag && event.target === arrangeDrag.el) endArrangeDrag(event);
    });
    window.addEventListener("blur", () => {
      if (arrangeDrag) endArrangeDrag();
      if (draggingFader) endFaderDrag();
      if (draggingXY) endXYDrag();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && arrangeDrag) endArrangeDrag();
    });

    const colorDialog = $("#color-dialog");
    if (colorDialog) {
      const colorArea = $("#color-area");
      colorArea.addEventListener("pointerdown", handleColorAreaPointerDown);
      colorArea.addEventListener("pointermove", handleColorAreaPointerMove);
      window.addEventListener("pointerup", endColorAreaDrag);
      window.addEventListener("pointercancel", endColorAreaDrag);
      $("#color-hue").addEventListener("input", handleColorHueInput);
      colorDialog.addEventListener("close", handleColorDialogClosed);
    }

    loadTheme();
    $("#mobile-setup").addEventListener("click", () => openSettingsDialog("connection"));
    const settingsBtn = $("#settings-btn");
    if (settingsBtn) settingsBtn.addEventListener("click", () => openSettingsDialog());
    const settingsDialog = $("#settings-dialog");
    if (settingsDialog) {
      settingsDialog.addEventListener("click", handleSettingsClick);
      settingsDialog.addEventListener("change", handleSettingsChange);
    }
    $("#target-switch").addEventListener("click", (event) => {
      const button = event.target.closest("[data-target]");
      if (!button || !state) return;
      const target = button.dataset.target;
      if (target === state.target) return;
      const patch = { target };
      if (!STANDALONE) {
        if (target === "madmapper" && currentProtocol() !== "osc") patch.protocol = "osc";
        else if (target !== "madmapper" && currentProtocol() === "osc") patch.protocol = "midi";
      }
      void saveConfig(patch);
    });
    $("#protocol-switch").addEventListener("click", (event) => {
      const button = event.target.closest("[data-protocol]");
      if (!button || !state) return;
      const protocol = button.dataset.protocol;
      if (protocol === state.protocol) return;
      void saveConfig({ protocol });
    });
    $("#osc-host").addEventListener("change", (event) => {
      const host = event.target.value.trim();
      if (!host) {
        renderSidebar();
        return;
      }
      void saveConfig({ oscHost: host });
    });
    $("#osc-port").addEventListener("change", (event) => {
      const port = Number(event.target.value);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        renderSidebar();
        return;
      }
      void saveConfig({ oscPort: port });
    });
    $("#port-select").addEventListener("change", (event) => {
      void saveConfig({ portName: event.target.value || null });
    });
    $("#channel-select").addEventListener("change", (event) => {
      void saveConfig({ channel: Number(event.target.value) });
    });
    $("#refresh-ports").addEventListener("click", () => {
      void refreshPorts();
    });
    $("#network-select").addEventListener("change", (event) => {
      networkIndex = Number(event.target.value) || 0;
      renderPairCard();
    });
    $("#copy-link").addEventListener("click", () => {
      void copyPhoneLink();
    });
    $("#edit-layout-btn").addEventListener("click", openEditDialog);
    $("#edit-scenes-btn").addEventListener("click", openScenesDialog);
    $("#scenes-form").addEventListener("submit", handleScenesSubmit);
    $("#scene-add").addEventListener("click", addDraftScene);
    $("#scenes-list").addEventListener("click", handleScenesListClick);
    $("#scenes-list").addEventListener("input", handleScenesListInput);
    $("#scenes-dialog").addEventListener("close", resetScenesState);
    $("#open-help-btn").addEventListener("click", openHelpDialog);
    $("#setup-help-btn").addEventListener("click", () => {
      closeAllDialogs();
      openHelpDialog();
    });

    const setupBody = $("#setup-body");
    if (setupBody) {
      setupBody.addEventListener("click", (event) => {
        if (!STANDALONE || !state) return;
        const targetBtn = event.target.closest("[data-setup-target]");
        if (targetBtn) {
          const nextTarget = targetBtn.dataset.setupTarget;
          if (nextTarget === state.target) return;
          void saveConfig({ target: nextTarget });
          return;
        }
        if (event.target.closest("#setup-save-connection")) {
          const host = ($("#setup-osc-host")?.value || "").trim();
          const rawPort = $("#setup-osc-port")?.value ?? "";
          const port = Number(rawPort);
          if (!host) {
            toast("Enter the IP address of your PC. Example: 192.168.1.20.", "error");
            return;
          }
          if (/\s/.test(host)) {
            toast("The IP address cannot have spaces.", "error");
            return;
          }
          if (!Number.isInteger(port) || port < 1 || port > 65535) {
            toast("Choose an OSC port from 1 to 65535.", "error");
            return;
          }
          const patch = {};
          if (host !== state.osc?.host) patch.oscHost = host;
          if (port !== state.osc?.port) patch.oscPort = port;
          if (Object.keys(patch).length === 0) {
            toast("Connection is already saved.", "success");
            return;
          }
          void saveConfig(patch).then((ok) => {
            if (ok) toast("Connection saved.", "success");
          });
          return;
        }
        if (event.target.closest("#setup-switch-mode")) {
          const bridge = window.VoidCTRLNative;
          if (bridge && typeof bridge.openChooser === "function") {
            try {
              bridge.openChooser();
            } catch {
              // Ignore bridge errors.
            }
          }
        }
      });
    }

    window.addEventListener("pagehide", () => {
      if (STANDALONE && standaloneSaveTimer) {
        clearTimeout(standaloneSaveTimer);
        standaloneSaveTimer = null;
        saveStandaloneNow();
      }
    });
    document.addEventListener("visibilitychange", () => {
      if (STANDALONE && document.hidden && state) saveStandaloneNow();
    });

    $("#template-grid").addEventListener("click", (event) => {
      const card = event.target.closest("[data-template]");
      if (card) void createLayoutFromTemplate(card.dataset.template);
    });

    $("#edit-form").addEventListener("submit", handleEditSubmit);
    $("#edit-deck-name").addEventListener("input", handleEditDeckNameInput);
    $("#edit-controls").addEventListener("input", handleEditInput);
    $("#edit-controls").addEventListener("change", handleEditInput);
    $("#edit-controls").addEventListener("click", handleEditControlsClick);
    $("#edit-add-pad").addEventListener("click", () => addDraftControl("pad"));
    $("#edit-add-fader").addEventListener("click", () => addDraftControl("fader"));
    $("#edit-add-knob").addEventListener("click", () => addDraftControl("knob"));
    $("#edit-add-xy").addEventListener("click", () => addDraftControl("xy"));
    $("#edit-add-toggle").addEventListener("click", () => addDraftControl("toggle"));
    $("#edit-add-color").addEventListener("click", () => addDraftControl("color"));
    $("#edit-delete-deck").addEventListener("click", handleDeleteDeck);
    $("#edit-dialog").addEventListener("close", resetEditState);
    $("#layout-dialog").addEventListener("close", () => {
      const errorEl = $("#layout-error");
      errorEl.hidden = true;
      errorEl.textContent = "";
    });

    document.addEventListener("click", (event) => {
      const closer = event.target.closest?.("[data-close-dialog]");
      if (closer) {
        const dialog = closer.closest("dialog");
        if (dialog) dialog.close();
        return;
      }
      if (event.target instanceof HTMLDialogElement) event.target.close();
    });

    window.addEventListener("keydown", handleGlobalKeyDown);
    window.addEventListener(
      "pointerdown",
      (event) => {
        if (event.pointerType === "touch") lastTouchPointerAt = performance.now();
      },
      true,
    );
    document.addEventListener("contextmenu", handlePageContextMenu);
    const contextMenu = $("#context-menu");
    if (contextMenu) {
      contextMenu.addEventListener("click", handleContextMenuClick);
      contextMenu.addEventListener("change", handleContextMenuChange);
      contextMenu.addEventListener("input", handleContextMenuInput);
    }
    document.addEventListener("pointerdown", (event) => {
      const menu = $("#context-menu");
      if (!menu || menu.hidden) return;
      if (event.target instanceof Node && menu.contains(event.target)) return;
      // Ignore a mouse-style pointerdown that the phone sends for the same long press.
      if (event.pointerType === "mouse" && inTouchLongPressWindow()) return;
      closeContextMenu();
    });
    window.addEventListener("blur", closeContextMenuOnViewChange);
    window.addEventListener("resize", closeContextMenuOnViewChange);
    window.addEventListener("resize", () => {
      if (state) decorateStageControls();
    });
    if (document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (state) decorateStageControls();
      });
    }
    if (document.fonts?.addEventListener) {
      document.fonts.addEventListener("loadingdone", () => {
        if (state) decorateStageControls();
      });
    }
    window.addEventListener("scroll", closeContextMenuOnViewChange, true);
    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeContextMenu();
    });
    window.addEventListener("online", () => {
      if (appStarted && !wsOpen) {
        wsAttempts = 0;
        if (reconnectTimer) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        connectSocket();
      }
    });
    window.addEventListener("offline", renderTopbar);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && appStarted) {
        if (!wsOpen) {
          wsAttempts = 0;
          if (reconnectTimer) {
            clearTimeout(reconnectTimer);
            reconnectTimer = null;
          }
          connectSocket();
        } else {
          renderTopbar();
          checkSocketNow();
        }
      }
    });
  }

  setupEventListeners();
  void boot();

  if (!STANDALONE && "serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // The app still works when service workers are not available, such as
        // a phone opening the local Wi-Fi address over plain HTTP.
      });
    });
  }
})();
