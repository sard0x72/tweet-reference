const HOSTS = new Set([
  "x.com",
  "twitter.com",
  "mobile.x.com",
  "mobile.twitter.com",
  "fxtwitter.com",
  "vxtwitter.com",
  "fixupx.com",
  "fixvx.com",
]);

function parse(input: string): URL | null {
  try {
    return new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    return null;
  }
}

/** Returns the tweet ID from a tweet link or a bare ID, or null for anything else. */
export function parseTweetId(input: string): string | null {
  const value = input.trim();
  if (/^\d{2,20}$/.test(value)) return value;
  if (!value || /\s/.test(value)) return null;

  const url = parse(value);
  if (!url || !HOSTS.has(url.hostname.toLowerCase().replace(/^www\./, ""))) return null;
  return /\/status(?:es)?\/(\d{2,20})(?:\/|$)/.exec(url.pathname)?.[1] ?? null;
}

export function isTwitterUrl(input: string): boolean {
  const host = parse(input)?.hostname.toLowerCase().replace(/^www\./, "");
  return host !== undefined && (HOSTS.has(host) || host === "t.co");
}
