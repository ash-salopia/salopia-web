// Vercel Web Analytics records the address of every page view. Some of our
// addresses carry private keys - athlete share links, Gym Screen links,
// shared reports, Home Programme links - and query strings can hold login
// codes or checkout ids. This rewrites the address before it leaves the
// browser so none of that ever reaches Vercel: keys become placeholders
// and the query string is dropped.

const PRIVATE_PREFIXES: [RegExp, string][] = [
  [/^\/a\/[^/]+/, "/a/[token]"],          // athlete app (share token)
  [/^\/screen\/[^/]+/, "/screen/[token]"], // Gym Screen
  [/^\/r\/[^/]+/, "/r/[id]"],             // shared Training Report
  [/^\/g\/[^/]+/, "/g/[code]"],           // Home Programme link
];

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const LONG_HEX = /\b[0-9a-f]{24,}\b/gi;

export function scrubAnalyticsUrl(raw: string): string {
  let u: URL;
  try { u = new URL(raw); } catch { return raw.split("?")[0].split("#")[0]; }
  let path = u.pathname;
  for (const [re, to] of PRIVATE_PREFIXES) {
    if (re.test(path)) { path = path.replace(re, to); break; }
  }
  path = path.replace(UUID, "[id]").replace(LONG_HEX, "[id]");
  return `${u.origin}${path}`;
}
