import dgram from "node:dgram";

export type OscResult = { ok: true } | { ok: false; error: string };

function oscString(value: string): Uint8Array {
  const bytes = new TextEncoder().encode(value);
  const padded = Math.ceil((bytes.length + 1) / 4) * 4;
  const out = new Uint8Array(padded);
  out.set(bytes);
  return out;
}

/** Encodes one OSC 1.0 message with a single int or float argument. */
export function encodeOscMessage(address: string, value: number, type: "f" | "i" = "f"): Uint8Array {
  const addressBytes = oscString(address);
  const typeBytes = oscString(`,${type}`);
  const argument = new Uint8Array(4);
  const view = new DataView(argument.buffer);
  if (type === "f") view.setFloat32(0, value, false);
  else view.setInt32(0, Math.round(value), false);

  const out = new Uint8Array(addressBytes.length + typeBytes.length + 4);
  out.set(addressBytes, 0);
  out.set(typeBytes, addressBytes.length);
  out.set(argument, addressBytes.length + typeBytes.length);
  return out;
}

/** Sends OSC over UDP. No driver or virtual port is needed. */
export class OscOutput {
  private socket: dgram.Socket | null = null;
  private lastError: string | null = null;

  constructor() {
    try {
      this.socket = dgram.createSocket("udp4");
      this.socket.on("error", (error) => {
        this.lastError = `OSC error: ${error.message}`;
      });
    } catch (error) {
      this.lastError = `Could not start OSC output: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  get error(): string | null {
    return this.lastError;
  }

  send(address: string, value: number, type: "f" | "i", host: string, port: number): OscResult {
    if (!this.socket) {
      return { ok: false, error: this.lastError || "OSC output is not available." };
    }
    const message = encodeOscMessage(address, value, type);
    try {
      this.socket.send(message, port, host, (error) => {
        this.lastError = error ? `Could not send OSC to ${host}:${port}: ${error.message}` : null;
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.lastError = `Could not send OSC to ${host}:${port}: ${detail}`;
      return { ok: false, error: this.lastError };
    }
    return { ok: true };
  }

  close(): void {
    const socket = this.socket;
    this.socket = null;
    if (!socket) return;
    try {
      socket.close();
    } catch {
      // Ignore close errors.
    }
  }
}
