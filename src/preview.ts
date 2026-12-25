import type { LinkPreview } from "./types.ts";

/** True for ordinary public websites, so a tweet can't point the plugin at your own network. */
export function isPublicUrl(input: string): boolean {
  let host: string;
  try {
    const url = new URL(input);
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    host = url.hostname.toLowerCase();
  } catch {
    return false;
  }
  // A public site has a dotted name. Bare IP addresses are never worth a preview.
  if (!host.includes(".") || /^[\d.]+$/.test(host) || host.startsWith("[")) return false;
  return !/\.(?:local|localhost|internal|lan|home|arpa|test)$/.test(host);
}

export function parsePreview(html: string, url: string): LinkPreview | null {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const meta = (...names: string[]): string => {
    for (const name of names) {
      const value = doc.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute("content")?.trim();
      if (value) return value;
    }
    return "";
  };

  const title = meta("og:title", "twitter:title") || (doc.querySelector("title")?.textContent?.trim() ?? "");
  const description = meta("og:description", "twitter:description", "description");
  let image: string | null = null;
  try {
    const source = meta("og:image", "og:image:url", "twitter:image", "twitter:image:src");
    if (source) image = new URL(source, url).href;
  } catch {
    // A preview without an image is still useful.
  }
  if (image && !isPublicUrl(image)) image = null;
  if (!title || (!description && !image)) return null;

  return {
    url,
    title: title.slice(0, 200),
    description: description.length > 300 ? `${description.slice(0, 299).trimEnd()}…` : description,
    site: new URL(url).hostname.replace(/^www\./, ""),
    image,
  };
}
