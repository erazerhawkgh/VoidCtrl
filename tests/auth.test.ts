import { describe, expect, test } from "bun:test";
import { authorizeRequest, isLoopbackAddress } from "../src/auth.ts";

const CODE = "ABCDEFGH";

describe("loopback detection", () => {
  test("recognizes IPv4 and IPv6 loopback forms", () => {
    expect(isLoopbackAddress("127.0.0.1")).toBe(true);
    expect(isLoopbackAddress("127.0.0.2")).toBe(true);
    expect(isLoopbackAddress("::1")).toBe(true);
    expect(isLoopbackAddress("::ffff:127.0.0.1")).toBe(true);
    expect(isLoopbackAddress("192.168.1.50")).toBe(false);
    expect(isLoopbackAddress("::ffff:192.168.1.50")).toBe(false);
    expect(isLoopbackAddress(null)).toBe(false);
  });
});

describe("remote authorization", () => {
  test("the desktop host on loopback needs no pairing code", () => {
    const url = new URL("http://127.0.0.1:4310/api/state");
    expect(authorizeRequest(new Request(url), url, "127.0.0.1", CODE)).toEqual({ ok: true, local: true });
  });

  test("a phone on the LAN must present the pairing code", () => {
    const url = new URL("http://192.168.1.20:4310/api/state");
    expect(authorizeRequest(new Request(url), url, "192.168.1.50", CODE)).toEqual({ ok: false, local: false });
    expect(
      authorizeRequest(new Request(url, { headers: { "x-voidctrl-code": "WRONG-CODE" } }), url, "192.168.1.50", CODE),
    ).toEqual({ ok: false, local: false });
  });

  test("accepts the code by header for API calls and by query for WebSockets", () => {
    const apiUrl = new URL("http://192.168.1.20:4310/api/state");
    expect(
      authorizeRequest(new Request(apiUrl, { headers: { "x-voidctrl-code": "abcd-efgh" } }), apiUrl, "192.168.1.50", CODE),
    ).toEqual({ ok: true, local: false });
    expect(
      authorizeRequest(new Request(apiUrl, { headers: { "x-voidctrl-code": "ABCD-EFGH" } }), apiUrl, "192.168.1.50", CODE),
    ).toEqual({ ok: true, local: false });

    const wsUrl = new URL("http://192.168.1.20:4310/ws?code=ABCD-EFGH");
    expect(authorizeRequest(new Request(wsUrl), wsUrl, "192.168.1.50", CODE)).toEqual({ ok: true, local: false });

    const unauthWs = new URL("http://192.168.1.20:4310/ws");
    expect(authorizeRequest(new Request(unauthWs), unauthWs, "192.168.1.50", CODE)).toEqual({
      ok: false,
      local: false,
    });
  });
});
