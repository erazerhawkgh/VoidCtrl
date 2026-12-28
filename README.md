# VoidCTRL

**Build, Map, Control.**

VoidCTRL is a desktop host and phone remote for MIDI control. Use pads for clips, scenes, cues, or triggers. Use faders for levels, opacity, strobe speed, and other continuous controls. It works with Resolume, MadMapper, and any MIDI software that can learn a MIDI note or a CC (MIDI control change) message.

- **Pads** send a MIDI Note On (velocity 127), then a Note Off 80 ms later.
- **Faders** send MIDI CC values from 0 to 127.

## Quick start

### Desktop app (Windows)

Download the latest `VoidCTRL.exe` from GitHub: [VoidCTRL.exe](https://github.com/erazerhawkgh/VoidCtrl/raw/main/public/VoidCTRL.exe). Put it in a folder of your choice and keep the `data` folder next to it. If you already have VoidCtrl, use **Settings → General → Updates → Update now** instead.

1. Double-click `dist\VoidCTRL.exe`, or double-click `start-voidctrl.cmd`.
2. VoidCTRL opens in your browser at `http://localhost:4310`.
3. If Windows Firewall asks, allow VoidCTRL on **private networks**. The phone needs this.
4. Keep the VoidCTRL window open while you perform.

The desktop app stores its settings in `dist\data\config.json`. From source, the file is `data\config.json`.

### From source

VoidCTRL needs [Bun](https://bun.sh) 1.2 or newer.

```sh
bun install
bun run start
```

`bun run dev` runs the server without opening a browser. Extra options: `--port 4310 --host 0.0.0.0 --no-open`. You can also set `VOIDCTRL_PORT`, `VOIDCTRL_HOST`, `VOIDCTRL_DATA_DIR`, and `VOIDCTRL_NO_OPEN`.

## VoidCtrl DMX

Open `http://localhost:4310/dmx` (or press **DMX** in the top bar). VoidCtrl DMX is a separate, tempo-driven lighting engine that runs beside the MIDI pad controller and uses the same server, network port and pairing code.

It starts with a demo rig: 4 RGB PARs and 4 12-channel moving heads, two groups, and five palettes. Open **Edit rig** to change fixtures, groups, palettes, and profiles.

- **Master clock** – 30 to 300 BPM, tap tempo, run/pause, and **Resync to beat 1**. Effects read the shared beat position, so changing tempo never jumps the phase.
- **Independent layers per group** – colour palette, movement, and intensity/effects each have their own cycle in beats. Change a palette and the moving heads keep moving. Change movement and the dimmer effect keeps running.
- **Effect generators** – movement: Circle, Figure 8, Sweep, Random. Intensity: Breathe, Strobe, Chase, Pulse. Each takes a phase spread, a distribution (Spread, Mirror, Alternate, Centre out, Outside in, Random), and a curve.
- **Dancefloor limits** – pan and tilt minimum and maximum keep moving heads inside the area you choose.
- **Moving-head calibration** – point each moving head at the four corners of the area it may use, then at the middle, and press **Set** at each spot. A head with four corners set moves inside that area, so heads mounted at different angles cover the same part of the room. See below.
- **Modulators** – add up to 8 LFOs per group. Each one targets dimmer, any colour emitter, pan, tilt, or zoom and adds to the base layer. Sources: sine, triangle, square, saw, noise.
- **Scenes** – **Capture layers** stores the settings of every group. Trigger a scene immediately or queue it to the next beat, bar, 4, 8, or 16 bars. Transitions blend in beats: 0, 1, 2, 4, or 8.
- **Live overrides** – master intensity, blackout, hold-to-flash, and freeze. Freeze holds both the clock and the last DMX frame while Art-Net keeps sending.
- **Art-Net output** – one 512-channel universe, sent as ArtDmx (UDP 6454 by default) to a unicast or broadcast host at 20 to 60 frames per second. The engine recalculates at 60 Hz.
- **Recorded loops (Art-Net input)** – listen for ArtDmx from another app such as MadMapper, record 1 to 16 bars at the clock tempo, and play the take back as a loop that starts on beat 1. See below.
- **Fixture editor** – patch fixtures with start addresses and groups, use the built-in profiles, or build custom profiles of up to 64 channels by assigning a role to each channel. **Pan resolution** and **Tilt resolution** set each axis to off, 8-bit (one channel), or 16-bit (a coarse channel and a fine channel that follows it). 16-bit writes both channels; 8-bit writes only the coarse channel. Overlapping addresses are rejected.
- **Fixture library** – open **Edit rig → Library** and search 1,518 lamps from 136 makers. Search by brand, model, fixture type, or colour model. Each lamp lists its channel modes; pick the mode that matches your fixture. The mode keeps the exact channel order of the lamp, so a dimmer before the colours works the same as the fixture manual. Pick a group and an optional start address, then press **Add fixture**. Leave the address empty to use the next free address. The engine holds shutter channels open and uses a software strobe on the dimmer. The library data comes from QLC+ fixture definitions (Apache-2.0; see `THIRD_PARTY_NOTICES.md`).

### Colour models

Each built-in colour model is a ready fixture profile. The engine converts the selected palette colour to the fixture's channels.

| Colour model | Channels | Typical use | Built-in profile |
| --- | --- | --- | --- |
| RGB | 3 | Standard LED PARs | RGB PAR (3 ch) |
| RGBW | 4 | LED PARs and washes | RGBW PAR (4 ch) |
| RGBA | 4 | Warmer colour mixing | RGBA PAR (4 ch) |
| RGBWA | 5 | Advanced LED fixtures | RGBWA PAR (5 ch) |
| RGBWA+UV | 6 | Hex LED PARs | RGBWA+UV hex PAR (6 ch) |
| RGB+UV | 4 | UV-capable fixtures | RGB+UV PAR (4 ch) |
| RGB+CCT | 5 | Warm and cold white mixing | RGB+CCT PAR (5 ch) |
| CMY | 3 | Professional moving heads | CMY colour module (3 ch) |
| WW/CW | 2 | Tunable white fixtures | WW/CW tunable white (2 ch) |

Channel roles include dimmer, red, green, blue, white, amber, UV, warm white, cold white, cyan, magenta, yellow, pan, pan fine, tilt, tilt fine, zoom, strobe, shutter, and colour wheel. Unused channels stay at zero.

RGB, white, amber, and UV emitters mix additively. Extra emitters take their share of the palette colour: white takes the neutral part, amber takes the orange part, and UV follows blue and violet. RGB+CCT and WW/CW split the white part between warm white and cold white. CMY uses subtractive filters: colour = 1 minus the palette red, green, or blue. A CMY fixture with no dimmer channel dims by closing all three filters together. Flash sets additive emitters to full and opens CMY filters to zero. Every colour emitter can also be a modulator target. Custom profiles can use these roles too.

### Moving-head calibration

Press **Calibrate moving heads** in the **Movement** layer of a group, or **Calibrate** on a moving head in **Edit rig → Fixtures**. Calibration mode opens above the layer editor.

1. Pick the head in the list. Its dimmer turns on at master level, so the beam shows where it points.
2. Aim it with the Pan and Tilt sliders or the small step buttons, and point the beam at the back-left corner of the area it may use. Press **Set** under **Top left**.
3. Do the same for **Top right**, **Bottom right**, and **Bottom left**. Seen from the back of the room, top is the back and bottom is the front.
4. Point the beam at the middle of the area and press **Set** under **Centre** (optional).

With four corners set, the movement layer maps its pan and tilt into that area. **Amplitude** sets the share of the area: 100% reaches the corners, and smaller values stay near the middle. The measured middle is used for 0.5, 0.5 and for the **Centre** position. **Go** moves the head to a saved point so you can check it. **Clear calibration** removes the area; the head then uses the group's dancefloor limits again. Calibration is saved in `data/dmx.json`.

Keyboard shortcuts: `Space` tap tempo, `B` blackout, hold `F` for flash, `P` freeze, `1`–`9` trigger scenes.

Settings live in `data/dmx.json`. Art-Net starts **off**; turn on **Send Art-Net** and press **Apply output settings** to start sending. The default host is `127.0.0.1`; enter the address of your Art-Net node, controller, or a broadcast address on your lighting network. Paired phones and tablets can operate the same DMX page, including scenes and overrides.

### DMX feature switch

DMX is part of the same app and the same `VoidCTRL.exe` as the MIDI controller. One switch turns the whole DMX feature on or off. DMX is on by default.

- Turn it off with the `--no-dmx` start flag, or set `VOIDCTRL_DMX=off`.
- When it is off: the **DMX** button is hidden, `/dmx` and `/dmx.html` show a short "DMX is off" page, `/dmx.css`, `/dmx.js`, and `/api/dmx/*` return 404, and the DMX engine and Art-Net do not start.
- Saved rig data in `data/dmx.json` is kept.

The switch is the function `dmxFeatureEnabled()` in `src/dmx/feature.ts`. A license check goes there later; no other file needs to change.

### Recorded loops

VoidCtrl can record the DMX values that another app sends over Art-Net (for example MadMapper) and play them back as a loop. The **Recorded loops** card is in the left column of `/dmx`.

1. Point the other app's Art-Net output at this computer. Its universe must match **Universe** in the card.
2. Turn on **Listen for Art-Net** and press **Apply input settings**. The default UDP port is 6454. The status line shows the sender address and the number of frames received. **Record** turns the listener on for you.
3. Set the tempo, press **Resync to beat 1**, and start the other app's loop on the same beat.
4. Pick a length of 1, 2, 4, 8, or 16 bars, type a name if you like, and press **Record**. Recording follows the clock: it stops by itself after the set number of bars and saves the take as a loop.
5. Press a loop in the list to play it. It starts on the next bar (beat 1) and repeats with the tempo. Press it again or press **Stop** to go back to the normal engine output.

Notes:

- Turn off **Send Art-Net** while you record if VoidCtrl sends to the same address and node as the other app. Two controllers should not send to one node at the same time.
- A loop stores raw channel values for the channels that changed, so 16-bit pan and tilt and every other value are kept as sent. Channels that did not change stay under the normal engine output.
- The loop plays the recorded values as they are. **Master intensity** does not dim a loop; **Blackout**, **Flash**, and **Freeze** still work.
- Loops are saved in `data/dmx.json`. A loop holds up to 16 bars and 16 loops can be stored. The **Length** choices are fixed at 1, 2, 4, 8, and 16 bars; the BPM at playback time sets the real speed.
- Recording pauses when the clock pauses. You cannot record while the clock is paused.

Not included yet: audio beat detection, MIDI Clock input, Ableton Link, OSC input, and MIDI learn. The clock is internal (manual BPM and tap tempo).

## Target software

Use the **Target software** buttons in the sidebar to choose **Resolume**, **MadMapper**, or **Other**. The app changes the setup guide, the on-screen hints, and the automatic MIDI port choice to match.

MIDI messages stay the same in every mode. Pads send Note On and Note Off. Faders send CC values. Both Resolume and MadMapper accept these messages.

## Connect your MIDI software once

Windows has no built-in virtual MIDI port. Install one free tool, then teach your software your controls.

1. Install [loopMIDI](https://www.tobias-erichsen.de/software/loopmidi.html) and create a port named **VoidCTRL**. Keep loopMIDI running.
2. In VoidCTRL, choose your target software, then under **MIDI output** choose the VoidCTRL port. The default **Auto** option looks for the target app's port name, loopMIDI, VoidCTRL, or similar ports. The badge turns **Live**.
3. Enable the same port as a MIDI input in your software:
   - **Resolume:** Open **Preferences → MIDI** and turn on **MIDI Input** for the port.
   - **MadMapper:** Open **Preferences → Project → MIDI** and enable the port under **MIDI Inputs**.
   - **Other software:** Enable the port as a MIDI input.
4. Teach your pads:
   - **Resolume:** Open the **Shortcuts** panel (or press `Shift+Ctrl+M` on Windows, `Shift+Cmd+M` on Mac), choose **MIDI**, click a clip, column, or button, then click the matching pad in VoidCTRL.
   - **MadMapper:** Open **Tools → Control List** and turn on **Learn** (green). Right-click a Scene or Cue, choose **Add Control → MIDI**, then click the matching pad in VoidCTRL.
   - **Other software:** Start MIDI learn for a clip, cue, or trigger, then click the matching pad in VoidCTRL.
5. Teach your faders: Turn on MIDI learn or mapping for a parameter, then drag the matching fader in VoidCTRL. Repeat for each fader.

MIDI mappings live in Resolume, MadMapper, or your other MIDI software, not in VoidCTRL. If you change a pad's note or a fader's CC number, learn that control again.

## Layouts

Each layout has a tab above the controls. Use **New layout** to add one of these starting points:

| Template | Pads | Faders | Good for |
| --- | --- | --- | --- |
| Cue pads | 8 | 0 | Clips, scenes, and cues |
| Cue grid | 16 | 0 | A longer trigger list |
| Fader bank | 0 | 8 | Levels, strobe speed, intensity |
| Hybrid | 4 | 6 | A few triggers plus live controls |

Use **Edit layout** on the desktop to rename the layout, add or remove pads and faders, change labels, set MIDI note or CC numbers, and delete the layout.

Rules:

- Each pad uses a unique MIDI note (0–127) across all layouts.
- Each fader uses a unique MIDI CC number (0–127) across all layouts.
- A pad and a fader may use the same number because they send different MIDI message types.
- You can have up to 8 layouts and 32 controls per layout.
- The MIDI channel (1–16) applies to the whole session.
- Fader positions are saved. When you save a layout, the live fader positions are kept.

On a desktop keyboard, press `1`–`9` or `0` to fire the first ten pads in the current layout.

## Phone remote

1. Connect the phone and the desktop to the same Wi-Fi or local network.
2. Find the QR code under **Phone remote** on the desktop and scan it. You can also open the shown address and type the pairing code.
3. Tap pads and drag faders from the phone. Both screens show the active pad and fader values.
4. Add the page to your home screen for one-tap access.

Phones are remote controls. You can change layouts, add layouts, and change MIDI output only on the desktop. If the computer has more than one network address, choose the right one in the list under the QR code. **Copy phone link** copies the full link, including the pairing code.

## Updates

Open **Settings → General → Updates** in the desktop app to install a newer version without losing data.

- **Update now** downloads the new `VoidCTRL.exe` from the update link, replaces the app file, and restarts VoidCtrl. The default link is `https://github.com/erazerhawkgh/VoidCtrl/raw/main/public/VoidCTRL.exe`, the exe stored in the GitHub repo. To publish a new version, replace `public/VoidCTRL.exe` on `main`. You can also paste another direct link in **Update link** and press **Save link**. The environment variable `VOIDCTRL_UPDATE_URL` overrides both.
- **Install from file** installs a `VoidCTRL.exe` you already downloaded, for example from the chat.
- An update replaces only the app file (`VoidCTRL.exe`). The `data` folder next to it (`config.json`, `dmx.json`) is not touched. The previous copy is kept as `VoidCTRL.old.exe`.
- When the new file is the same as the running app, VoidCtrl says "You already have the latest version."
- If a `public` folder sits next to the exe, old web files in it override the files inside the app. Delete it before you update.
- Updates work only in the compiled desktop app, not when you run from source.

## Troubleshooting

- **No loopback MIDI port found:** Install loopMIDI, create a port, then press the refresh button next to the port list.
- **Port is Live but your software does not react:** Enable the same port as a MIDI input in your software. Check that MIDI learn or mapping mode was active when you clicked each pad or dragged each fader.
- **A fader moves but the parameter does not change:** Learn or map the parameter in your software, and check that both apps use the same MIDI channel. In Resolume, check that the shortcut is in the active composition or application map.
- **Phone cannot open the link:** Allow VoidCTRL through Windows Firewall on private networks. Check that the phone is on the same network and that the network does not block device-to-device traffic. Try another address in the network list.
- **A pad shows a note conflict:** Two pads use the same note. Open **Edit layout** and give one pad a free note number.
- **Reset everything:** Close VoidCTRL, delete its `config.json` file, and start it again. This makes a new pairing code.

## Development

```sh
bun run check          # type check + tests
bun run icons          # rebuild PNG icons from the SVG sources
bun run build:desktop  # build dist\VoidCTRL.exe and copy public assets
bun run build:win      # build a Windows dist\VoidCTRL.exe from Linux or macOS
bun run build:android  # rebuild public/VoidCTRL-Android.apk (needs JDK 17 and Android SDK 34)
```

The Android app bundles the web files from `public/` as `assets/www/`. The signing key is `android/voidctrl.keystore` (alias and password `voidctrl`), kept in the repo so each new APK has the same signature and can update the installed app. After `public/VoidCTRL-Android.apk` changes, run `bun run build:win` and copy the new exe to `public/VoidCTRL.exe`, because the exe embeds the APK.

A Windows build made on Linux or macOS opens without a console window. The app icon is added only when the build runs on Windows.

Project layout:

- `src/server.ts` – HTTP server, WebSocket sync, pairing, REST API
- `src/midi.ts` – Windows MIDI output through `winmm.dll` (no native add-on)
- `src/config.ts` – layouts, templates, and validation
- `src/dmx/model.ts` – DMX rig, group, palette, scene, and profile data and validation
- `src/dmx/engine.ts` – tempo clock, procedural layers, modulation, scenes, Art-Net output
- `public/dmx.html`, `public/dmx.css`, `public/dmx.js` – VoidCtrl DMX page
- `src/dmx/fixture-library.json`, `src/dmx/fixture-library.ts` – searchable fixture library and lookup helpers
- `scripts/build-fixture-library.py` – rebuilds the fixture library from QLC+ fixture files
- `src/update.ts` – self-update helpers: update link check, exe check, backup and swap script
- `src/auth.ts` – loopback and pairing checks
- `public/` – desktop and phone UI, fonts, icons, service worker
- `tests/` – layout, pairing, and server/MIDI flow tests

## Notes and limits

- MIDI output uses Windows only. The UI and tests run on other systems, but they cannot send MIDI there.
- loopMIDI is not included. Install it separately.
- The phone page uses plain HTTP on the local network because it is served by the desktop app. Service-worker offline caching works at `localhost` and over HTTPS; on a phone over Wi-Fi, the page works while the desktop host is running and can be added to the home screen as a shortcut.
- The default server listens on all network interfaces so the phone can connect. Only devices with the pairing code can control it. You can restrict it with `--host 127.0.0.1` if you do not need the phone remote.
