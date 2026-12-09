import { createHmac } from "node:crypto";
import type { LookupAddress } from "node:dns";
import { describe, expect, it } from "vitest";
import {
  classifyStatus,
  guardedLookup,
  httpsTransport,
  signWebhook,
} from "../src/flow-webhooks.js";

// The parts of outgoing webhooks that keep requests off private networks, without sending
// anything: address checks at connect time, status handling and signatures.

const fakeDns =
  (addresses: LookupAddress[]) =>
  (
    _host: string,
    _options: unknown,
    cb: (err: NodeJS.ErrnoException | null, a: LookupAddress[]) => void,
  ) =>
    cb(null, addresses);

function lookupOnce(
  addresses: LookupAddress[],
  all = false,
): Promise<{ err: NodeJS.ErrnoException | null; address: unknown; family?: number }> {
  const lookup = guardedLookup(fakeDns(addresses));
  return new Promise((resolve) =>
    (lookup as unknown as (h: string, o: object, cb: (...a: unknown[]) => void) => void)(
      "hooks.example.com",
      { all },
      (err, address, family) =>
        resolve({ err: err as NodeJS.ErrnoException | null, address, family: family as number }),
    ),
  );
}

describe("outgoing webhooks", () => {
  it("refuses host names that resolve to a private address", async () => {
    const pub = await lookupOnce([{ address: "93.184.216.34", family: 4 }]);
    expect(pub).toEqual({ err: null, address: "93.184.216.34", family: 4 });
    const all = await lookupOnce([{ address: "2606:4700::1111", family: 6 }], true);
    expect(all.address).toEqual([{ address: "2606:4700::1111", family: 6 }]);
    // One private address among public ones is enough to refuse (DNS rebinding).
    for (const addresses of [
      [{ address: "10.0.0.7", family: 4 }],
      [
        { address: "93.184.216.34", family: 4 },
        { address: "169.254.169.254", family: 4 },
      ],
      [{ address: "::1", family: 6 }],
      [],
    ]) {
      const r = await lookupOnce(addresses);
      expect(r.err?.code, JSON.stringify(addresses)).toBe("EBLOCKED");
    }
  });

  it("never sends to plain http, local names or private IP addresses", async () => {
    const send = httpsTransport(fakeDns([{ address: "93.184.216.34", family: 4 }]));
    for (const url of [
      "http://hooks.example.com/x",
      "https://localhost/x",
      "https://10.0.0.1/x",
      "https://[::1]/x",
    ]) {
      expect(await send({ url, body: "{}", headers: {}, timeoutMs: 1000 })).toEqual({
        ok: false,
        status: null,
        reason: "blocked_address",
        retry: false,
      });
    }
    // A public name that resolves privately is refused when connecting.
    const sneaky = httpsTransport(fakeDns([{ address: "127.0.0.1", family: 4 }]));
    expect(
      await sneaky({
        url: "https://hooks.example.com/x",
        body: "{}",
        headers: {},
        timeoutMs: 2000,
      }),
    ).toEqual({ ok: false, status: null, reason: "blocked_address", retry: false });
  });

  it("retries only server errors and rate limits, and never follows redirects", () => {
    expect(classifyStatus(200)).toEqual({ ok: true, status: 200 });
    expect(classifyStatus(204)).toEqual({ ok: true, status: 204 });
    expect(classifyStatus(302)).toMatchObject({ ok: false, reason: "redirect", retry: false });
    expect(classifyStatus(400)).toMatchObject({ ok: false, reason: "rejected", retry: false });
    expect(classifyStatus(401)).toMatchObject({ retry: false });
    for (const s of [408, 425, 429, 500, 503]) {
      expect(classifyStatus(s)).toMatchObject({ ok: false, reason: "http_error", retry: true });
    }
  });

  it("signs the timestamp and body with HMAC-SHA256", () => {
    const sig = signWebhook("whsec_test", '{"a":1}', 1_700_000_000);
    const expected = createHmac("sha256", "whsec_test").update('1700000000.{"a":1}').digest("hex");
    expect(sig).toBe(`t=1700000000,v1=${expected}`);
  });
});
