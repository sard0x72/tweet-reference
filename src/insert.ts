export interface Change {
  start: number;
  end: number;
  text: string;
  /** Where to carry on typing: past the blank line, so new text isn't pulled into the callout. */
  cursor: number;
}

/**
 * Works out how to swap a link for a block of Markdown. The note may have changed since the
 * link was added, so this looks for the copy nearest to where it was. Returns null if it's gone.
 */
export function swapLink(note: string, link: string, near: number, block: string): Change | null {
  let start = -1;
  for (let at = note.indexOf(link); at !== -1; at = note.indexOf(link, at + 1)) {
    if (start === -1 || Math.abs(at - near) < Math.abs(start - near)) start = at;
  }
  if (start === -1) return null;

  // A callout needs a blank line on each side, or it merges with the text around it.
  const end = start + link.length;
  const before = note.slice(0, start);
  const after = note.slice(end);
  const lead = before === "" || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  const existing = after.startsWith("\n\n") ? 2 : after.startsWith("\n") ? 1 : 0;
  const text = lead + block + "\n".repeat(2 - existing);
  return { start, end, text, cursor: start + text.length + existing };
}

/** Reads "/tweet" or "/tweet <link>" at the end of the text before the cursor. */
export function matchSlash(before: string): { start: number; query: string } | null {
  const match = /(^|\s)\/(?:tw|twe|twee|tweet(?:\s+(\S*))?)$/i.exec(before);
  return match ? { start: match.index + match[1]!.length, query: match[2] ?? "" } : null;
}
