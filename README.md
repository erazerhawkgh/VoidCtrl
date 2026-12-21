# VoidCTRL

**Build, Map, Control.**

VoidCTRL is a desktop host and phone remote for MIDI control. Use pads for clips, scenes, cues, or triggers. Use faders for levels, opacity, strobe speed, and other continuous controls. It works with Resolume, MadMapper, and any MIDI software that can learn a MIDI note or a CC (MIDI control change) message.

- **Pads** send a MIDI Note On (velocity 127), then a Note Off 80 ms later.
- **Faders** send MIDI CC values from 0 to 127.

## Quick start

### Desktop app (Windows)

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
```

Project layout:

- `src/server.ts` – HTTP server, WebSocket sync, pairing, REST API
- `src/midi.ts` – Windows MIDI output through `winmm.dll` (no native add-on)
- `src/config.ts` – layouts, templates, and validation
- `src/auth.ts` – loopback and pairing checks
- `public/` – desktop and phone UI, fonts, icons, service worker
- `tests/` – layout, pairing, and server/MIDI flow tests

## Notes and limits

- MIDI output uses Windows only. The UI and tests run on other systems, but they cannot send MIDI there.
- loopMIDI is not included. Install it separately.
- The phone page uses plain HTTP on the local network because it is served by the desktop app. Service-worker offline caching works at `localhost` and over HTTPS; on a phone over Wi-Fi, the page works while the desktop host is running and can be added to the home screen as a shortcut.
- The default server listens on all network interfaces so the phone can connect. Only devices with the pairing code can control it. You can restrict it with `--host 127.0.0.1` if you do not need the phone remote.
