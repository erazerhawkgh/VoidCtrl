import { dlopen, FFIType, ptr } from "bun:ffi";

export interface MidiPort {
  index: number;
  name: string;
}

export type MidiResult = { ok: true } | { ok: false; error: string };

const MMSYSERR_TEXT: Record<number, string> = {
  1: "MIDI error",
  2: "The MIDI device ID is not valid",
  3: "The MIDI device is not enabled",
  4: "The MIDI device is already in use",
  5: "The MIDI handle is not valid",
  6: "No MIDI driver is installed",
  8: "The requested MIDI operation is not supported",
  11: "A MIDI parameter is not valid",
  12: "The MIDI device is busy",
};

function midiError(code: number, action: string): string {
  const detail = MMSYSERR_TEXT[code] ?? `Windows MIDI error ${code}`;
  return `${action}: ${detail}.`;
}

export function noteOnMessage(note: number, velocity: number, channel: number): number {
  const status = 0x90 | ((channel - 1) & 0x0f);
  return (status & 0xff) | ((note & 0x7f) << 8) | ((velocity & 0x7f) << 16);
}

export function noteOffMessage(note: number, channel: number): number {
  const status = 0x80 | ((channel - 1) & 0x0f);
  return (status & 0xff) | ((note & 0x7f) << 8);
}

export function controlChangeMessage(controller: number, value: number, channel: number): number {
  const status = 0xb0 | ((channel - 1) & 0x0f);
  return (status & 0xff) | ((controller & 0x7f) << 8) | ((value & 0x7f) << 16);
}

// MIDIOUTCAPS: 2 + 2 + 4 + 64 + 2 + 2 + 2 + 2 + 4 bytes.
const CAPS_SIZE = 84;
const NAME_OFFSET = 8;
const NAME_BYTES = 64;

type NativeSymbols = {
  midiOutGetNumDevs: () => number;
  midiOutGetDevCapsW: (deviceId: bigint, caps: unknown, size: number) => number;
  midiOutOpen: (
    handle: unknown,
    deviceId: number,
    callback: bigint,
    instance: bigint,
    flags: number,
  ) => number;
  midiOutShortMsg: (handle: bigint, message: number) => number;
  midiOutReset: (handle: bigint) => number;
  midiOutClose: (handle: bigint) => number;
};

/**
 * Sends MIDI through the Windows multimedia API.
 *
 * Windows cannot create virtual MIDI ports. Use a loopback tool such as
 * loopMIDI to create a port that both this app and your MIDI software can see.
 */
export class MidiOutput {
  readonly supported: boolean;
  private readonly symbols: NativeSymbols | null = null;
  private readonly handleBuffer: Uint8Array | null = null;
  private readonly capsBuffer: Uint8Array | null = null;
  private handle: bigint | null = null;
  private openIndex: number | null = null;
  private openName: string | null = null;

  constructor() {
    if (process.platform !== "win32") {
      this.supported = false;
      return;
    }

    try {
      const library = dlopen("winmm.dll", {
        midiOutGetNumDevs: { args: [], returns: FFIType.u32 },
        midiOutGetDevCapsW: {
          args: [FFIType.u64, FFIType.ptr, FFIType.u32],
          returns: FFIType.u32,
        },
        midiOutOpen: {
          args: [FFIType.ptr, FFIType.u32, FFIType.u64, FFIType.u64, FFIType.u32],
          returns: FFIType.u32,
        },
        midiOutShortMsg: { args: [FFIType.u64, FFIType.u32], returns: FFIType.u32 },
        midiOutReset: { args: [FFIType.u64], returns: FFIType.u32 },
        midiOutClose: { args: [FFIType.u64], returns: FFIType.u32 },
      });
      this.symbols = library.symbols as unknown as NativeSymbols;
      this.handleBuffer = new Uint8Array(8);
      this.capsBuffer = new Uint8Array(CAPS_SIZE);
      this.supported = true;
    } catch {
      this.supported = false;
    }
  }

  get isOpen(): boolean {
    return this.handle !== null;
  }

  get currentIndex(): number | null {
    return this.openIndex;
  }

  get currentName(): string | null {
    return this.openName;
  }

  listPorts(): MidiPort[] {
    if (!this.supported || !this.symbols || !this.capsBuffer) return [];

    let count = 0;
    try {
      count = Number(this.symbols.midiOutGetNumDevs());
    } catch {
      return [];
    }

    const ports: MidiPort[] = [];
    const decoder = new TextDecoder("utf-16le");
    for (let index = 0; index < count && index < 64; index++) {
      this.capsBuffer.fill(0);
      let code = 1;
      try {
        code = Number(this.symbols.midiOutGetDevCapsW(BigInt(index), ptr(this.capsBuffer), CAPS_SIZE));
      } catch {
        continue;
      }
      if (code !== 0) continue;
      const rawName = decoder
        .decode(this.capsBuffer.subarray(NAME_OFFSET, NAME_OFFSET + NAME_BYTES))
        .split("\u0000")[0]
        .trim();
      ports.push({ index, name: rawName || `MIDI output ${index + 1}` });
    }
    return ports;
  }

  open(port: MidiPort): MidiResult {
    this.close();
    if (!this.supported || !this.symbols || !this.handleBuffer) {
      return { ok: false, error: "MIDI output is only available in the Windows desktop app." };
    }

    this.handleBuffer.fill(0);
    let code = 1;
    try {
      code = Number(this.symbols.midiOutOpen(ptr(this.handleBuffer), port.index, 0n, 0n, 0));
    } catch {
      return { ok: false, error: `Could not open "${port.name}".` };
    }
    if (code !== 0) return { ok: false, error: midiError(code, `Could not open "${port.name}"`) };

    const view = new DataView(this.handleBuffer.buffer, this.handleBuffer.byteOffset, 8);
    this.handle = view.getBigUint64(0, true);
    this.openIndex = port.index;
    this.openName = port.name;
    return { ok: true };
  }

  close(): void {
    const handle = this.handle;
    this.handle = null;
    this.openIndex = null;
    this.openName = null;
    if (handle === null || !this.symbols) return;
    try {
      this.symbols.midiOutReset(handle);
    } catch {
      // Ignore reset errors while closing.
    }
    try {
      this.symbols.midiOutClose(handle);
    } catch {
      // Ignore close errors.
    }
  }

  private shortMessage(message: number): MidiResult {
    if (this.handle === null || !this.symbols) {
      return { ok: false, error: "No MIDI port is connected." };
    }
    let code = 1;
    try {
      code = Number(this.symbols.midiOutShortMsg(this.handle, message >>> 0));
    } catch {
      return { ok: false, error: "Could not send the MIDI message." };
    }
    if (code !== 0) return { ok: false, error: midiError(code, "Could not send the MIDI message") };
    return { ok: true };
  }

  sendNoteOn(note: number, velocity: number, channel: number): MidiResult {
    return this.shortMessage(noteOnMessage(note, velocity, channel));
  }

  sendNoteOff(note: number, channel: number): MidiResult {
    return this.shortMessage(noteOffMessage(note, channel));
  }

  sendControlChange(controller: number, value: number, channel: number): MidiResult {
    return this.shortMessage(controlChangeMessage(controller, value, channel));
  }
}
