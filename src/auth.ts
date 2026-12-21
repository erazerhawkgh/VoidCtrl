import { normalizeCode } from "./config.ts";

export type Auth = { ok: true; local: boolean } | { ok: false; local: false };

export function isLoopbackAddress(address: string | null | undefined): boolean {
  if (!address) return false;
  let value = address.toLowerCase().split("%")[0];
  if (value.startsWith("::ffff:")) value = value.slice(7);
  return value === "::1" || value === "0:0:0:0:0:0:0:1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(value);
}

/**
 * Loopback requests come from the desktop host itself and need no code.
 * Requests from the local network must present the pairing code, either as
 * the x-voidctrl-code header or as a query parameter (for WebSockets).
 */
export function authorizeRequest(
  request: Pick<Request, "headers">,
  url: URL,
  address: string | null | undefined,
  expectedCode: string,
): Auth {
  if (isLoopbackAddress(address)) return { ok: true, local: true };

  const provided = normalizeCode(request.headers.get("x-voidctrl-code") ?? url.searchParams.get("code") ?? "");
  if (provided.length === 8 && provided === expectedCode) {
    return { ok: true, local: false };
  }
  return { ok: false, local: false };
}
