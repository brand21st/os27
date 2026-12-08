// Address checks for outgoing webhook requests (phase 10). The editor rejects addresses that are
// plainly not public; the worker checks every address the host name resolves to before it
// connects, so a public name that points at a private network is refused too.

/** Host names that never reach the public internet. */
const LOCAL_NAMES = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain)$/i;

function ipv4Parts(ip: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((p) => p <= 255) ? parts : null;
}

function privateIpv4([a, b]: number[]): boolean {
  return (
    a === 0 || // "this" network
    a === 10 ||
    a === 127 ||
    (a === 100 && b! >= 64 && b! <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local, cloud metadata
    (a === 172 && b! >= 16 && b! <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) || // IETF protocol assignments
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    a! >= 224 // multicast and reserved
  );
}

/**
 * True for addresses a webhook must not reach: loopback, private, link-local, carrier-grade
 * NAT, multicast, reserved, unspecified, and IPv6 unique-local or IPv4-mapped forms of those.
 * Anything that isn't a valid IP address counts as blocked.
 */
export function isPrivateAddress(ip: string): boolean {
  const v4 = ipv4Parts(ip);
  if (v4) return privateIpv4(v4);
  const v6 = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (!v6.includes(":")) return true;
  if (v6 === "::" || v6 === "::1") return true;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(v6);
  if (mapped) return isPrivateAddress(mapped[1]!);
  if (/^::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(v6)) return true; // mapped, hex form
  const first = parseInt(v6.split(":")[0] || "0", 16);
  return (
    (first & 0xfe00) === 0xfc00 || // fc00::/7 unique local
    (first & 0xffc0) === 0xfe80 || // fe80::/10 link-local
    (first & 0xff00) === 0xff00 || // ff00::/8 multicast
    first === 0x64 || // 64:ff9b::/96 NAT64 (can reach IPv4 private ranges)
    (first === 0x2001 && parseInt(v6.split(":")[1] || "0", 16) === 0xdb8) // documentation
  );
}

/** A host written as an IP address (IPv6 in brackets), or null. */
function literalAddress(hostname: string): string | null {
  if (ipv4Parts(hostname)) return hostname;
  if (/^\[[0-9a-f:.]+\]$/i.test(hostname)) return hostname.slice(1, -1);
  return null;
}

/**
 * Why a webhook address can't be used, or null when it can: https only, the default port, no
 * user name or password, and a public host. Resolved addresses are checked again by the worker.
 */
export function webhookUrlProblem(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "Enter a full address starting with https://.";
  }
  if (url.protocol !== "https:") return "Use an https:// address.";
  if (url.username || url.password) return "Leave the user name and password out of the address.";
  if (url.port && url.port !== "443") return "Use the standard https port.";
  const host = url.hostname;
  const literal = literalAddress(host);
  if (literal ? isPrivateAddress(literal) : LOCAL_NAMES.test(host) || !host.includes(".")) {
    return "Use an address on the public internet, not a local or private one.";
  }
  return null;
}
