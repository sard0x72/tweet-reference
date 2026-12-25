import type { Facet, Tweet } from "./types.ts";

export interface Span {
  start: number;
  end: number;
}
export interface Replacement extends Span {
  markdown: string;
}
export interface Mark extends Span {
  syntax: string;
}

export function decodeEntities(text: string): string {
  return text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
}

/**
 * Makes untrusted text safe to put in a note: it can't start formatting, tags, links, comments,
 * math or HTML. "<" becomes an entity rather than "\<", so that template plugins
 * that run "<% %>" in new notes never see their opening marker.
 */
export function escapeMarkdown(text: string): string {
  return text
    .replace(/[\\`*[\]$^]/g, "\\$&")
    .replace(/&(?=#?\w+;)/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/~~|==|%%/g, (pair) => `\\${pair[0]}\\${pair[1]}`)
    .replace(/#(?=\S)/g, "\\#")
    .replace(/_/g, (_, index: number, whole: string) =>
      /[\p{L}\p{N}]/u.test(whole[index - 1] ?? "") && /[\p{L}\p{N}]/u.test(whole[index + 1] ?? "") ? "_" : "\\_",
    );
}

/** Escapes text that has to stay on one line, such as a title or link label. */
export function escapeInline(text: string): string {
  return escapeMarkdown(text.replace(/\s+/g, " ").trim());
}

/** Returns a web address that can't break out of a Markdown link, or null if it isn't one. */
export function safeUrl(input: string | null | undefined): string | null {
  if (!input) return null;
  try {
    const url = new URL(input);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.href.replace(/[()<>[\]\\`|\s]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
  } catch {
    return null;
  }
}

export function link(label: string, url: string | null | undefined): string {
  const target = safeUrl(url);
  const text = escapeInline(label);
  return target ? `[${text}](${target})` : text;
}

function wrap(text: string, syntax: string): string {
  // Emphasis can't span lines or touch spaces on the inside.
  return text.replace(/^([^\S\n]*)(\S(?:.*\S)?)([^\S\n]*)$/gm, `$1${syntax}$2${syntax}$3`);
}

/**
 * Escapes text while swapping in links and emphasis. "units" is the text split the way
 * the offsets count it: code points for tweets, UTF-16 units for articles.
 */
export function renderInline(units: string[], replacements: Replacement[], marks: Mark[], from = 0): string {
  const ordered = replacements.filter((r) => r.start >= from).sort((a, b) => a.start - b.start);
  let output = "";
  let position = from;

  const plain = (end: number): void => {
    const cuts = new Set([position, end]);
    for (const mark of marks) {
      for (const cut of [mark.start, mark.end]) if (cut > position && cut < end) cuts.add(cut);
    }
    const points = [...cuts].sort((a, b) => a - b);
    for (let i = 0; i + 1 < points.length; i++) {
      const start = points[i]!;
      const stop = points[i + 1]!;
      let text = escapeMarkdown(decodeEntities(units.slice(start, stop).join("")));
      for (const mark of marks) if (mark.start <= start && mark.end >= stop) text = wrap(text, mark.syntax);
      output += text;
    }
    position = end;
  };

  for (const item of ordered) {
    if (item.start < position) continue;
    plain(item.start);
    output += item.markdown;
    position = item.end;
  }
  plain(units.length);
  return output;
}

/** Stops a line from turning into a heading, quote, rule or code block. */
export function guardLines(text: string): string {
  return text
    .split("\n")
    .map((line) => line.trim())
    .map((line) => (/^(?:[>+#]|[-=]{2,}$)/.test(line) ? `\\${line}` : line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function tweetText(tweet: Tweet): string {
  const raw = tweet.raw_text;
  if (!raw) return guardLines(escapeMarkdown(tweet.text));

  const replacements: Replacement[] = [];
  const marks: Mark[] = [];
  const units = Array.from(raw.text);
  for (const facet of raw.facets ?? []) {
    const [start, end] = facet.indices;
    if (!facetMatches(facet, units.slice(start, end).join(""))) continue;
    const add = (markdown: string): number => replacements.push({ start, end, markdown });
    const name = facet.original ?? "";
    switch (facet.type) {
      case "media":
        add("");
        break;
      case "url":
        add(isShownBelow(tweet, facet.replacement ?? "") ? "" : link(facet.display ?? facet.replacement ?? name, facet.replacement ?? name));
        break;
      case "mention":
        add(link(`@${name}`, `https://x.com/${encodeURIComponent(name)}`));
        break;
      case "hashtag":
        add(link(`#${name}`, `https://x.com/hashtag/${encodeURIComponent(name)}`));
        break;
      case "bold":
        marks.push({ start, end, syntax: "**" });
        break;
      case "italic":
        marks.push({ start, end, syntax: "*" });
        break;
    }
  }
  return guardLines(renderInline(units, replacements, marks, raw.display_text_range?.[0] ?? 0));
}

/**
 * On long posts, the offsets of images point into the shortened text and not the full one.
 * Following them would cut out unrelated words, so check what is really there first.
 */
function facetMatches(facet: Facet, text: string): boolean {
  if (facet.type === "bold" || facet.type === "italic") return true;
  const expected = (facet.original ?? "").toLowerCase();
  const found = text.toLowerCase();
  return expected !== "" && (found === expected || found.slice(1) === expected);
}

/** True for the link to a quoted tweet or article, which the note shows in full. */
function isShownBelow(tweet: Tweet, url: string): boolean {
  if (tweet.article && /\/i\/article\//.test(url)) return true;
  return tweet.quote?.type === "status" && url.includes(`/status/${tweet.quote.id}`);
}

/** Turns text into a file name that is valid on every platform and in wikilinks. */
export function fileName(text: string, maxLength: number): string {
  const clean = decodeEntities(text)
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\\/:*?"<>|#^[\]%`]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(clean);
  let short = clean;
  if (chars.length > maxLength) {
    const cut = chars.slice(0, maxLength).join("");
    const space = cut.lastIndexOf(" ");
    short = space > cut.length / 2 ? cut.slice(0, space) : cut;
  }
  return short.replace(/^[.\s]+|[.,;\s]+$/g, "");
}
