import { type App, normalizePath, requestUrl, type RequestUrlResponse, type TAbstractFile, TFile } from "obsidian";
import { DEFAULT_API, fetchTweet } from "./api.ts";
import { allTweets, imageUrls, noteName, previewUrls, renderAuthorPage, renderNote } from "./markdown.ts";
import { isPublicUrl, parsePreview } from "./preview.ts";
import type { Settings } from "./settings.ts";
import { escapeInline, fileName, safeUrl } from "./text.ts";
import type { LinkPreview, Tweet } from "./types.ts";

export interface SaveResult {
  file: TFile;
  existed: boolean;
  failedImages: number;
}

interface Image {
  data: ArrayBuffer;
  extension: string;
}

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};
const TIMEOUT_MS = 20_000;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const PARALLEL_REQUESTS = 6;

async function get(url: string): Promise<RequestUrlResponse> {
  let timer = 0;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error("Timed out")), TIMEOUT_MS);
  });
  try {
    return await Promise.race([requestUrl({ url, throw: false }), timeout]);
  } finally {
    window.clearTimeout(timer);
  }
}

function contentType(response: RequestUrlResponse): string {
  const key = Object.keys(response.headers).find((name) => name.toLowerCase() === "content-type");
  return (key ? (response.headers[key] ?? "") : "").split(";")[0]!.trim().toLowerCase();
}

/** Runs a job for each item, a few at a time. Items whose job fails are left out. */
async function mapLimited<T, R>(items: T[], job: (item: T) => Promise<R | null>): Promise<Map<T, R>> {
  const results = new Map<T, R>();
  const queue = [...items];
  const worker = async (): Promise<void> => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
      try {
        const result = await job(item);
        if (result !== null) results.set(item, result);
      } catch (error) {
        console.warn("Tweet Reference: skipped", item, error);
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_REQUESTS }, worker));
  return results;
}

async function downloadImage(url: string): Promise<Image | null> {
  const response = await get(url);
  const extension = EXTENSIONS[contentType(response)];
  if (response.status !== 200 || !extension || response.arrayBuffer.byteLength > MAX_IMAGE_BYTES) return null;
  return { data: response.arrayBuffer, extension };
}

async function loadPreview(url: string): Promise<LinkPreview | null> {
  if (!isPublicUrl(url)) return null;
  const response = await get(url);
  if (response.status !== 200 || !contentType(response).includes("html")) return null;
  return parsePreview(response.text, url);
}

export class TweetSaver {
  private readonly app: App;
  private readonly settings: () => Settings;
  private readonly running = new Map<string, Promise<SaveResult>>();
  private writing: Promise<unknown> = Promise.resolve();
  /** Notes saved in this session, which the metadata cache may not know yet. */
  private readonly recent = new Map<string, TFile>();

  constructor(app: App, settings: () => Settings) {
    this.app = app;
    this.settings = settings;
  }

  save(id: string): Promise<SaveResult> {
    const running = this.running.get(id);
    if (running) return running;
    const job = this.run(id).finally(() => this.running.delete(id));
    this.running.set(id, job);
    return job;
  }

  private async run(id: string): Promise<SaveResult> {
    const existing = this.findNote(id);
    if (existing) return { file: existing, existed: true, failedImages: 0 };

    const settings = this.settings();
    const fetched = await fetchTweet(id, settings.apiBase || DEFAULT_API, async (url) => {
      const response = await get(url);
      return { status: response.status, json: response.status === 200 ? (response.json as unknown) : null };
    });
    const tweets = settings.wholeThread ? fetched.thread : [fetched.tweet];
    const first = tweets[0]!;

    // The link may point into the middle of a thread that is already saved.
    const saved = this.findNote(first.id);
    if (saved) return { file: saved, existed: true, failedImages: 0 };

    const previews = settings.linkPreviews
      ? await mapLimited([...new Set(allTweets(tweets).flatMap(previewUrls))], loadPreview)
      : new Map<string, LinkPreview>();
    const previewImages = [...previews.values()].flatMap((preview) => (preview.image ? [preview.image] : []));
    const urls = [...new Set([...imageUrls(tweets), ...previewImages])];
    const images = settings.saveImages ? await mapLimited(urls, downloadImage) : new Map<string, Image>();

    // Everything is downloaded, so from here on only the vault can fail. Notes are written
    // one at a time: two tweets by the same new author must share one author page.
    const write = this.writing.then(() => this.write(tweets, fetched.tweet, urls, images, previews));
    this.writing = write.catch(() => undefined);
    return write;
  }

  private async write(
    tweets: Tweet[],
    requested: Tweet,
    urls: string[],
    images: Map<string, Image>,
    previews: Map<string, LinkPreview>,
  ): Promise<SaveResult> {
    const settings = this.settings();
    const first = tweets[0]!;
    const saved = this.findNote(first.id);
    if (saved) return { file: saved, existed: true, failedImages: 0 };

    const folder = await this.ensureFolder(settings.noteFolder);
    const path = this.freePath(folder, noteName(first));
    const created: TFile[] = [];
    try {
      const files = new Map<string, TFile>();
      let count = 0;
      for (const url of urls) {
        const image = images.get(url);
        if (!image) continue;
        const target = await this.app.fileManager.getAvailablePathForAttachment(`tweet-${first.id}-${++count}.${image.extension}`, path);
        const file = await this.app.vault.createBinary(target, image.data);
        created.push(file);
        files.set(url, file);
      }

      const content = renderNote(tweets, {
        authorLink: await this.authorLink(first, path),
        tags: settings.tags.split(",").map((tag) => tag.trim().replace(/^#/, "").replace(/\s+/g, "-")).filter(Boolean),
        notesHeading: settings.notesHeading,
        savedAt: new Date(),
        previews,
        embed: (url, alt) => this.embed(files.get(url), url, alt, path),
      });
      const file = await this.app.vault.create(path, content);
      for (const tweet of [first, requested]) this.recent.set(tweet.id, file);
      return { file, existed: false, failedImages: settings.saveImages ? urls.length - images.size : 0 };
    } catch (error) {
      for (const file of created) await this.app.fileManager.trashFile(file);
      throw error;
    }
  }

  private embed(file: TFile | undefined, url: string, alt: string, notePath: string): string {
    // Obsidian reads "|200" in an image's text as a width, so pipes can't stay.
    const label = escapeInline(alt.replace(/[|[\]]/g, " ")).slice(0, 300).replace(/\\+$/, "");
    if (file) {
      const markdown = this.app.fileManager.generateMarkdownLink(file, notePath, "", label || undefined);
      return markdown.startsWith("!") ? markdown : `!${markdown}`;
    }
    const target = safeUrl(url);
    return target ? `![${label}](${target})` : "";
  }

  private findNote(id: string): TFile | null {
    const recent = this.recent.get(id);
    if (recent && this.app.vault.getAbstractFileByPath(recent.path) === recent) return recent;
    return this.findByProperty("tweet_id", id);
  }

  private findByProperty(name: string, value: string, accept: (file: TFile) => boolean = () => true): TFile | null {
    for (const file of this.app.vault.getMarkdownFiles()) {
      const found: unknown = this.app.metadataCache.getFileCache(file)?.frontmatter?.[name];
      if ((typeof found === "string" || typeof found === "number") && String(found) === value && accept(file)) return file;
    }
    return null;
  }

  /** Finds or creates the author's page and returns the text of a wikilink to it. */
  private async authorLink(tweet: Tweet, notePath: string): Promise<string> {
    const { screen_name: handle } = tweet.author;
    const name = fileName(tweet.author.name, 60) || handle;
    const settings = this.settings();
    if (!settings.authorPages) return name;

    const profile = `https://x.com/${handle}`;
    let page = this.findByProperty("profile", profile);
    if (!page) {
      const folder = await this.ensureFolder(settings.authorFolder);
      const taken = this.findPath(normalizePath(`${folder}/${name}.md`));
      const properties = taken instanceof TFile ? this.app.metadataCache.getFileCache(taken)?.frontmatter : undefined;
      if (taken instanceof TFile && !properties?.profile) {
        // Your own note about this person: link to it and leave it as it is.
        page = taken;
      } else {
        const path = this.freePath(folder, taken ? `${name} (@${handle})` : name);
        page = await this.app.vault.create(path, renderAuthorPage(tweet));
      }
    }
    const target = this.app.metadataCache.fileToLinktext(page, notePath);
    return target === name ? name : `${target}|${name}`;
  }

  /** Finds a file or folder the way Windows and macOS do, where upper and lower case are the same. */
  private findPath(path: string): TAbstractFile | null {
    const lower = path.toLowerCase();
    return (
      this.app.vault.getAbstractFileByPath(path) ??
      this.app.vault.getAllLoadedFiles().find((file) => file.path.toLowerCase() === lower) ??
      null
    );
  }

  private async ensureFolder(input: string): Promise<string> {
    const folder = normalizePath(input.trim() || "/");
    if (folder !== "/" && !this.findPath(folder)) await this.app.vault.createFolder(folder);
    return folder;
  }

  private freePath(folder: string, name: string): string {
    for (let n = 1; ; n++) {
      const path = normalizePath(`${folder}/${name}${n > 1 ? ` ${n}` : ""}.md`);
      if (!this.findPath(path)) return path;
    }
  }
}
