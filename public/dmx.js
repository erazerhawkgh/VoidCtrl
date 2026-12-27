(() => {
  "use strict";

  const STORAGE_CODE = "voidctrl.pair.v1";
  const CYCLE_CHOICES = [0.25, 0.5, 1, 2, 4, 8, 16, 32];
  const QUANTIZE_LABELS = {
    immediate: "Immediately",
    beat: "Next beat",
    bar: "Next bar",
    "4bars": "Next 4 bars",
    "8bars": "Next 8 bars",
    "16bars": "Next 16 bars",
  };
  const CYCLE_LABELS = { 0.25: "¼ beat", 0.5: "½ beat", 1: "1 beat", 2: "2 beats", 4: "4 beats", 8: "8 beats", 16: "16 beats", 32: "32 beats" };
  const MOVEMENT_MODES = [
    ["none", "None"],
    ["circle", "Circle"],
    ["figure8", "Figure 8"],
    ["sweep", "Sweep"],
    ["random", "Random"],
  ];
  const INTENSITY_MODES = [
    ["steady", "Steady"],
    ["breathe", "Breathe"],
    ["strobe", "Strobe"],
    ["chase", "Chase"],
    ["pulse", "Pulse"],
  ];
  const DISTRIBUTIONS = [
    ["spread", "Spread"],
    ["mirror", "Mirror"],
    ["alternate", "Alternate"],
    ["centerOut", "Centre out"],
    ["outsideIn", "Outside in"],
    ["random", "Random"],
  ];
  const WAVE_CURVES = [
    ["step", "Step"],
    ["linear", "Linear"],
    ["sine", "Sine"],
    ["ease", "Ease in/out"],
    ["exponential", "Exponential"],
  ];
  const COLOR_MODES = [
    ["solid", "Solid"],
    ["spread", "Spread across rig"],
    ["cycle", "Cycle on beat"],
  ];
  const MOD_SOURCES = [
    ["sine", "Sine"],
    ["triangle", "Triangle"],
    ["square", "Square"],
    ["saw", "Saw"],
    ["noise", "Noise"],
  ];
  const MOD_TARGETS = [
    ["dimmer", "Dimmer"],
    ["red", "Red"],
    ["green", "Green"],
    ["blue", "Blue"],
    ["white", "White"],
    ["amber", "Amber"],
    ["uv", "UV"],
    ["warmWhite", "Warm white"],
    ["coldWhite", "Cold white"],
    ["cyan", "Cyan"],
    ["magenta", "Magenta"],
    ["yellow", "Yellow"],
    ["pan", "Pan"],
    ["tilt", "Tilt"],
    ["zoom", "Zoom"],
  ];
  const CALIBRATION_POINTS = [
    ["tl", "Top left"],
    ["tr", "Top right"],
    ["center", "Centre"],
    ["bl", "Bottom left"],
    ["br", "Bottom right"],
  ];
  const CHANNEL_ROLES = [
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
  const ROLE_LABELS = {
    unused: "Unused",
    dimmer: "Dimmer",
    red: "Red",
    green: "Green",
    blue: "Blue",
    white: "White",
    amber: "Amber",
    uv: "UV",
    warmWhite: "Warm white",
    coldWhite: "Cold white",
    cyan: "Cyan",
    magenta: "Magenta",
    yellow: "Yellow",
    pan: "Pan",
    panFine: "Pan fine",
    tilt: "Tilt",
    tiltFine: "Tilt fine",
    zoom: "Zoom",
    strobe: "Strobe",
    shutter: "Shutter",
    colorWheel: "Colour wheel",
  };
  const BUILTIN_PROFILES = [
    { id: "rgb-par", name: "RGB PAR (3 ch)", builtIn: true, channels: ["red", "green", "blue"] },
    { id: "rgbw-par", name: "RGBW PAR (4 ch)", builtIn: true, channels: ["red", "green", "blue", "white"] },
    { id: "rgba-par", name: "RGBA PAR (4 ch)", builtIn: true, channels: ["red", "green", "blue", "amber"] },
    { id: "rgbwa-par", name: "RGBWA PAR (5 ch)", builtIn: true, channels: ["red", "green", "blue", "white", "amber"] },
    { id: "rgbwa-uv-par", name: "RGBWA+UV hex PAR (6 ch)", builtIn: true, channels: ["red", "green", "blue", "white", "amber", "uv"] },
    { id: "rgb-uv-par", name: "RGB+UV PAR (4 ch)", builtIn: true, channels: ["red", "green", "blue", "uv"] },
    { id: "rgb-cct-par", name: "RGB+CCT PAR (5 ch)", builtIn: true, channels: ["red", "green", "blue", "warmWhite", "coldWhite"] },
    { id: "cmy-3ch", name: "CMY colour module (3 ch)", builtIn: true, channels: ["cyan", "magenta", "yellow"] },
    { id: "ww-cw-2ch", name: "WW/CW tunable white (2 ch)", builtIn: true, channels: ["warmWhite", "coldWhite"] },
    { id: "dimmer-par", name: "Dimmer PAR (1 ch)", builtIn: true, channels: ["dimmer"] },
    {
      id: "moving-head-12ch",
      name: "Moving head RGBW (12 ch)",
      builtIn: true,
      channels: ["pan", "panFine", "tilt", "tiltFine", "dimmer", "red", "green", "blue", "white", "zoom", "strobe", "colorWheel"],
    },
  ];
  const NEW_PROFILE_DEFAULT_ROLES = ["red", "green", "blue", "white", "dimmer", "pan", "tilt", "zoom", "strobe", "colorWheel"];
  const PROFILE_AXIS_MODES = [
    ["0", "Off"],
    ["8", "8-bit (1 ch)"],
    ["16", "16-bit (2 ch)"],
  ];

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  let state = null;
  let status = null;
  let isLocal = false;
  let activeGroupId = null;
  let renderedRev = -1;
  let rigOpen = false;
  let rigTab = "fixtures";
  let editorHold = false;
  let needsRender = false;
  let authCode = "";
  let cycleChoice = 1;
  let masterHoldUntil = 0;
  let flashHeld = false;
  let bpmHoldUntil = 0;
  let transportChain = Promise.resolve();
  let ws = null;
  let wsAttempts = 0;
  let reconnectTimer = null;
  let hasShownSocketError = false;
  let fixtureLibrary = null;
  let fixtureLibraryIndex = [];
  let fixtureLibraryLoading = false;
  let fixtureLibraryError = "";
  let libraryQuery = "";
  let libraryLimit = 40;
  let librarySelection = null;
  let libraryGroupId = null;
  let libraryAddress = "";
  let lastRecordNoteAt = 0;
  let recordNotePrimed = false;
  const LIBRARY_PAGE_SIZE = 40;

  const debounces = new Map();
  const toastHistory = new Map();

  // ---------------------------------------------------------------------------
  // Small helpers
  // ---------------------------------------------------------------------------

  function esc(value) {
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

  function formatCodeForInput(code) {
    return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
  }

  function later(key, ms, callback) {
    if (debounces.has(key)) clearTimeout(debounces.get(key));
    debounces.set(
      key,
      setTimeout(() => {
        debounces.delete(key);
        callback();
      }, ms),
    );
  }

  function allProfiles() {
    return [...BUILTIN_PROFILES, ...(state?.customProfiles || [])];
  }

  function profileFor(profileId) {
    return allProfiles().find((profile) => profile.id === profileId) || null;
  }

  function activeGroup() {
    if (!state) return null;
    return state.groups.find((group) => group.id === activeGroupId) || state.groups[0] || null;
  }

  function groupFixtures(groupId) {
    return state ? state.fixtures.filter((fixture) => fixture.groupId === groupId) : [];
  }

  function movingHeadFixtures() {
    if (!state) return [];
    return state.fixtures.filter((fixture) => {
      const profile = profileFor(fixture.profileId);
      return Boolean(profile && profile.channels.includes("pan") && profile.channels.includes("tilt"));
    });
  }

  function calibrationReady(calibration) {
    return Boolean(calibration && calibration.tl && calibration.tr && calibration.bl && calibration.br);
  }

  function calibrationPercent(value) {
    return `${(clamp(Number(value) || 0, 0, 1) * 100).toFixed(1)}%`;
  }

  function parseHexColors(text) {
    return String(text ?? "")
      .split(/[\s,]+/)
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => (part.startsWith("#") ? part : `#${part}`));
  }

  function safeColor(value) {
    return /^#[0-9a-fA-F]{6}$/.test(String(value)) ? String(value) : "#888888";
  }

  function hexToRgb(hex) {
    const value = safeColor(hex).slice(1);
    return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
  }

  function hexToRgba(hex, alpha) {
    const [r, g, b] = hexToRgb(hex);
    return `rgba(${r}, ${g}, ${b}, ${clamp(alpha, 0, 1).toFixed(3)})`;
  }

  function beatLabel(value) {
    const number = Number(value);
    if (CYCLE_LABELS[number]) return CYCLE_LABELS[number];
    return `${number} beats`;
  }

  function formatBy(kind, value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return "";
    switch (kind) {
      case "percent":
      case "phase":
        return `${Math.round(number * 100)}%`;
      case "deg":
        return `${Math.round(number)}°`;
      case "hz":
        return `${number.toFixed(2)} Hz`;
      case "bpm":
        return `${Math.round(number)}`;
      default:
        return String(number);
    }
  }

  function optionsHtml(pairs, current) {
    const source = pairs.map(([value, label]) => ({ value: String(value), label }));
    if (!source.some((item) => item.value === String(current))) {
      source.push({ value: String(current), label: `${current}` });
    }
    return source
      .map(
        (item) =>
          `<option value="${esc(item.value)}"${item.value === String(current) ? " selected" : ""}>${esc(item.label)}</option>`,
      )
      .join("");
  }

  function cycleOptions(current) {
    return optionsHtml(
      CYCLE_CHOICES.map((value) => [String(value), CYCLE_LABELS[value]]),
      current,
    );
  }

  function setSelectValue(select, value) {
    if (!select) return;
    const text = String(value);
    if (!Array.from(select.options).some((option) => option.value === text)) {
      const option = document.createElement("option");
      option.value = text;
      option.textContent = `${text} beats`;
      select.append(option);
    }
    select.value = text;
  }

  function toast(message, kind = "", key = "") {
    const now = Date.now();
    if (key) {
      const last = toastHistory.get(key) || 0;
      if (now - last < 1400) return;
      toastHistory.set(key, now);
    }
    const region = $("#toast-region");
    if (!region) return;
    const node = document.createElement("div");
    node.className = `toast${kind ? ` is-${kind}` : ""}`;
    node.textContent = message;
    region.append(node);
    setTimeout(() => node.remove(), 3400);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------------------
  // API and sockets
  // ---------------------------------------------------------------------------

  async function apiFetch(pathname, options = {}) {
    const headers = new Headers(options.headers || {});
    if (authCode) headers.set("x-voidctrl-code", authCode);
    let body = options.body;
    if (body !== undefined && typeof body !== "string") body = JSON.stringify(body);
    if (body !== undefined && !headers.has("content-type")) headers.set("content-type", "application/json");
    const response = await fetch(pathname, {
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
          // Storage may be blocked. The session still works.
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

  function showGateError(message) {
    const el = $("#dmx-gate-error");
    if (!el) return;
    el.textContent = message;
    el.hidden = !message;
  }

  function showGate(message) {
    $("#dmx-boot").hidden = true;
    $("#dmx-app").hidden = true;
    $("#dmx-gate").hidden = false;
    showGateError(message || "");
    const input = $("#dmx-gate-code");
    if (input && !input.value && authCode) input.value = formatCodeForInput(authCode);
  }

  function showApp() {
    $("#dmx-boot").hidden = true;
    $("#dmx-gate").hidden = true;
    $("#dmx-app").hidden = false;
  }

  function handleUnauthorized() {
    closeSocket();
    showGate("");
  }

  async function dmxAction(action, fields = {}) {
    if (!isLocal) {
      toast("DMX controls are only available on the desktop app.", "error", "viewer");
      return { ok: false };
    }
    try {
      const res = await apiFetch("/api/dmx/action", { method: "POST", body: { action, ...fields } });
      if (!res.ok || !res.data?.ok) {
        if (res.status === 401) {
          handleUnauthorized();
          return { ok: false };
        }
        const message = res.data?.error || "That action did not work.";
        toast(message, "error", `action:${message}`);
        if (res.data?.state) applyConfig(res.data.state, res.data.status);
        return { ok: false };
      }
      applyConfig(res.data.state, res.data.status);
      return res.data;
    } catch {
      toast("The desktop app did not answer. Check that VoidCtrl is running.", "error", "offline");
      return { ok: false };
    }
  }

  /** Transport actions run one after another, so a quick flash tap cannot overtake itself. */
  function queueTransport(patch) {
    transportChain = transportChain
      .then(() => dmxAction("setTransport", patch))
      .catch(() => undefined);
    return transportChain;
  }

  function connectSocket() {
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
      wsAttempts = 0;
      hasShownSocketError = false;
      if (status) applyStatus(status);
    };
    socket.onmessage = (event) => {
      if (ws !== socket) return;
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!message || typeof message !== "object") return;
      if (message.type === "dmx") applyConfig(message.state, message.status);
      else if (message.type === "dmx-status" && message.status) applyStatus(message.status);
    };
    socket.onclose = () => {
      if (ws !== socket) return;
      ws = null;
      if (!hasShownSocketError) {
        hasShownSocketError = true;
        toast("Live updates paused. Reconnecting to the desktop app…", "error", "socket");
      }
      scheduleReconnect();
    };
    socket.onerror = () => {
      try {
        socket.close();
      } catch {
        // Ignore a close error.
      }
    };
  }

  function scheduleReconnect() {
    if (reconnectTimer) return;
    const delay = Math.min(4000, 350 * 2 ** Math.min(wsAttempts, 4));
    wsAttempts += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connectSocket();
    }, delay);
  }

  function closeSocket() {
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
        // Ignore.
      }
      ws = null;
    }
  }

  async function boot() {
    readEntryCode();
    try {
      const res = await apiFetch("/api/dmx/state");
      if (res.status === 401) {
        showGate("");
        return;
      }
      if (!res.ok || !res.data?.ok) {
        showGate(res.data?.error || "Could not reach the VoidCtrl desktop app.");
        return;
      }
      // Every paired device can operate DMX, just like the pads and faders on the phone remote.
      isLocal = true;
      state = res.data.state;
      status = res.data.status || null;
      activeGroupId = state?.groups?.[0]?.id || null;
      renderedRev = -1;
      showApp();
      maybeRenderConfig(true);
      if (status) applyStatus(status, true);
      connectSocket();
    } catch (error) {
      console.error("VoidCtrl DMX could not start:", error);
      showGate("Could not reach the VoidCtrl desktop app. Make sure it is running, then try again.");
    }
  }

  function applyConfig(nextState, nextStatus) {
    if (!nextState) return;
    if (!state || nextState.rev >= state.rev) {
      const changed = !state || nextState.rev !== state.rev;
      state = nextState;
      if (!activeGroupId || !state.groups.some((group) => group.id === activeGroupId)) {
        activeGroupId = state.groups[0]?.id || null;
      }
      if (changed) maybeRenderConfig();
    }
    if (nextStatus) applyStatus(nextStatus);
  }

  // ---------------------------------------------------------------------------
  // Editor render
  // ---------------------------------------------------------------------------

  function isEditorControl(element) {
    return (
      element instanceof Element &&
      element.matches("input, select, textarea") &&
      Boolean(element.closest("[data-hold]"))
    );
  }

  function maybeRenderConfig(force = false) {
    if (!state) return;
    if (editorHold) {
      needsRender = true;
      return;
    }
    if (!force && state.rev === renderedRev) return;

    renderedRev = state.rev;
    needsRender = false;
    renderScenes();
    renderClips();
    renderInputForm();
    renderGroupTabs();
    renderGroupEditor();
    renderPreviewList();
    renderCalibrationCard();
    renderOutputForm();
    if (rigOpen) renderRigDialog();
    if (status) applyStatus(status);
  }

  function flushRender() {
    if (editorHold) return;
    if (needsRender || state.rev !== renderedRev) maybeRenderConfig();
  }

  function renderScenes() {
    const list = $("#scene-list");
    const scenes = state.scenes || [];
    $("#scene-count").textContent = `${scenes.length} / 24`;
    if (scenes.length === 0) {
      list.innerHTML =
        '<div class="scene-empty">No scenes yet. Shape the layers on the right, then capture them here.</div>';
      return;
    }
    list.innerHTML = scenes
      .map(
        (scene, index) => `
        <div class="scene-item" data-scene-item="${esc(scene.id)}">
          <button type="button" class="scene-trigger" data-action="trigger-scene" data-scene-id="${esc(scene.id)}" title="Trigger ${esc(scene.name)}">
            <span class="scene-index">${index + 1}</span>
            <span class="scene-name">${esc(scene.name)}</span>
          </button>
          <button type="button" class="icon-btn" data-action="rename-scene" data-scene-id="${esc(scene.id)}" aria-label="Rename ${esc(scene.name)}" title="Rename">✎</button>
          <button type="button" class="icon-btn" data-action="remove-scene" data-scene-id="${esc(scene.id)}" aria-label="Delete ${esc(scene.name)}" title="Delete">×</button>
        </div>`,
      )
      .join("");
  }

  function renderClips() {
    const list = $("#clip-list");
    if (!list) return;
    const clips = state.clips || [];
    const count = $("#loop-count");
    if (count) count.textContent = `${clips.length} / 16`;
    if (clips.length === 0) {
      list.innerHTML =
        '<div class="scene-empty">No loops yet. Turn on Listen for Art-Net, start the clock, then press Record for 1 to 16 bars.</div>';
      return;
    }
    list.innerHTML = clips
      .map((clip) => {
        const channels = Array.isArray(clip.tracks) ? clip.tracks.length : 0;
        const meta = `${clip.bars} bar${clip.bars === 1 ? "" : "s"} · ${channels} ch`;
        return `
        <div class="scene-item clip-item" data-clip-item="${esc(clip.id)}">
          <button type="button" class="scene-trigger" data-action="play-clip" data-clip-id="${esc(clip.id)}" title="Play ${esc(clip.name)} (starts on beat 1)">
            <span class="scene-index" data-clip-toggle aria-hidden="true">▶</span>
            <span class="scene-name">${esc(clip.name)}</span>
            <span class="clip-meta mono">${esc(meta)}</span>
          </button>
          <button type="button" class="icon-btn" data-action="rename-clip" data-clip-id="${esc(clip.id)}" aria-label="Rename ${esc(clip.name)}" title="Rename">✎</button>
          <button type="button" class="icon-btn" data-action="remove-clip" data-clip-id="${esc(clip.id)}" aria-label="Delete ${esc(clip.name)}" title="Delete">×</button>
        </div>`;
      })
      .join("");
    if (status) applyClipStatus(status);
  }

  function renderInputForm() {
    const input = state.input || { enabled: false, port: 6454, universe: 0 };
    const enabled = $("#in-enabled");
    const port = $("#in-port");
    const universe = $("#in-universe");
    if (enabled) enabled.checked = Boolean(input.enabled);
    if (port) port.value = input.port;
    if (universe) universe.value = input.universe + 1;
  }

  function renderGroupTabs() {
    const tabs = $("#group-tabs");
    if (!state.groups.length) {
      tabs.innerHTML = "";
      return;
    }
    tabs.innerHTML = state.groups
      .map((group) => {
        const count = groupFixtures(group.id).length;
        const classes = ["group-tab"];
        if (group.id === activeGroupId) classes.push("is-active");
        if (!group.enabled) classes.push("is-off");
        return `<button type="button" class="${classes.join(" ")}" data-action="select-group" data-group-id="${esc(group.id)}" aria-pressed="${group.id === activeGroupId}">
          ${esc(group.name)}<span class="group-tab-count">${count}</span>
        </button>`;
      })
      .join("");
  }

  function controlSelect(label, layer, field, options, value, numeric = true, testId = "") {
    return `<label class="ctl">
      <span class="ctl-head"><span>${esc(label)}</span></span>
      <select class="select-input" data-layer="${esc(layer)}" data-field="${esc(field)}"${numeric ? ' data-num="1"' : ""}${testId ? ` data-test="${esc(testId)}"` : ""}>${options}</select>
    </label>`;
  }

  function rangeControl(label, layer, field, value, min, max, step, format) {
    return `<label class="ctl">
      <span class="ctl-head"><span>${esc(label)}</span><output>${esc(formatBy(format, value))}</output></span>
      <input type="range" data-layer="${esc(layer)}" data-field="${esc(field)}" data-format="${esc(format)}" min="${min}" max="${max}" step="${step}" value="${value}" />
    </label>`;
  }

  function segButtons(layer, modes, current) {
    return `<div class="seg" role="group" aria-label="${esc(layer)} mode">
      ${modes
        .map(
          ([value, label]) =>
            `<button type="button" class="seg-btn${value === current ? " is-active" : ""}" data-action="layer-mode" data-layer="${esc(layer)}" data-value="${esc(value)}" aria-pressed="${value === current}">${esc(label)}</button>`,
        )
        .join("")}
    </div>`;
  }

  function paletteTiles(group) {
    return `<div class="palette-grid">${state.palettes
      .map((palette) => {
        const active = palette.id === group.paletteId;
        return `<button type="button" class="palette-tile${active ? " is-active" : ""}" data-action="pick-palette" data-palette-id="${esc(palette.id)}" aria-pressed="${active}" title="${esc(palette.name)}">
          <span class="palette-swatches">${palette.colors.map((color) => `<span style="--swatch:${safeColor(color)}"></span>`).join("")}</span>
          <span class="palette-name">${esc(palette.name)}</span>
        </button>`;
      })
      .join("")}</div>`;
  }

  function colorHint(layer) {
    if (layer.mode === "solid") return "Every fixture in the group uses the first palette colour.";
    if (layer.mode === "spread") return "Palette colours are shared across the fixtures in the group.";
    return "Palette steps advance with the beat clock. Phase spread turns the palette into a wave.";
  }

  function modRowHtml(modulator, index) {
    const off = modulator.enabled === false;
    return `<div class="mod-row${off ? " is-off" : ""}" data-mod-index="${index}">
      <label class="mod-toggle" title="Enable modulator">
        <input type="checkbox" data-mod-toggle data-mod-index="${index}" ${off ? "" : "checked"} aria-label="Enable modulator ${index + 1}" />
        <span></span>
      </label>
      <select class="select-input" data-mod-field="source" data-mod-index="${index}" aria-label="Modulator ${index + 1} source">${optionsHtml(MOD_SOURCES, modulator.source)}</select>
      <span class="mod-arrow" aria-hidden="true">→</span>
      <select class="select-input" data-mod-field="target" data-mod-index="${index}" aria-label="Modulator ${index + 1} target">${optionsHtml(MOD_TARGETS, modulator.target)}</select>
      <label class="mod-mini mod-speed">
        <span>Speed</span>
        <input class="text-input" type="number" data-mod-field="speedHz" data-mod-index="${index}" min="0.05" max="20" step="0.05" value="${modulator.speedHz}" aria-label="Modulator ${index + 1} speed in hertz" />
      </label>
      <label class="mod-mini">
        <span>Depth <output>${esc(formatBy("percent", modulator.depth))}</output></span>
        <input type="range" data-mod-field="depth" data-mod-index="${index}" data-format="percent" min="0" max="1" step="0.01" value="${modulator.depth}" aria-label="Modulator ${index + 1} depth" />
      </label>
      <label class="mod-mini">
        <span>Spread <output>${esc(formatBy("deg", modulator.spread))}</output></span>
        <input type="range" data-mod-field="spread" data-mod-index="${index}" data-format="deg" min="0" max="360" step="1" value="${modulator.spread}" aria-label="Modulator ${index + 1} phase spread" />
      </label>
      <label class="mod-mini">
        <span>Phase <output>${esc(formatBy("phase", modulator.phase))}</output></span>
        <input type="range" data-mod-field="phase" data-mod-index="${index}" data-format="phase" min="0" max="1" step="0.01" value="${modulator.phase}" aria-label="Modulator ${index + 1} phase" />
      </label>
      <button type="button" class="icon-btn" data-action="remove-mod" data-mod-index="${index}" title="Remove modulator" aria-label="Remove modulator ${index + 1}">×</button>
    </div>`;
  }

  function renderGroupEditor() {
    const root = $("#group-editor");
    const group = activeGroup();
    if (!group) {
      root.innerHTML =
        '<div class="empty-panel"><strong>No groups yet</strong>Add a group, then assign fixtures to it in <b>Edit rig</b>. Each group has its own colour, movement, intensity, and modulation layers.</div>';
      return;
    }

    const color = group.color;
    const movement = group.movement;
    const intensity = group.intensity;
    const mix = group.modulators || [];
    const count = groupFixtures(group.id).length;
    const heads = movingHeadFixtures().filter((fixture) => fixture.groupId === group.id);
    const readyHeads = heads.filter((fixture) => calibrationReady(fixture.calibration)).length;

    root.innerHTML = `<div class="group-panel">
      <div class="group-head">
        <div class="group-head-left">
          <input class="group-name-input" type="text" maxlength="28" value="${esc(group.name)}" data-group-name aria-label="Group name" />
        </div>
        <div class="group-head-actions">
          <span class="soft-badge">${count} fixture${count === 1 ? "" : "s"}</span>
          <button type="button" class="btn btn-small btn-danger-ghost" data-action="remove-group">Remove group</button>
        </div>
      </div>
      <div class="group-body">
        <section class="layer">
          <div class="layer-head">
            <div class="layer-title"><span class="layer-num">01</span><h3>Colour</h3></div>
            <p class="layer-note">Palette changes never touch movement or dimmer.</p>
          </div>
          ${paletteTiles(group)}
          <div class="ctl-grid cols-3 color-controls">
            ${controlSelect("Colour mode", "color", "mode", optionsHtml(COLOR_MODES, color.mode), color.mode, false)}
            ${controlSelect("Palette cycle", "color", "cycleBeats", cycleOptions(color.cycleBeats), color.cycleBeats, true)}
            ${rangeControl("Phase spread", "color", "phaseSpread", color.phaseSpread, 0, 360, 5, "deg")}
          </div>
          <p class="mode-hint">${esc(colorHint(color))}</p>
        </section>

        <section class="layer">
          <div class="layer-head">
            <div class="layer-title"><span class="layer-num">02</span><h3>Movement</h3></div>
            <p class="layer-note">Circle, figure 8, sweep, or random pan and tilt. RGB PARs ignore this layer.</p>
          </div>
          ${segButtons("movement", MOVEMENT_MODES, movement.mode)}
          <div class="ctl-grid movement-controls">
            ${controlSelect("Cycle", "movement", "cycleBeats", cycleOptions(movement.cycleBeats), movement.cycleBeats, true)}
            ${rangeControl("Amplitude", "movement", "amp", movement.amp, 0, 1, 0.01, "percent")}
            ${rangeControl("Phase spread", "movement", "phaseSpread", movement.phaseSpread, 0, 360, 5, "deg")}
            ${controlSelect("Distribution", "movement", "distribution", optionsHtml(DISTRIBUTIONS, movement.distribution), movement.distribution, false)}
          </div>
          <div class="limits">
            <div class="limits-head"><span class="limits-title">Dancefloor limits</span><span>Keep moving heads on the floor and off the walls.</span></div>
            <div class="limits-grid">
              <div class="limit-row">
                <span>Pan</span>
                <input type="range" data-layer="movement" data-field="panMin" data-format="percent" data-bound="panMin" min="0" max="1" step="0.01" value="${movement.panMin}" aria-label="Pan minimum" />
                <output>${esc(formatBy("percent", movement.panMin))}</output>
                <input type="range" data-layer="movement" data-field="panMax" data-format="percent" data-bound="panMax" min="0" max="1" step="0.01" value="${movement.panMax}" aria-label="Pan maximum" />
                <output>${esc(formatBy("percent", movement.panMax))}</output>
              </div>
              <div class="limit-row">
                <span>Tilt</span>
                <input type="range" data-layer="movement" data-field="tiltMin" data-format="percent" data-bound="tiltMin" min="0" max="1" step="0.01" value="${movement.tiltMin}" aria-label="Tilt minimum" />
                <output>${esc(formatBy("percent", movement.tiltMin))}</output>
                <input type="range" data-layer="movement" data-field="tiltMax" data-format="percent" data-bound="tiltMax" min="0" max="1" step="0.01" value="${movement.tiltMax}" aria-label="Tilt maximum" />
                <output>${esc(formatBy("percent", movement.tiltMax))}</output>
              </div>
            </div>
          </div>
          ${
            heads.length
              ? `<div class="calibration-cta">
                  <div class="calibration-cta-copy">
                    <span class="limits-title">Moving-head calibration</span>
                    <span class="calibration-cta-note">${readyHeads ? `${readyHeads} of ${heads.length} head${heads.length === 1 ? "" : "s"} use a mapped room area.` : "Teach each head the four corners and the middle, so all heads share one area."}</span>
                  </div>
                  <button type="button" class="btn btn-small" data-action="open-calibration" data-group-id="${esc(group.id)}">Calibrate moving heads</button>
                </div>`
              : ""
          }
        </section>

        <section class="layer">
          <div class="layer-head">
            <div class="layer-title"><span class="layer-num">03</span><h3>Intensity &amp; effects</h3></div>
            <p class="layer-note">Breathe, strobe, chase, or pulse. All values come from the beat clock.</p>
          </div>
          ${segButtons("intensity", INTENSITY_MODES, intensity.mode)}
          <div class="ctl-grid intensity-controls">
            ${controlSelect("Cycle", "intensity", "cycleBeats", cycleOptions(intensity.cycleBeats), intensity.cycleBeats, true)}
            ${rangeControl("Depth", "intensity", "depth", intensity.depth, 0, 1, 0.01, "percent")}
            ${rangeControl("Phase spread", "intensity", "phaseSpread", intensity.phaseSpread, 0, 360, 5, "deg")}
            ${controlSelect("Distribution", "intensity", "distribution", optionsHtml(DISTRIBUTIONS, intensity.distribution), intensity.distribution, false)}
            ${controlSelect("Curve", "intensity", "curve", optionsHtml(WAVE_CURVES, intensity.curve), intensity.curve, false)}
          </div>
        </section>

        <section class="layer modulators">
          <div class="mod-head">
            <div class="layer-title"><span class="layer-num">04</span><h3>Modulators</h3></div>
            <button type="button" class="btn btn-small" data-action="add-mod" ${mix.length >= 8 ? "disabled" : ""}>+ Add modulator</button>
          </div>
          <p class="layer-note" style="margin: -4px 0 10px">Assign an LFO to one parameter. It adds to the base layer without replacing it.</p>
          <div class="mod-list">
            ${
              mix.length
                ? mix.map((modulator, index) => modRowHtml(modulator, index)).join("")
                : '<div class="mod-empty">No modulators in this group. Add one to move a parameter with a sine, triangle, square, saw, or noise wave.</div>'
            }
          </div>
        </section>
      </div>
    </div>`;
  }

  // ---------------------------------------------------------------------------
  // Moving-head calibration
  // ---------------------------------------------------------------------------

  function calibrationAxisHtml(axis, label, value) {
    return `<div class="calib-axis">
      <span class="calib-axis-name">${label}</span>
      <button type="button" class="btn btn-small btn-ghost" data-action="calib-nudge" data-axis="${axis}" data-delta="-0.01" aria-label="${label} minus 1 percent">−1%</button>
      <button type="button" class="btn btn-small btn-ghost" data-action="calib-nudge" data-axis="${axis}" data-delta="-0.002" aria-label="${label} minus 0.2 percent">−0.2%</button>
      <input id="calib-${axis}" type="range" min="0" max="1" step="0.002" value="${clamp(Number(value) || 0, 0, 1)}" data-calib-axis="${axis}" aria-label="Calibration ${label.toLowerCase()}" />
      <output id="calib-${axis}-out" class="mono">${calibrationPercent(value)}</output>
      <button type="button" class="btn btn-small btn-ghost" data-action="calib-nudge" data-axis="${axis}" data-delta="0.002" aria-label="${label} plus 0.2 percent">+0.2%</button>
      <button type="button" class="btn btn-small btn-ghost" data-action="calib-nudge" data-axis="${axis}" data-delta="0.01" aria-label="${label} plus 1 percent">+1%</button>
    </div>`;
  }

  function calibrationPointHtml(calibration, id, label) {
    const point = calibration ? calibration[id] : null;
    const value = point ? `${calibrationPercent(point.pan)} · ${calibrationPercent(point.tilt)}` : "Not set";
    return `<div class="calib-point calib-point-${id}">
      <span class="calib-point-name">${label}</span>
      <span class="calib-point-value mono">${value}</span>
      <div class="calib-point-buttons">
        ${point ? `<button type="button" class="btn btn-small btn-ghost" data-action="calib-go" data-point="${id}">Go</button>` : ""}
        <button type="button" class="btn btn-small${point ? "" : " btn-primary"}" data-action="calib-set" data-point="${id}">${point ? "Update" : "Set"}</button>
      </div>
    </div>`;
  }

  function calibrationHtml(fixture, session) {
    const calibration = fixture.calibration || null;
    const heads = movingHeadFixtures();
    const corners = ["tl", "tr", "br", "bl"].filter((id) => calibration && calibration[id]).length;
    const ready = corners === 4;
    return `<div class="calib-head-row">
        <label class="ctl calib-fixture-pick">
          <span class="ctl-head"><span>Moving head</span></span>
          <select class="select-input" data-calib-fixture>${optionsHtml(
            heads.map((head) => [head.id, head.name]),
            fixture.id,
          )}</select>
        </label>
        <span class="soft-badge${ready ? " is-on" : ""}">${ready ? "Room area on" : `${corners} of 4 corners`}</span>
      </div>
      <p class="hint">Aim the head at the four corners of the area it may use, then at the middle. Press Set at each spot. A head with four corners set moves inside that area; 100% amplitude reaches the corners. While you calibrate, the dimmer is on at master level, so you can see the beam.</p>
      <div class="calib-controls">
        ${calibrationAxisHtml("pan", "Pan", session.pan)}
        ${calibrationAxisHtml("tilt", "Tilt", session.tilt)}
      </div>
      <div class="calib-room">
        <span class="calib-room-note">Back of the room</span>
        <div class="calib-room-grid">
          ${CALIBRATION_POINTS.map(([id, label]) => calibrationPointHtml(calibration, id, label)).join("\n          ")}
        </div>
        <span class="calib-room-note">Front of the room</span>
      </div>
      <div class="calib-foot">
        <button type="button" class="btn btn-small btn-danger-ghost" data-action="calib-clear">Clear calibration</button>
        <span class="hint">Saved with your rig. The group's colour, movement, and intensity layers stay the same.</span>
      </div>`;
  }

  function renderCalibrationCard() {
    const card = $("#calibration-card");
    const body = $("#calibration-body");
    if (!card || !body) return;
    const session = status?.calibration || null;
    const fixture = session && state ? state.fixtures.find((item) => item.id === session.fixtureId) : null;
    const heads = movingHeadFixtures();
    if (!session || !fixture || !heads.some((item) => item.id === fixture.id)) {
      card.hidden = true;
      delete card.dataset.fixtureId;
      body.innerHTML = "";
      return;
    }
    card.hidden = false;
    card.dataset.fixtureId = fixture.id;
    body.innerHTML = calibrationHtml(fixture, session);
    updateCalibrationSliders(session);
  }

  function updateCalibrationSliders(session) {
    const active = document.activeElement;
    for (const axis of ["pan", "tilt"]) {
      const slider = $(`#calib-${axis}`);
      const output = $(`#calib-${axis}-out`);
      if (slider && active !== slider) slider.value = String(clamp(Number(session[axis]) || 0, 0, 1));
      if (output) output.textContent = calibrationPercent(session[axis]);
    }
  }

  function syncCalibration(next) {
    const card = $("#calibration-card");
    if (!card) return;
    const session = next.calibration || null;
    if (!session) {
      if (!card.hidden) renderCalibrationCard();
      return;
    }
    const fixture = state.fixtures.find((item) => item.id === session.fixtureId);
    if (!fixture) {
      renderCalibrationCard();
      return;
    }
    if (card.hidden || card.dataset.fixtureId !== fixture.id) renderCalibrationCard();
    else updateCalibrationSliders(session);
  }

  function sendCalibrationMove(fixtureId, patch, immediate = false) {
    if (immediate) {
      void dmxAction("moveCalibration", { fixtureId, ...patch });
      return;
    }
    later(`calib:${fixtureId}`, 60, () => void dmxAction("moveCalibration", { fixtureId, ...patch }));
  }

  function renderPreviewList() {
    const grid = $("#rig-grid");
    if (!state.fixtures.length) {
      grid.innerHTML = '<div class="rig-empty" style="grid-column:1/-1">No fixtures patched yet. Open Edit rig to add one.</div>';
      return;
    }
    grid.innerHTML = state.fixtures
      .map((fixture) => {
        const profile = profileFor(fixture.profileId);
        const moving = Boolean(profile && (profile.channels.includes("pan") || profile.channels.includes("tilt")));
        const channels = profile ? profile.channels.length : 0;
        return `<div class="fixture-card" data-preview-id="${esc(fixture.id)}" title="${esc(fixture.name)} · ${esc(profile?.name || "Unknown profile")} · address ${fixture.address}–${fixture.address + Math.max(0, channels - 1)}">
          <div class="fixture-light">
            <span class="fixture-addr mono">@${fixture.address}</span>
            ${moving ? '<span class="fixture-head-dot" aria-hidden="true"></span>' : ""}
          </div>
          <div class="fixture-meta">
            <span class="fixture-name">${esc(fixture.name)}</span>
            <span class="fixture-level mono" data-preview-level>0%</span>
          </div>
          <div class="fixture-meter"><i></i></div>
        </div>`;
      })
      .join("");
    applyPreview();
  }

  function renderOutputForm() {
    const output = state.output;
    $("#out-enabled").checked = Boolean(output.enabled);
    $("#out-host").value = output.host;
    $("#out-port").value = output.port;
    $("#out-universe").value = output.universe + 1;
    const fps = $("#out-fps");
    if (!Array.from(fps.options).some((option) => option.value === String(output.fps))) {
      const option = document.createElement("option");
      option.value = String(output.fps);
      option.textContent = `${output.fps} fps`;
      fps.append(option);
    }
    fps.value = String(output.fps);
  }

  // ---------------------------------------------------------------------------
  // Rig editor
  // ---------------------------------------------------------------------------

  function nextFreeAddress() {
    const profiles = allProfiles();
    const fixtures = [...state.fixtures].sort((a, b) => a.address - b.address);
    let address = 1;
    for (const fixture of fixtures) {
      const profile = profiles.find((item) => item.id === fixture.profileId);
      const end = fixture.address + (profile ? profile.channels.length : 1) - 1;
      if (address + 0 < fixture.address) {
        // A gap before this fixture. Try a 1-channel fixture here; the engine checks the real profile.
        return address;
      }
      if (address <= end) address = end + 1;
    }
    return Math.min(address, 512);
  }

  function profileOptions(current) {
    return optionsHtml(
      allProfiles().map((profile) => [profile.id, `${profile.name}`]),
      current,
    );
  }

  function groupOptions(current) {
    return optionsHtml(
      [["", "No group"], ...(state.groups || []).map((group) => [group.id, group.name])],
      current || "",
    );
  }

  function swatchPreviewHtml(colorsText) {
    const colors = parseHexColors(colorsText);
    const list = colors.length ? colors.slice(0, 8) : ["#333333"];
    return list.map((color) => `<span style="--swatch:${safeColor(color)}"></span>`).join("");
  }

  function fixturesTabHtml() {
    const profiles = allProfiles();
    const fixtures = [...state.fixtures].sort((a, b) => a.address - b.address);
    const addAddress = nextFreeAddress();
    const rows = fixtures.length
      ? fixtures
          .map((fixture) => {
            const profile = profiles.find((item) => item.id === fixture.profileId);
            const end = fixture.address + (profile ? profile.channels.length : 1) - 1;
            const moving = Boolean(profile && profile.channels.includes("pan") && profile.channels.includes("tilt"));
            return `<div class="rig-row fixture-row" data-fixture-id="${esc(fixture.id)}">
              <label class="ctl">
                <span class="ctl-head"><span>Name</span></span>
                <input class="text-input" type="text" maxlength="40" data-fx-field="name" value="${esc(fixture.name)}" />
              </label>
              <label class="ctl">
                <span class="ctl-head"><span>Profile <span class="row-meta">ch ${fixture.address}–${end}</span></span></span>
                <select class="select-input" data-fx-field="profileId">${profileOptions(fixture.profileId)}</select>
              </label>
              <label class="ctl">
                <span class="ctl-head"><span>Address</span></span>
                <input class="text-input" type="number" inputmode="numeric" min="1" max="512" step="1" data-fx-field="address" value="${fixture.address}" />
              </label>
              <label class="ctl">
                <span class="ctl-head"><span>Group</span></span>
                <select class="select-input" data-fx-field="groupId">${groupOptions(fixture.groupId)}</select>
              </label>
              <div class="rig-row-actions">
                ${moving ? `<button type="button" class="btn btn-small" data-action="calibrate-fixture" data-fixture-id="${esc(fixture.id)}">Calibrate</button>` : ""}
                <button type="button" class="btn btn-small" data-action="save-fixture">Save</button>
                <button type="button" class="icon-btn" data-action="remove-fixture" title="Remove fixture" aria-label="Remove ${esc(fixture.name)}">×</button>
              </div>
            </div>`;
          })
          .join("")
      : '<div class="rig-empty">No fixtures patched. Add one below to start a universe.</div>';

    return `<div class="rig-section">
      <div class="rig-section-title"><h3>Add fixture</h3><span>Addresses cannot overlap. Up to 64 fixtures.</span></div>
      <form id="fixture-add-form" class="rig-add-form" novalidate>
        <label class="ctl wide"><span class="ctl-head"><span>Name</span></span><input class="text-input" type="text" maxlength="40" data-add-fx="name" placeholder="Fixture name" autocomplete="off" /></label>
        <label class="ctl"><span class="ctl-head"><span>Profile</span></span><select class="select-input" data-add-fx="profileId">${profileOptions("rgb-par")}</select></label>
        <label class="ctl narrow"><span class="ctl-head"><span>Address</span></span><input class="text-input" type="number" inputmode="numeric" min="1" max="512" step="1" data-add-fx="address" value="${addAddress}" /></label>
        <label class="ctl"><span class="ctl-head"><span>Group</span></span><select class="select-input" data-add-fx="groupId">${groupOptions(state.groups[0]?.id || "")}</select></label>
        <button type="submit" class="btn btn-small btn-primary">+ Add fixture</button>
      </form>
    </div>
    <div class="rig-section">
      <div class="rig-section-title"><h3>Patched fixtures</h3><span>${fixtures.length} fixture${fixtures.length === 1 ? "" : "s"}</span></div>
      <div class="rig-rows">${rows}</div>
    </div>`;
  }

  function palettesTabHtml() {
    const palettes = state.palettes || [];
    const rows = palettes
      .map((palette) => {
        const text = palette.colors.join(" ");
        return `<div class="rig-row palette-row" data-palette-id="${esc(palette.id)}">
          <label class="ctl"><span class="ctl-head"><span>Name</span></span><input class="text-input" type="text" maxlength="24" data-palette-field="name" value="${esc(palette.name)}" /></label>
          <label class="ctl"><span class="ctl-head"><span>Colours</span></span><input class="text-input mono" type="text" data-palette-field="colors" data-palette-colors value="${esc(text)}" placeholder="#b388ff #2de2e6" /></label>
          <div class="ctl"><span class="ctl-head"><span>Preview</span></span><div class="swatch-preview">${swatchPreviewHtml(text)}</div></div>
          <div class="rig-row-actions">
            <button type="button" class="btn btn-small" data-action="save-palette">Save</button>
            <button type="button" class="icon-btn" data-action="remove-palette" title="Delete palette" aria-label="Delete ${esc(palette.name)}">×</button>
          </div>
        </div>`;
      })
      .join("");

    return `<div class="rig-section">
      <div class="rig-section-title"><h3>Add palette</h3><span>1 to 8 hex colours. They are shared by every group.</span></div>
      <form id="palette-add-form" class="rig-add-form" novalidate>
        <label class="ctl"><span class="ctl-head"><span>Name</span></span><input class="text-input" type="text" maxlength="24" data-add-palette="name" placeholder="Palette name" autocomplete="off" /></label>
        <label class="ctl wide"><span class="ctl-head"><span>Colours</span></span><input class="text-input mono" type="text" data-add-palette="colors" data-palette-colors placeholder="#b388ff #2de2e6 #ff4ecd" autocomplete="off" /></label>
        <div class="ctl"><span class="ctl-head"><span>Preview</span></span><div class="swatch-preview">${swatchPreviewHtml("")}</div></div>
        <button type="submit" class="btn btn-small btn-primary">+ Add palette</button>
      </form>
    </div>
    <div class="rig-section">
      <div class="rig-section-title"><h3>Palettes</h3><span>${palettes.length} palette${palettes.length === 1 ? "" : "s"}. A palette in use cannot be deleted.</span></div>
      <div class="rig-rows">${rows || '<div class="rig-empty">No palettes.</div>'}</div>
    </div>`;
  }

  function profileAxisMode(channels, axis) {
    if (channels.includes(`${axis}Fine`)) return "16";
    if (channels.includes(axis)) return "8";
    return "0";
  }

  function updateProfileAxisSelects(form) {
    if (!form) return;
    const roles = $$("[data-profile-role]", form).map((select) => select.value);
    for (const axis of ["pan", "tilt"]) {
      const select = $(`[data-profile-pt="${axis}"]`, form);
      if (select) select.value = profileAxisMode(roles, axis);
    }
  }

  /** Rewrites the pan or tilt channels for off, 8-bit, or 16-bit, in the place where the coarse channel sits. */
  function setProfileAxis(form, axis, mode) {
    if (!form) return;
    const wrap = $(".role-grid", form);
    if (!wrap) return;
    const roles = $$("[data-profile-role]", wrap).map((select) => select.value);
    const fine = `${axis}Fine`;
    const wanted = mode === "16" ? [axis, fine] : mode === "8" ? [axis] : [];
    const firstIndex = roles.findIndex((role) => role === axis || role === fine);
    const rest = roles.filter((role) => role !== axis && role !== fine);
    let next;
    if (firstIndex < 0) {
      next = [...roles, ...wanted];
    } else {
      const before = roles.slice(0, firstIndex).filter((role) => role !== axis && role !== fine).length;
      next = [...rest.slice(0, before), ...wanted, ...rest.slice(before)];
    }
    if (next.length === 0) next = ["unused"];
    if (next.length > 64) {
      toast("A profile can have up to 64 channels. Remove a channel before you add 16-bit pan or tilt.", "error", "profile-channels");
      updateProfileAxisSelects(form);
      return;
    }
    wrap.innerHTML = next.map((role, index) => roleFieldHtml(index, role)).join("");
    const countSelect = $("[data-profile-count]", form);
    if (countSelect) countSelect.value = String(next.length);
    updateProfileAxisSelects(form);
  }

  function roleFieldHtml(index, role) {
    return `<label class="role-field">
      <span>Ch ${index + 1}</span>
      <select class="select-input" data-profile-role aria-label="Channel ${index + 1} role">${optionsHtml(
        CHANNEL_ROLES.map((item) => [item, ROLE_LABELS[item]]),
        role,
      )}</select>
    </label>`;
  }

  function profileFormHtml(profile, isNew) {
    const channels = isNew ? ["red", "green", "blue"] : profile.channels;
    const countOptions = optionsHtml(
      Array.from({ length: 64 }, (_, index) => [String(index + 1), `${index + 1} ch`]),
      String(channels.length),
    );
    return `<div class="profile-card profile-form" data-profile-form data-profile-id="${isNew ? "" : esc(profile.id)}" data-new-profile="${isNew ? "1" : "0"}">
      <div class="profile-form-top">
        <label class="ctl">
          <span class="ctl-head"><span>Profile name</span></span>
          <input class="text-input" type="text" maxlength="48" data-profile-field="name" value="${isNew ? "" : esc(profile.name)}" placeholder="For example: My 7 ch wash" autocomplete="off" />
        </label>
        <label class="ctl narrow">
          <span class="ctl-head"><span>Channels</span></span>
          <select class="select-input" data-profile-count>${countOptions}</select>
        </label>
      </div>
      <div class="profile-pt-row">
        <label class="ctl narrow">
          <span class="ctl-head"><span>Pan resolution</span></span>
          <select class="select-input" data-profile-pt="pan">${optionsHtml(PROFILE_AXIS_MODES, profileAxisMode(channels, "pan"))}</select>
        </label>
        <label class="ctl narrow">
          <span class="ctl-head"><span>Tilt resolution</span></span>
          <select class="select-input" data-profile-pt="tilt">${optionsHtml(PROFILE_AXIS_MODES, profileAxisMode(channels, "tilt"))}</select>
        </label>
        <span class="hint profile-pt-hint">8-bit uses one channel. 16-bit uses a coarse channel and a fine channel that follows it. Pick what your fixture manual lists.</span>
      </div>
      <div class="role-grid">${channels.map((role, index) => roleFieldHtml(index, role)).join("")}</div>
      <div class="profile-form-actions">
        ${isNew ? "" : '<button type="button" class="btn btn-small btn-danger-ghost" data-action="remove-profile">Delete profile</button>'}
        <button type="button" class="btn btn-small btn-primary" data-action="save-profile">${isNew ? "+ Add profile" : "Save profile"}</button>
      </div>
    </div>`;
  }

  function profilesTabHtml() {
    const builtins = BUILTIN_PROFILES.map(
      (profile) => `<div class="profile-card profile-builtin">
        <strong>${esc(profile.name)}</strong>
        <div class="role-chips">${profile.channels
          .map((role, index) => `<span class="role-chip"><b>${index + 1}</b> ${esc(ROLE_LABELS[role] || role)}</span>`)
          .join("")}</div>
      </div>`,
    ).join("");
    const custom = (state.customProfiles || []).map((profile) => profileFormHtml(profile, false)).join("");
    return `<div class="rig-section">
      <div class="rig-section-title"><h3>Built-in profiles</h3><span>Read-only. Make a custom profile that matches your fixture manual.</span></div>
      ${builtins}
    </div>
    <div class="rig-section">
      <div class="rig-section-title"><h3>Custom profiles</h3><span>${(state.customProfiles || []).length} custom</span></div>
      <div class="rig-rows">${custom || '<div class="rig-empty">No custom profiles yet. Add one below.</div>'}</div>
    </div>
    <div class="rig-section">
      <div class="rig-section-title"><h3>New profile</h3><span>Set each channel to the role it controls on your fixture.</span></div>
      ${profileFormHtml(null, true)}
    </div>`;
  }

  function currentLibraryGroupId() {
    if (libraryGroupId !== null) {
      if (libraryGroupId === "") return "";
      if ((state?.groups || []).some((group) => group.id === libraryGroupId)) return libraryGroupId;
    }
    if (activeGroupId && (state?.groups || []).some((group) => group.id === activeGroupId)) return activeGroupId;
    return state?.groups?.[0]?.id || "";
  }

  function colorModelLabel(channels) {
    const has = (role) => channels.includes(role);
    if (has("red") || has("green") || has("blue")) {
      let label = "RGB";
      if (has("white")) label += "W";
      if (has("amber")) label += "A";
      if (has("uv")) label += "+UV";
      if (has("warmWhite") || has("coldWhite")) label += "+CCT";
      return label;
    }
    if (has("cyan") || has("magenta") || has("yellow")) return "CMY";
    if (has("warmWhite") || has("coldWhite")) return "WW/CW";
    if (has("colorWheel")) return "Colour wheel";
    if (has("dimmer")) return "Dimmer";
    return "Other";
  }

  function rebuildFixtureLibraryIndex() {
    fixtureLibraryIndex = (fixtureLibrary?.fixtures || []).map((fixture) => {
      const modeText = fixture.modes
        .map(
          (mode) =>
            `${mode.name} ${colorModelLabel(mode.channels)} ${mode.channels.map((role) => ROLE_LABELS[role] || role).join(" ")}`,
        )
        .join(" ");
      return {
        fixture,
        search: `${fixture.manufacturer} ${fixture.model} ${fixture.type} ${modeText}`.toLowerCase(),
      };
    });
  }

  function libraryMatches() {
    const tokens = libraryQuery.toLowerCase().split(/\s+/).filter(Boolean);
    return fixtureLibraryIndex
      .filter((item) => tokens.every((token) => item.search.includes(token)))
      .map((item) => item.fixture);
  }

  function librarySelectionHtml() {
    if (!fixtureLibrary || !librarySelection) return "";
    const fixture = fixtureLibrary.fixtures.find((item) => item.id === librarySelection.fixtureId);
    const mode = fixture?.modes?.[librarySelection.modeIndex];
    if (!fixture || !mode) return "";
    const groupId = currentLibraryGroupId();
    const groupName = state.groups.find((group) => group.id === groupId)?.name || "No group";
    const address = libraryAddress.trim();
    const chips = mode.channels
      .map(
        (role, index) =>
          `<span class="role-chip${role === "unused" ? " is-unused" : ""}"><b>${index + 1}</b> ${esc(ROLE_LABELS[role] || role)}</span>`,
      )
      .join("");
    return `<div class="library-selection" id="library-selection">
      <div class="library-selection-head">
        <div>
          <span class="eyebrow">Selected lamp</span>
          <strong>${esc(fixture.manufacturer)} ${esc(fixture.model)}</strong>
          <span class="row-meta">${esc(mode.name)} · ${mode.channels.length} channels · ${esc(colorModelLabel(mode.channels))}</span>
        </div>
        <button type="button" class="icon-btn" data-action="clear-library-selection" title="Clear selection" aria-label="Clear selected lamp">×</button>
      </div>
      <div class="role-chips library-order">${chips}</div>
      <div class="library-selection-actions">
        <span class="row-meta">${esc(groupName)} → ${address ? `address ${esc(address)}` : "next free address"}</span>
        <button type="button" class="btn btn-small btn-primary" data-action="add-library-fixture">Add fixture</button>
      </div>
    </div>`;
  }

  function libraryResultsHtml() {
    if (!fixtureLibrary) return "";
    const matches = libraryMatches();
    const shown = matches.slice(0, libraryLimit);
    const cards = shown
      .map((fixture) => {
        const selectedHere = librarySelection?.fixtureId === fixture.id;
        const modes = fixture.modes
          .map((mode, modeIndex) => {
            const active = selectedHere && librarySelection.modeIndex === modeIndex;
            const colorLabel = colorModelLabel(mode.channels);
            return `<button type="button" class="library-mode${active ? " is-active" : ""}" data-action="pick-library-mode" data-library-id="${esc(fixture.id)}" data-mode-index="${modeIndex}" title="Select ${esc(mode.name)} (${mode.channels.length} channels)"><b>${esc(mode.name)}</b><span>${mode.channels.length} ch · ${esc(colorLabel)}</span></button>`;
          })
          .join("");
        return `<div class="library-result${selectedHere ? " is-selected" : ""}">
          <div class="library-result-head">
            <strong>${esc(fixture.model)}</strong>
            <span class="library-brand">${esc(fixture.manufacturer)}</span>
            <span class="library-type">${esc(fixture.type)}</span>
          </div>
          <div class="library-modes">${modes}</div>
        </div>`;
      })
      .join("");
    const countText = matches.length === 1 ? "1 lamp" : `${matches.length.toLocaleString()} lamps`;
    const more =
      matches.length > shown.length
        ? `<div class="library-more"><button type="button" class="btn btn-small btn-ghost" data-action="library-show-more">Show more (${(matches.length - shown.length).toLocaleString()} left)</button></div>`
        : "";
    const empty =
      matches.length === 0
        ? '<div class="library-message">No lamps match that search. Try a brand, model, type, or colour model such as RGBW or CMY.</div>'
        : "";
    return `<div class="library-results-head"><span id="library-result-count">${countText}${libraryQuery.trim() ? ` matching “${esc(libraryQuery.trim())}”` : ""}</span><span>${fixtureLibrary.fixtureCount.toLocaleString()} lamps · ${fixtureLibrary.modeCount.toLocaleString()} channel modes</span></div>
      ${cards ? `<div class="library-cards">${cards}</div>` : empty}
      ${more}`;
  }

  function updateLibraryResults() {
    const holder = $("#library-results");
    if (holder) holder.innerHTML = libraryResultsHtml();
  }

  function libraryTabHtml() {
    if (fixtureLibraryError) {
      return `<div class="rig-section"><div class="library-message">${esc(fixtureLibraryError)}<button type="button" class="btn btn-small" data-action="library-retry">Try again</button></div></div>`;
    }
    if (!fixtureLibrary) {
      return '<div class="rig-section"><div class="library-message">Loading the fixture library…</div></div>';
    }
    if (!fixtureLibraryIndex.length) rebuildFixtureLibraryIndex();
    const selectedGroup = currentLibraryGroupId();
    const manufacturerCount = (fixtureLibrary.manufacturers || []).length;
    return `<div class="rig-section">
      <div class="rig-section-title"><h3>Fixture library</h3><span>${fixtureLibrary.fixtureCount.toLocaleString()} lamps · ${fixtureLibrary.modeCount.toLocaleString()} channel modes · ${manufacturerCount} manufacturers</span></div>
      <p class="library-source" style="margin-top: -4px; margin-bottom: 10px">Pick a lamp, then pick the channel mode that matches your fixture. Each mode keeps the exact channel order of the lamp, so a dimmer before the colours works the same as the fixture manual. New lamps go to the next free address unless you enter one. Source: QLC+ fixture definitions (Apache-2.0).</p>
      <div class="library-toolbar">
        <label class="ctl library-search-wrap">
          <span class="ctl-head"><span>Search</span></span>
          <input class="text-input library-search" type="search" data-library-search placeholder="Brand, lamp, type, or colour (e.g. Chauvet spot RGBW)" value="${esc(libraryQuery)}" autocomplete="off" spellcheck="false" aria-label="Search fixture library" />
        </label>
        <label class="ctl">
          <span class="ctl-head"><span>Add to group</span></span>
          <select class="select-input" data-library-group aria-label="Group for new library fixture">${groupOptions(selectedGroup)}</select>
        </label>
        <label class="ctl narrow">
          <span class="ctl-head"><span>Start address</span></span>
          <input class="text-input" type="number" inputmode="numeric" min="1" max="512" step="1" data-library-address placeholder="Auto" value="${esc(libraryAddress)}" aria-label="Start address (leave empty for next free)" />
        </label>
      </div>
      ${librarySelectionHtml()}
      <div id="library-results">${libraryResultsHtml()}</div>
    </div>`;
  }

  async function loadFixtureLibrary() {
    if (fixtureLibraryLoading || fixtureLibrary) return;
    fixtureLibraryLoading = true;
    fixtureLibraryError = "";
    try {
      const res = await apiFetch("/api/dmx/library");
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok || !res.data?.ok || !Array.isArray(res.data.fixtures)) {
        throw new Error("The fixture library did not load.");
      }
      fixtureLibrary = res.data;
      rebuildFixtureLibraryIndex();
    } catch {
      fixtureLibraryError = "Could not load the fixture library. Check that VoidCtrl is running, then try again.";
    } finally {
      fixtureLibraryLoading = false;
      if (rigOpen && rigTab === "library") renderRigDialog();
    }
  }

  async function addLibrarySelection() {
    if (!fixtureLibrary || !librarySelection) return;
    const entry = fixtureLibrary.fixtures.find((item) => item.id === librarySelection.fixtureId);
    const mode = entry?.modes?.[librarySelection.modeIndex];
    if (!entry || !mode) return;
    const addressText = libraryAddress.trim();
    const payload = {
      libraryId: entry.id,
      modeIndex: librarySelection.modeIndex,
      groupId: currentLibraryGroupId() || null,
    };
    if (addressText !== "") payload.address = Number(addressText);
    const res = await dmxAction("addLibraryFixture", payload);
    if (!res?.ok) return;
    const addedName = res.result?.name || entry.model;
    const addedAddress = res.result?.address;
    librarySelection = null;
    libraryAddress = "";
    toast(addedAddress ? `Added ${addedName} at address ${addedAddress}.` : `Added ${addedName}.`, "ok", "library-added");
    if (rigOpen) maybeRenderConfig(true);
  }

  function renderRigDialog() {
    if (!rigOpen) return;
    const dialog = $("#rig-dialog");
    for (const tab of $$(".sheet-tab", dialog)) {
      const selected = tab.dataset.rigTab === rigTab;
      tab.classList.toggle("is-active", selected);
      tab.setAttribute("aria-selected", String(selected));
    }
    const body = $("#rig-body");
    if (rigTab === "fixtures") body.innerHTML = fixturesTabHtml();
    else if (rigTab === "library") body.innerHTML = libraryTabHtml();
    else if (rigTab === "palettes") body.innerHTML = palettesTabHtml();
    else body.innerHTML = profilesTabHtml();
  }

  function openRig() {
    rigOpen = true;
    rigTab = rigTab || "fixtures";
    if (rigTab === "library" && !fixtureLibrary && !fixtureLibraryLoading && !fixtureLibraryError) {
      void loadFixtureLibrary();
    }
    renderRigDialog();
    const dialog = $("#rig-dialog");
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
  }

  function closeRig() {
    rigOpen = false;
    const dialog = $("#rig-dialog");
    if (typeof dialog.close === "function" && dialog.open) dialog.close();
    else dialog.removeAttribute("open");
  }

  function resizeProfileRoles(form, count) {
    const wrap = $(".role-grid", form);
    if (!wrap) return;
    const current = $$("[data-profile-role]", wrap).map((select) => select.value);
    const isNew = form.dataset.newProfile === "1";
    const next = [];
    for (let index = 0; index < count; index += 1) {
      if (current[index]) next.push(current[index]);
      else next.push(isNew ? NEW_PROFILE_DEFAULT_ROLES[index] || "unused" : "unused");
    }
    wrap.innerHTML = next.map((role, index) => roleFieldHtml(index, role)).join("");
    updateProfileAxisSelects(form);
  }

  function updateSwatchPreview(input) {
    const holder = input.closest("form, .rig-row, .rig-add-form");
    const preview = holder ? $(".swatch-preview", holder) : null;
    if (preview) preview.innerHTML = swatchPreviewHtml(input.value);
  }

  // ---------------------------------------------------------------------------
  // Live status rendering
  // ---------------------------------------------------------------------------

  function updateCycleReadout(bpm) {
    const cycleMs = (60000 / Math.max(1, bpm)) * cycleChoice;
    $("#cycle-ms").textContent = cycleMs.toFixed(1);
    $("#beat-ms").textContent = `1 beat = ${(60000 / Math.max(1, bpm)).toFixed(1)} ms at ${Math.round(bpm * 10) / 10} BPM.`;
  }

  function updateBeatDots(next) {
    const holder = $("#beat-dots");
    if (!holder) return;
    if (holder.childElementCount !== next.beatsPerBar) {
      holder.innerHTML = Array.from({ length: next.beatsPerBar }, () => "<span></span>").join("");
    }
    const activeIndex = next.running ? next.beatInBar - 1 : -1;
    Array.from(holder.children).forEach((dot, index) => dot.classList.toggle("is-on", index === activeIndex));
  }

  function applyPreview() {
    if (!status || !Array.isArray(status.preview)) return;
    for (const item of status.preview) {
      const card = $(`#rig-grid [data-preview-id="${CSS.escape(item.id)}"]`);
      if (!card) continue;
      const level = clamp(Number(item.level) || 0, 0, 1);
      const color = safeColor(item.color);
      card.style.setProperty("--fx-color", color);
      card.style.setProperty("--fx-glow", hexToRgba(color, level * 0.9));
      card.style.setProperty("--fx-level", String(level));
      card.style.setProperty("--fx-white", `rgba(255, 255, 255, ${(level * 0.24).toFixed(3)})`);
      const headDot = $(".fixture-head-dot", card);
      if (headDot) {
        headDot.style.left = `${12 + clamp(Number(item.pan) || 0, 0, 1) * 76}%`;
        headDot.style.top = `${16 + clamp(Number(item.tilt) || 0, 0, 1) * 68}%`;
      }
      const levelLabel = $("[data-preview-level]", card);
      if (levelLabel) levelLabel.textContent = `${Math.round(level * 100)}%`;
      const meter = $(".fixture-meter i", card);
      if (meter) meter.style.width = `${Math.round(level * 100)}%`;
    }
  }

  function drawChannelStrip(channels) {
    const canvas = $("#channel-strip");
    if (!canvas || !Array.isArray(channels)) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const width = canvas.width;
    const height = canvas.height;
    context.clearRect(0, 0, width, height);
    for (let index = 0; index < width && index < channels.length; index += 1) {
      const value = clamp(Number(channels[index]) || 0, 0, 255) / 255;
      context.fillStyle = value <= 0 ? "rgba(255,255,255,0.045)" : `hsla(${Math.round(268 - value * 110)}, 88%, ${Math.round(42 + value * 36)}%, ${(0.35 + value * 0.65).toFixed(2)})`;
      const barHeight = Math.max(1, Math.round(value * (height - 3)));
      context.fillRect(index, height - barHeight, 1, barHeight);
    }
  }

  function updateCueStatus(next) {
    const cueEl = $("#cue-status");
    if (!cueEl) return;
    let text = "Live layers · no scene active";
    let mode = "";
    if (next.queuedCue) {
      mode = "is-queued";
      text = `Queued: ${next.queuedCue.sceneName} · ${QUANTIZE_LABELS[next.queuedCue.quantize] || next.queuedCue.quantize} · ${next.queuedCue.beatsUntil.toFixed(1)} beats away`;
    } else if (next.transition) {
      text = `Blending · ${next.transition.remainingBeats.toFixed(1)} beats left`;
    } else if (next.activeSceneId) {
      const scene = state?.scenes?.find((item) => item.id === next.activeSceneId);
      if (scene) {
        mode = "is-active";
        text = `Last scene: ${scene.name}`;
      }
    }
    cueEl.textContent = text;
    cueEl.classList.toggle("is-queued", mode === "is-queued");
    cueEl.classList.toggle("is-active", mode === "is-active");
  }

  function updateSceneStatus(next) {
    if (!state) return;
    for (const item of $$("#scene-list [data-scene-item]")) {
      const id = item.dataset.sceneItem;
      item.classList.toggle("is-active", id === next.activeSceneId && !(next.queuedCue && next.queuedCue.sceneId === id));
      item.classList.toggle("is-queued", Boolean(next.queuedCue && next.queuedCue.sceneId === id));
    }
  }

  function applyStatus(next, force = false) {
    if (!next || !state) return;
    if (!force && status && next.at < status.at) return;
    status = next;
    const active = document.activeElement;
    const now = Date.now();

    // Clock.
    const bpmInput = $("#bpm-input");
    if (bpmInput && active !== bpmInput && now > bpmHoldUntil) {
      bpmInput.value = String(Math.round(next.bpm * 100) / 100);
    }
    updateCycleReadout(next.bpm);
    updateBeatDots(next);
    const clockState = $("#clock-state");
    clockState.textContent = next.frozen ? "Internal · frozen" : next.running ? "Internal · running" : "Internal · paused";
    const beatText = `Bar ${next.bar} · Beat ${next.beatInBar}`;
    const barReadout = $("#bar-readout");
    barReadout.textContent = next.frozen ? `${beatText} · frozen` : next.running ? beatText : `${beatText} · paused`;
    const clockToggle = $("#clock-toggle");
    clockToggle.textContent = next.running || next.frozen ? "Pause" : "Run";
    clockToggle.disabled = next.frozen;
    clockToggle.title = next.frozen ? "Release Freeze to use the clock again." : next.running ? "Pause the clock" : "Run the clock";

    // Overrides.
    const blackoutBtn = $("#blackout-btn");
    const flashBtn = $("#flash-btn");
    const freezeBtn = $("#freeze-btn");
    blackoutBtn.setAttribute("aria-pressed", String(Boolean(next.blackout)));
    flashBtn.setAttribute("aria-pressed", String(Boolean(next.flash)));
    freezeBtn.setAttribute("aria-pressed", String(Boolean(next.frozen)));
    document.body.classList.toggle("is-blackout", Boolean(next.blackout));
    const activeOverrides = [];
    if (next.blackout) activeOverrides.push("Blackout");
    if (next.flash) activeOverrides.push("Flash");
    if (next.frozen) activeOverrides.push("Freeze");
    $("#override-state").textContent = activeOverrides.length ? activeOverrides.join(" · ") : "Clear";

    const masterSlider = $("#master-slider");
    if (active !== masterSlider && now > masterHoldUntil) {
      masterSlider.value = String(Math.round(next.master * 100));
    }
    $("#master-out").textContent = `${Math.round(next.master * 100)}%`;

    // Scene settings (static selects).
    const quantizeSelect = $("#quantize-select");
    if (active !== quantizeSelect) setSelectValue(quantizeSelect, state.quantize);
    const transitionSelect = $("#transition-select");
    if (active !== transitionSelect) setSelectValue(transitionSelect, state.transitionBeats);

    updateSceneStatus(next);
    updateCueStatus(next);

    // Art-Net pill and stats.
    const artnet = next.artnet;
    const pill = $("#artnet-pill");
    const label = $("#artnet-label");
    let pillState = "idle";
    let pillText = "Art-Net off";
    if (artnet.enabled) {
      if (artnet.error) {
        pillState = "error";
        pillText = "Art-Net error";
      } else if (artnet.lastSentAt && next.at - artnet.lastSentAt < 2500) {
        pillState = "live";
        pillText = "Art-Net live";
      } else {
        pillState = "warn";
        pillText = "Art-Net starting";
      }
    }
    pill.dataset.state = pillState;
    label.textContent = pillText;
    pill.title = artnet.error ? artnet.error : `${artnet.host}:${artnet.port} · universe ${artnet.universe + 1}`;
    $("#output-mini").textContent = `Universe ${artnet.universe + 1}`;
    const stats = $("#artnet-stats");
    if (artnet.enabled) {
      stats.textContent = `${artnet.host}:${artnet.port} · ${artnet.fps} fps · ${artnet.packetsSent.toLocaleString()} frames${artnet.error ? " · error" : ""}`;
      stats.title = artnet.error || "";
    } else {
      stats.textContent = "Output off. Enable Send Art-Net to transmit.";
      stats.title = "";
    }

    applyPreview();
    syncCalibration(next);
    applyClipStatus(next);
    applyRecorderStatus(next);
    drawChannelStrip(next.channels);
  }

  function applyClipStatus(next) {
    const clip = next.clip || null;
    for (const item of $$("#clip-list [data-clip-item]")) {
      const id = item.dataset.clipItem;
      const active = Boolean(clip && clip.clipId === id);
      item.classList.toggle("is-active", Boolean(active && clip.playing));
      item.classList.toggle("is-queued", Boolean(active && clip.waitingForBar));
      const toggle = $("[data-clip-toggle]", item);
      if (toggle) toggle.textContent = active ? (clip.waitingForBar ? "…" : "■") : "▶";
      const trigger = $('[data-action="play-clip"]', item);
      if (trigger && clip) trigger.title = active ? `Stop ${clip.name}` : `Play ${clip.name} (starts on beat 1)`;
    }
  }

  function applyRecorderStatus(next) {
    const recorder = next.recorder;
    if (!recorder) return;
    const stats = $("#input-stats");
    if (stats) {
      if (recorder.error) {
        stats.textContent = recorder.error;
      } else if (!state?.input?.enabled) {
        stats.textContent = "Listener off. Turn on Listen for Art-Net to receive.";
      } else if (recorder.receiving) {
        stats.textContent = `Receiving from ${recorder.source || "your network"} · universe ${recorder.universe + 1} · ${recorder.packets.toLocaleString()} frames`;
      } else if (recorder.listening) {
        stats.textContent = `Listening on UDP ${recorder.port} · universe ${recorder.universe + 1} · no frames yet`;
      } else {
        stats.textContent = `Opening UDP ${recorder.port}…`;
      }
    }

    const recording = recorder.recording;
    const recordBtn = $("#loop-record-btn");
    const cancelBtn = $("#loop-cancel-btn");
    const progress = $("#loop-progress");
    const bar = $("#loop-progress-bar");
    const statusEl = $("#loop-status");
    if (recordBtn) recordBtn.disabled = Boolean(recording);
    if (cancelBtn) cancelBtn.hidden = !recording;
    if (progress) progress.hidden = !recording;
    if (bar) bar.style.width = recording ? `${Math.round(recording.progress * 100)}%` : "0%";

    if (statusEl) {
      statusEl.classList.remove("is-active", "is-queued", "is-recording");
      if (recording) {
        const beatInBar = Math.floor(recording.elapsedBeats % Math.max(1, recording.beatsPerBar));
        const barNow = Math.min(recording.bars, Math.floor(recording.elapsedBeats / Math.max(1, recording.beatsPerBar)) + 1);
        const beatText = recording.beatsPerBar === 4 ? `bar ${barNow} of ${recording.bars}` : `bar ${barNow} of ${recording.bars} · beat ${Math.min(recording.beatsPerBar, beatInBar + 1)}`;
        statusEl.textContent = `Recording "${recording.name}" · ${beatText} · ${recording.channels} ch · ${recording.secondsLeft.toFixed(1)} s left. Follows the clock.`;
        statusEl.classList.add("is-recording");
      } else if (next.clip) {
        const clip = next.clip;
        if (clip.waitingForBar) {
          statusEl.textContent = `Loop "${clip.name}" starts on beat 1 · ${clip.beatsUntil.toFixed(1)} beats away`;
          statusEl.classList.add("is-queued");
        } else {
          const barNow = Math.min(clip.bars, Math.floor(clip.positionBeats / Math.max(1, state.beatsPerBar)) + 1);
          statusEl.textContent = `Playing loop "${clip.name}" · bar ${barNow} of ${clip.bars} · loops on beat 1`;
          statusEl.classList.add("is-active");
        }
      } else {
        statusEl.textContent = recorder.listening ? "Idle · no loop playing" : "Idle · Art-Net input is off";
      }
    }

    const note = recorder.note;
    if (!recordNotePrimed) {
      recordNotePrimed = true;
      lastRecordNoteAt = note ? note.at : 0;
      return;
    }
    if (note && note.at !== lastRecordNoteAt) {
      lastRecordNoteAt = note.at;
      const kind = note.kind === "ok" ? "ok" : note.kind === "error" ? "error" : "";
      toast(note.text, kind, "record-note");
    }
  }

  // ---------------------------------------------------------------------------
  // Event handlers
  // ---------------------------------------------------------------------------

  function sendGroupPatch(groupId, patch, key, delay = 0) {
    later(key, delay, () => {
      void dmxAction("updateGroup", { groupId, patch });
    });
  }

  function triggerScene(sceneId) {
    const quantize = $("#quantize-select").value;
    const transitionBeats = Number($("#transition-select").value);
    void dmxAction("triggerScene", { sceneId, quantize, transitionBeats });
  }

  function handleLayerSelection(el) {
    if (!isLocal) return;
    const group = activeGroup();
    if (!group) return;
    const layer = el.dataset.layer;
    const field = el.dataset.field;
    const value = el.dataset.num === "1" ? Number(el.value) : el.value;
    group[layer][field] = value;
    void dmxAction("updateGroup", { groupId: group.id, patch: { [layer]: { [field]: value } } });
  }

  function handleLayerInput(el) {
    if (!isLocal) return;
    const group = activeGroup();
    if (!group) return;
    const layer = el.dataset.layer;
    const field = el.dataset.field;
    let value = Number(el.value);
    const movement = group.movement;
    const isBound = layer === "movement" && ["panMin", "panMax", "tiltMin", "tiltMax"].includes(field);
    if (isBound) {
      // Keep each minimum at or below its maximum while dragging.
      if (field === "panMin" && value > movement.panMax) value = movement.panMax;
      if (field === "panMax" && value < movement.panMin) value = movement.panMin;
      if (field === "tiltMin" && value > movement.tiltMax) value = movement.tiltMax;
      if (field === "tiltMax" && value < movement.tiltMin) value = movement.tiltMin;
    }
    group[layer][field] = value;

    const label = el.closest("label");
    const output = label ? label.querySelector("output") : null;
    if (output) output.textContent = formatBy(el.dataset.format, value);

    if (isBound) {
      // Update the matching output for the edited slider.
      const pair = el.closest(".limit-row");
      if (pair) {
        const order = ["panMin", "panMax", "tiltMin", "tiltMax"];
        const siblings = $$("input[type=range]", pair);
        const siblingOutputs = $$("output", pair);
        const axis = el.dataset.bound.startsWith("pan") ? "pan" : "tilt";
        const otherField = `${axis}${el.dataset.bound.endsWith("Min") ? "Max" : "Min"}`;
        const otherValue = movement[otherField];
        const otherIndex = field.endsWith("Min") ? 1 : 0;
        if (siblings[otherIndex]) siblings[otherIndex].value = String(otherValue);
        if (siblingOutputs[otherIndex]) siblingOutputs[otherIndex].textContent = formatBy("percent", otherValue);
        void order;
      }
    }

    const groupId = group.id;
    later(`layer:${groupId}:${layer}.${field}`, 80, () => {
      const current = state.groups.find((item) => item.id === groupId);
      if (!current) return;
      let patch;
      if (isBound) {
        patch = {
          movement: {
            panMin: current.movement.panMin,
            panMax: current.movement.panMax,
            tiltMin: current.movement.tiltMin,
            tiltMax: current.movement.tiltMax,
          },
        };
      } else {
        patch = { [layer]: { [field]: current[layer][field] } };
      }
      void dmxAction("updateGroup", { groupId, patch });
    });
  }

  function handleModSelection(el) {
    if (!isLocal) return;
    const group = activeGroup();
    if (!group) return;
    const index = Number(el.dataset.modIndex);
    const field = el.dataset.modField;
    if (!Array.isArray(group.modulators) || !group.modulators[index]) return;
    const mods = group.modulators.map((modulator) => ({ ...modulator }));
    let value;
    if (el.type === "checkbox") value = el.checked;
    else if (field === "speedHz") value = Number(el.value);
    else value = el.value;
    mods[index][field] = value;
    if (field === "speedHz" && !Number.isFinite(value)) return;
    group.modulators = mods;
    if (field === "enabled") el.closest(".mod-row")?.classList.toggle("is-off", !value);
    const groupId = group.id;
    later(
      `mods:${groupId}`,
      field === "speedHz" || el.type === "range" ? 90 : 0,
      () => {
        const current = state.groups.find((item) => item.id === groupId);
        if (current) void dmxAction("updateGroup", { groupId, patch: { modulators: current.modulators } });
      },
    );
  }

  function handleModInput(el) {
    if (!isLocal) return;
    const group = activeGroup();
    if (!group) return;
    const index = Number(el.dataset.modIndex);
    const field = el.dataset.modField;
    if (!Array.isArray(group.modulators) || !group.modulators[index]) return;
    const value = Number(el.value);
    if (!Number.isFinite(value)) return;
    const mods = group.modulators.map((modulator) => ({ ...modulator }));
    mods[index][field] = value;
    group.modulators = mods;
    if (el.tagName === "INPUT" && el.type === "range") {
      const output = el.closest("label")?.querySelector("output");
      if (output) output.textContent = formatBy(el.dataset.format, value);
    }
    const groupId = group.id;
    later(`mods:${groupId}`, 90, () => {
      const current = state.groups.find((item) => item.id === groupId);
      if (current) void dmxAction("updateGroup", { groupId, patch: { modulators: current.modulators } });
    });
  }

  function setFlash(on) {
    if (flashHeld === on) return;
    flashHeld = on;
    void queueTransport({ flash: on });
  }

  async function handleFixtureSave(row) {
    const fixtureId = row.dataset.fixtureId;
    const value = (field) => {
      const input = $(`[data-fx-field="${field}"]`, row);
      return input ? input.value : "";
    };
    const res = await dmxAction("updateFixture", {
      fixtureId,
      patch: {
        name: value("name"),
        profileId: value("profileId"),
        address: Number(value("address")),
        groupId: value("groupId") || null,
      },
    });
    if (res.ok) toast("Fixture saved.", "ok", "fixture-saved");
  }

  async function handlePaletteSave(row) {
    const paletteId = row.dataset.paletteId;
    const name = $('[data-palette-field="name"]', row)?.value || "";
    const colors = parseHexColors($('[data-palette-field="colors"]', row)?.value || "");
    const res = await dmxAction("savePalette", { palette: { id: paletteId, name, colors } });
    if (res.ok) toast("Palette saved.", "ok", "palette-saved");
  }

  function readProfileForm(form) {
    const profileId = form.dataset.profileId || "";
    const name = $('[data-profile-field="name"]', form)?.value || "";
    const channels = $$("[data-profile-role]", form).map((select) => select.value);
    const profile = { name, channels };
    if (profileId) profile.id = profileId;
    return profile;
  }

  async function handleProfileSave(form) {
    const profile = readProfileForm(form);
    const res = await dmxAction("saveProfile", { profile });
    if (res.ok) toast(profile.id ? "Profile saved." : "Custom profile added.", "ok", "profile-saved");
  }

  function handleClick(event) {
    const clockToggle = event.target.closest("#clock-toggle");
    if (clockToggle) {
      if (flashHeld) return;
      if (!isLocal) {
        toast("DMX controls are only available on the desktop app.", "error", "viewer");
        return;
      }
      const running = Boolean(status ? status.running : state.running);
      void dmxAction("setRunning", { running: !running });
      return;
    }

    const target = event.target.closest("[data-action], [data-rig-tab]");
    if (!target) return;
    if (target.dataset.rigTab) {
      rigTab = target.dataset.rigTab;
      if (rigTab === "library" && !fixtureLibrary && !fixtureLibraryLoading && !fixtureLibraryError) {
        void loadFixtureLibrary();
      }
      renderRigDialog();
      return;
    }
    const action = target.dataset.action;
    if (!isLocal && !["select-group", "open-rig", "close-rig"].includes(action)) {
      toast("DMX controls are only available on the desktop app.", "error", "viewer");
      return;
    }
    const group = activeGroup();

    switch (action) {
      case "select-group": {
        activeGroupId = target.dataset.groupId;
        renderGroupTabs();
        renderGroupEditor();
        if (status) applyStatus(status, true);
        break;
      }
      case "layer-mode": {
        if (!group) return;
        const layer = target.dataset.layer;
        const value = target.dataset.value;
        group[layer].mode = value;
        void dmxAction("updateGroup", { groupId: group.id, patch: { [layer]: { mode: value } } });
        break;
      }
      case "pick-palette": {
        if (!group) return;
        const paletteId = target.dataset.paletteId;
        group.paletteId = paletteId;
        void dmxAction("updateGroup", { groupId: group.id, patch: { paletteId } });
        break;
      }
      case "add-group": {
        void dmxAction("addGroup", {}).then((res) => {
          if (res?.ok && res.result?.groupId) {
            activeGroupId = String(res.result.groupId);
            renderGroupTabs();
            renderGroupEditor();
          }
        });
        break;
      }
      case "remove-group": {
        if (!group) return;
        if (!window.confirm(`Remove "${group.name}"? Its fixtures stay patched but become ungrouped.`)) return;
        void dmxAction("removeGroup", { groupId: group.id });
        break;
      }
      case "add-mod": {
        if (!group) return;
        if (group.modulators.length >= 8) {
          toast("A group can have up to 8 modulators.", "error");
          return;
        }
        group.modulators = [
          ...group.modulators,
          { source: "sine", target: "dimmer", speedHz: 1.5, depth: 0.5, phase: 0, spread: 0, enabled: true },
        ];
        void dmxAction("updateGroup", { groupId: group.id, patch: { modulators: group.modulators } });
        break;
      }
      case "remove-mod": {
        if (!group) return;
        const index = Number(target.dataset.modIndex);
        group.modulators = group.modulators.filter((_, itemIndex) => itemIndex !== index);
        void dmxAction("updateGroup", { groupId: group.id, patch: { modulators: group.modulators } });
        break;
      }
      case "trigger-scene": {
        triggerScene(target.dataset.sceneId);
        break;
      }
      case "rename-scene": {
        const scene = state.scenes.find((item) => item.id === target.dataset.sceneId);
        if (!scene) return;
        const name = window.prompt("Scene name", scene.name);
        if (name === null) return;
        const trimmed = name.trim();
        if (!trimmed) {
          toast("Give the scene a name.", "error");
          return;
        }
        void dmxAction("renameScene", { sceneId: scene.id, name: trimmed });
        break;
      }
      case "remove-scene": {
        const scene = state.scenes.find((item) => item.id === target.dataset.sceneId);
        if (!scene) return;
        if (!window.confirm(`Delete scene "${scene.name}"?`)) return;
        void dmxAction("removeScene", { sceneId: scene.id });
        break;
      }
      case "bpm-step": {
        const delta = Number(target.dataset.delta) || 0;
        const current = Number(status?.bpm ?? state.bpm);
        bpmHoldUntil = Date.now() + 400;
        void dmxAction("setBpm", { bpm: clamp(current + delta, 30, 300) });
        break;
      }
      case "tap": {
        void dmxAction("tap", {});
        break;
      }
      case "resync": {
        void dmxAction("resync", {});
        break;
      }
      case "blackout-toggle": {
        void queueTransport({ blackout: !(status?.blackout ?? false) });
        break;
      }
      case "freeze-toggle": {
        void queueTransport({ freeze: !(status?.frozen ?? false) });
        break;
      }
      case "open-rig": {
        openRig();
        break;
      }
      case "close-rig": {
        closeRig();
        break;
      }
      case "library-retry": {
        fixtureLibrary = null;
        fixtureLibraryIndex = [];
        fixtureLibraryError = "";
        void loadFixtureLibrary();
        renderRigDialog();
        break;
      }
      case "pick-library-mode": {
        const fixtureId = target.dataset.libraryId;
        const modeIndex = Number(target.dataset.modeIndex);
        if (fixtureId && Number.isInteger(modeIndex)) {
          librarySelection = { fixtureId, modeIndex };
          renderRigDialog();
        }
        break;
      }
      case "clear-library-selection": {
        librarySelection = null;
        renderRigDialog();
        break;
      }
      case "add-library-fixture": {
        void addLibrarySelection();
        break;
      }
      case "library-show-more": {
        libraryLimit += LIBRARY_PAGE_SIZE;
        updateLibraryResults();
        break;
      }
      case "save-fixture": {
        handleFixtureSave(target.closest("[data-fixture-id]"));
        break;
      }
      case "remove-fixture": {
        const row = target.closest("[data-fixture-id]");
        if (!row) return;
        const name = row.querySelector('[data-fx-field="name"]')?.value || "this fixture";
        if (!window.confirm(`Remove ${name} from the patch?`)) return;
        void dmxAction("removeFixture", { fixtureId: row.dataset.fixtureId }).then((res) => {
          if (res.ok) toast("Fixture removed.", "ok", "fixture-removed");
        });
        break;
      }
      case "save-palette": {
        handlePaletteSave(target.closest("[data-palette-id]"));
        break;
      }
      case "remove-palette": {
        const row = target.closest("[data-palette-id]");
        if (!row) return;
        const name = row.querySelector('[data-palette-field="name"]')?.value || "this palette";
        if (!window.confirm(`Delete palette "${name}"?`)) return;
        void dmxAction("removePalette", { paletteId: row.dataset.paletteId }).then((res) => {
          if (res.ok) toast("Palette deleted.", "ok", "palette-removed");
        });
        break;
      }
      case "save-profile": {
        const form = target.closest("[data-profile-form]");
        if (form) handleProfileSave(form);
        break;
      }
      case "remove-profile": {
        const form = target.closest("[data-profile-form]");
        if (!form) return;
        const name = form.querySelector('[data-profile-field="name"]')?.value || "this profile";
        if (!window.confirm(`Delete custom profile "${name}"?`)) return;
        void dmxAction("removeProfile", { profileId: form.dataset.profileId }).then((res) => {
          if (res.ok) toast("Profile deleted.", "ok", "profile-removed");
        });
        break;
      }
      case "open-calibration": {
        const groupId = target.dataset.groupId || (group && group.id);
        const heads = movingHeadFixtures();
        const pick = heads.find((fixture) => fixture.groupId === groupId) || heads[0];
        if (!pick) {
          toast("Add a moving head to the rig first.", "error", "calib-none");
          return;
        }
        void dmxAction("startCalibration", { fixtureId: pick.id });
        break;
      }
      case "calibrate-fixture": {
        closeRig();
        void dmxAction("startCalibration", { fixtureId: target.dataset.fixtureId });
        break;
      }
      case "stop-calibration": {
        void dmxAction("stopCalibration", {});
        break;
      }
      case "calib-nudge": {
        const session = status?.calibration;
        if (!session) return;
        const axis = target.dataset.axis === "tilt" ? "tilt" : "pan";
        const delta = Number(target.dataset.delta) || 0;
        const value = clamp((Number(session[axis]) || 0) + delta, 0, 1);
        sendCalibrationMove(session.fixtureId, { [axis]: value }, true);
        break;
      }
      case "calib-go": {
        const session = status?.calibration;
        if (!session) return;
        const fixture = state.fixtures.find((item) => item.id === session.fixtureId);
        const point = fixture?.calibration?.[target.dataset.point];
        if (!point) return;
        sendCalibrationMove(session.fixtureId, { pan: point.pan, tilt: point.tilt }, true);
        break;
      }
      case "calib-set": {
        const session = status?.calibration;
        if (!session) return;
        void dmxAction("saveCalibrationPoint", { fixtureId: session.fixtureId, point: target.dataset.point });
        break;
      }
      case "calib-clear": {
        const session = status?.calibration;
        if (!session) return;
        if (!window.confirm("Clear the saved corners and middle for this head?")) return;
        void dmxAction("clearCalibration", { fixtureId: session.fixtureId });
        break;
      }
      case "cancel-record": {
        void dmxAction("cancelRecord", {});
        break;
      }
      case "play-clip": {
        const clipId = target.dataset.clipId;
        const current = status?.clip;
        if (current && current.clipId === clipId) void dmxAction("stopClip", {});
        else void dmxAction("playClip", { clipId });
        break;
      }
      case "rename-clip": {
        const clip = (state.clips || []).find((item) => item.id === target.dataset.clipId);
        if (!clip) return;
        const name = window.prompt("Rename loop", clip.name);
        if (name === null) return;
        if (!name.trim()) {
          toast("Give the loop a name.", "error", "clip-name");
          return;
        }
        void dmxAction("renameClip", { clipId: clip.id, name: name.trim() });
        break;
      }
      case "remove-clip": {
        const clip = (state.clips || []).find((item) => item.id === target.dataset.clipId);
        if (!clip) return;
        if (!window.confirm(`Delete loop "${clip.name}"?`)) return;
        void dmxAction("removeClip", { clipId: clip.id });
        break;
      }
      default:
        break;
    }
  }

  function handleInput(event) {
    const el = event.target;
    if (!(el instanceof Element)) return;
    if (el.dataset.librarySearch !== undefined) {
      libraryQuery = el.value;
      libraryLimit = LIBRARY_PAGE_SIZE;
      updateLibraryResults();
      return;
    }
    if (el.dataset.libraryAddress !== undefined) {
      libraryAddress = el.value;
      return;
    }
    if (el.id === "master-slider") {
      if (!isLocal) {
        el.value = String(Math.round((status?.master ?? state.master) * 100));
        return;
      }
      const percent = Number(el.value);
      $("#master-out").textContent = `${Math.round(percent)}%`;
      masterHoldUntil = Date.now() + 400;
      later("transport:master", 50, () => void queueTransport({ master: percent / 100 }));
      return;
    }
    if (el.dataset.paletteColors !== undefined) {
      updateSwatchPreview(el);
      return;
    }
    if (el.dataset.calibAxis) {
      const axis = el.dataset.calibAxis === "tilt" ? "tilt" : "pan";
      const session = status?.calibration;
      if (!session) return;
      const value = clamp(Number(el.value) || 0, 0, 1);
      const output = $(`#calib-${axis}-out`);
      if (output) output.textContent = calibrationPercent(value);
      session[axis] = value;
      sendCalibrationMove(session.fixtureId, { [axis]: value });
      return;
    }
    if (el.dataset.modField) {
      if (el.tagName === "SELECT" || el.type === "checkbox") return;
      handleModInput(el);
      return;
    }
    if (el.dataset.layer && el.tagName === "INPUT" && el.type === "range") {
      handleLayerInput(el);
    }
  }

  function handleChange(event) {
    const el = event.target;
    if (!(el instanceof Element)) return;
    if (el.dataset.libraryGroup !== undefined) {
      libraryGroupId = el.value;
      if (rigOpen && rigTab === "library") renderRigDialog();
      return;
    }
    if (el.dataset.libraryAddress !== undefined) {
      libraryAddress = el.value;
      if (librarySelection && rigOpen && rigTab === "library") renderRigDialog();
      return;
    }
    if (el.dataset.calibFixture !== undefined) {
      if (!isLocal) return;
      void dmxAction("startCalibration", { fixtureId: el.value });
      return;
    }
    if (el.id === "cycle-select") {
      cycleChoice = Number(el.value) || 1;
      if (status) updateCycleReadout(status.bpm);
      else if (state) updateCycleReadout(state.bpm);
      return;
    }
    if (el.id === "quantize-select") {
      if (!isLocal) {
        el.value = state.quantize;
        return;
      }
      state.quantize = el.value;
      void queueTransport({ quantize: el.value });
      return;
    }
    if (el.id === "transition-select") {
      if (!isLocal) {
        el.value = String(state.transitionBeats);
        return;
      }
      state.transitionBeats = Number(el.value);
      void queueTransport({ transitionBeats: state.transitionBeats });
      return;
    }
    if (el.id === "bpm-input") {
      if (!isLocal) {
        el.value = String(Math.round(state.bpm * 100) / 100);
        return;
      }
      const parsed = Number(el.value);
      const bpm = Number.isFinite(parsed) ? clamp(Math.round(parsed * 10) / 10, 30, 300) : state.bpm;
      el.value = String(bpm);
      bpmHoldUntil = Date.now() + 500;
      if (bpm !== state.bpm) void dmxAction("setBpm", { bpm });
      return;
    }
    if (el.dataset.groupName !== undefined) {
      const group = activeGroup();
      if (!group) return;
      const name = el.value.trim();
      if (!name) {
        el.value = group.name;
        toast("Give the group a name.", "error");
        return;
      }
      void dmxAction("updateGroup", { groupId: group.id, patch: { name } });
      return;
    }
    if (el.dataset.modField) {
      if (el.tagName === "SELECT" || el.type === "checkbox") handleModSelection(el);
      return;
    }
    if (el.dataset.layer) {
      if (el.tagName === "SELECT") handleLayerSelection(el);
      return;
    }
    if (el.dataset.profileCount !== undefined) {
      const form = el.closest("[data-profile-form]");
      if (form) resizeProfileRoles(form, clamp(Number(el.value) || 1, 1, 64));
      return;
    }
    if (el.dataset.profilePt !== undefined) {
      setProfileAxis(el.closest("[data-profile-form]"), el.dataset.profilePt === "tilt" ? "tilt" : "pan", el.value);
      return;
    }
    if (el.dataset.profileRole !== undefined) {
      updateProfileAxisSelects(el.closest("[data-profile-form]"));
      return;
    }
    if (el.dataset.paletteColors !== undefined) {
      updateSwatchPreview(el);
    }
  }

  async function handleSubmit(event) {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;

    if (form.id === "dmx-gate-form") {
      event.preventDefault();
      const input = $("#dmx-gate-code");
      const code = normalizeCode(input.value);
      if (code.length !== 8) {
        showGateError("Enter the 8-character pairing code.");
        return;
      }
      authCode = code;
      try {
        localStorage.setItem(STORAGE_CODE, authCode);
      } catch {
        // Ignore storage errors.
      }
      showGateError("");
      $("#dmx-boot").hidden = false;
      $("#dmx-gate").hidden = true;
      await boot();
      return;
    }

    if (form.id === "scene-capture-form") {
      event.preventDefault();
      const input = $("#scene-name-input");
      const name = input.value.trim() || `Scene ${(state.scenes?.length || 0) + 1}`;
      const res = await dmxAction("captureScene", { name });
      if (res.ok) {
        input.value = "";
        toast("Scene captured.", "ok", "scene-captured");
      }
      return;
    }

    if (form.id === "output-form") {
      event.preventDefault();
      const enabled = $("#out-enabled").checked;
      const host = $("#out-host").value.trim();
      const port = Number($("#out-port").value);
      const universe = Number($("#out-universe").value) - 1;
      const fps = Number($("#out-fps").value);
      const res = await dmxAction("setOutput", { enabled, host, port, fps, universe });
      if (res.ok) toast(enabled ? "Art-Net output is on." : "Art-Net output is off.", "ok", "output-saved");
      return;
    }

    if (form.id === "input-form") {
      event.preventDefault();
      const enabled = $("#in-enabled").checked;
      const port = Number($("#in-port").value);
      const universe = Number($("#in-universe").value) - 1;
      const res = await dmxAction("setInput", { enabled, port, universe });
      if (res.ok) toast(enabled ? "Art-Net input is on." : "Art-Net input is off.", "ok", "input-saved");
      return;
    }

    if (form.id === "loop-record-form") {
      event.preventDefault();
      const input = $("#loop-name-input");
      const name = input.value.trim();
      const bars = Number($("#loop-bars").value);
      const res = await dmxAction("recordClip", { name, bars });
      if (res.ok) input.value = "";
      return;
    }

    if (form.id === "fixture-add-form") {
      event.preventDefault();
      const val = (field) => $(`[data-add-fx="${field}"]`, form)?.value || "";
      const res = await dmxAction("addFixture", {
        name: val("name").trim(),
        profileId: val("profileId"),
        address: Number(val("address")),
        groupId: val("groupId") || null,
      });
      if (res.ok) toast("Fixture added.", "ok", "fixture-added");
      return;
    }

    if (form.id === "palette-add-form") {
      event.preventDefault();
      const name = $('[data-add-palette="name"]', form)?.value || "";
      const colors = parseHexColors($('[data-add-palette="colors"]', form)?.value || "");
      const res = await dmxAction("savePalette", { palette: { name, colors } });
      if (res.ok) toast("Palette added.", "ok", "palette-added");
    }
  }

  function setupEvents() {
    document.addEventListener("click", handleClick);
    document.addEventListener("input", handleInput);
    document.addEventListener("change", handleChange);
    document.addEventListener("submit", (event) => void handleSubmit(event));

    const dialog = $("#rig-dialog");
    dialog.addEventListener("close", () => {
      rigOpen = false;
    });
    // A click on the dim backdrop closes the sheet.
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) closeRig();
    });

    document.addEventListener("focusin", (event) => {
      if (isEditorControl(event.target)) editorHold = true;
    });
    document.addEventListener("focusout", (event) => {
      const target = event.target;
      if (!(target instanceof Element) || !target.closest("[data-hold]")) return;
      setTimeout(() => {
        if (!isEditorControl(document.activeElement)) {
          editorHold = false;
          flushRender();
        }
      }, 0);
    });

    const flashBtn = $("#flash-btn");
    flashBtn.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      try {
        flashBtn.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture may not be available.
      }
      setFlash(true);
    });
    for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) {
      flashBtn.addEventListener(name, () => setFlash(false));
    }

    window.addEventListener("keydown", (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (rigOpen || $("#dmx-gate").hidden === false) return;
      const target = event.target;
      if (target instanceof Element && target.closest("input, select, textarea, [contenteditable]")) return;
      const key = event.key.toLowerCase();
      if (event.code === "Space") {
        event.preventDefault();
        if (!event.repeat) void dmxAction("tap", {});
      } else if (key === "b") {
        event.preventDefault();
        if (!event.repeat) void queueTransport({ blackout: !(status?.blackout ?? false) });
      } else if (key === "p") {
        event.preventDefault();
        if (!event.repeat) void queueTransport({ freeze: !(status?.frozen ?? false) });
      } else if (key === "f") {
        event.preventDefault();
        if (!event.repeat) setFlash(true);
      } else if (/^[1-9]$/.test(event.key) && state) {
        const scene = state.scenes[Number(event.key) - 1];
        if (scene) {
          event.preventDefault();
          triggerScene(scene.id);
        }
      }
    });
    window.addEventListener("keyup", (event) => {
      if (event.key.toLowerCase() === "f") setFlash(false);
    });
    window.addEventListener("blur", () => setFlash(false));

    window.addEventListener("online", () => {
      if (state && !ws) {
        wsAttempts = 0;
        if (reconnectTimer) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        connectSocket();
      }
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && state && !ws) {
        wsAttempts = 0;
        connectSocket();
      }
    });
  }

  setupEvents();
  void boot();
})();
