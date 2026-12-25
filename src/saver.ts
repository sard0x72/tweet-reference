import { type App, normalizePath, requestUrl, type RequestUrlResponse, type TAbstractFile, TFile } from "obsidian";
import { DEFAULT_API, type FetchedTweet, fetchTweet } from "./api.ts";
import { allTweets, imageUrls, noteName, previewUrls, renderAuthorPage, renderInsert, renderNote } from "./markdown.ts";
import { isPublicUrl, parsePreview } from "./preview.ts";
import type { Settings } from "./settings.ts";
import { escapeInline, fileName, safeUrl } from "./text.ts";
import type { LinkPreview, Tweet, TweetOptions } from "./types.ts";

export interface SaveResult {
  file: TFile;
  existed: boolean;
  failedImages: number;
}

export interface InsertResult {
  /** False when the place for the tweet was gone by the time it was ready. */
  placed: boolean;
  failedImages: number;
}

/** Everything a tweet needs from the web, held in memory until it can be written. */
interface Downloads {
  urls: string[];
  images: Map<string, Image>;
  previews: Map<string, LinkPreview>;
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

  save(id: string, options: TweetOptions): Promise<SaveResult> {
    const running = this.running.get(id);
    if (running) return running;
    const job = this.run(id, options).finally(() => this.running.delete(id));
    this.running.set(id, job);
    return job;
  }

  private async run(id: string, options: TweetOptions): Promise<SaveResult> {
    const existing = this.findNote(id);
    if (existing) return { file: existing, existed: true, failedImages: 0 };

    const fetched = await this.fetch(id);
    const tweets = options.thread ? fetched.thread : [fetched.tweet];
    const first = tweets[0]!;

    // The link may point into the middle of a thread that is already saved.
    const saved = this.findNote(first.id);
    if (saved) return { file: saved, existed: true, failedImages: 0 };

    const downloads = await this.download(tweets, options);
    return this.queue(() => this.write(tweets, fetched.tweet, downloads, options));
  }

  /** Puts a tweet into a note that already exists. "place" adds the Markdown to it. */
  async insert(id: string, options: TweetOptions, note: TFile, place: (markdown: string) => Promise<boolean>): Promise<InsertResult> {
    const { tweet, thread } = await this.fetch(id);
    const tweets = options.thread ? thread : [tweet];
    const downloads = await this.download(tweets, options);
    return this.queue(async () => {
      const linkAuthor = this.settings().authorPages;
      let placed = false;
      await this.withImages(downloads, tweet.id, note.path, async (embed) => {
        const authorLink = await this.authorLink(tweet, note.path);
        placed = await place(renderInsert(tweets, { authorLink, embed, previews: downloads.previews, stats: options.stats }, linkAuthor));
        return placed;
      });
      return { placed, failedImages: this.countFailed(downloads) };
    });
  }

  private fetch(id: string): Promise<FetchedTweet> {
    return fetchTweet(id, this.settings().apiBase || DEFAULT_API, async (url) => {
      const response = await get(url);
      return { status: response.status, json: response.status === 200 ? (response.json as unknown) : null };
    });
  }

  private async download(tweets: Tweet[], options: TweetOptions): Promise<Downloads> {
    const settings = this.settings();
    const previews = settings.linkPreviews
      ? await mapLimited([...new Set(allTweets(tweets).flatMap(previewUrls))], loadPreview)
      : new Map<string, LinkPreview>();
    const previewImages = [...previews.values()].flatMap((preview) => (preview.image ? [preview.image] : []));
    const urls = options.images ? [...new Set([...imageUrls(tweets), ...previewImages])] : [];
    const images = settings.saveImages ? await mapLimited(urls, downloadImage) : new Map<string, Image>();

    return { urls, images, previews };
  }

  private countFailed({ urls, images }: Downloads): number {
    return this.settings().saveImages ? urls.length - images.size : 0;
  }

  /** Writes to the vault one tweet at a time: two by the same new author must share one author page. */
  private queue<T>(job: () => Promise<T>): Promise<T> {
    const result = this.writing.then(job);
    this.writing = result.catch(() => undefined);
    return result;
  }

  private async write(tweets: Tweet[], requested: Tweet, downloads: Downloads, options: TweetOptions): Promise<SaveResult> {
    const settings = this.settings();
    const first = tweets[0]!;
    const saved = this.findNote(first.id);
    if (saved) return { file: saved, existed: true, failedImages: 0 };

    const folder = await this.ensureFolder(settings.noteFolder);
    const path = this.freePath(folder, noteName(first));
    let file: TFile | null = null;
    await this.withImages(downloads, first.id, path, async (embed) => {
      const content = renderNote(tweets, {
        authorLink: await this.authorLink(first, path),
        tags: settings.tags.split(",").map((tag) => tag.trim().replace(/^#/, "").replace(/\s+/g, "-")).filter(Boolean),
        notesHeading: settings.notesHeading,
        savedAt: new Date(),
        previews: downloads.previews,
        stats: options.stats,
        embed,
      });
      file = await this.app.vault.create(path, content);
      return true;
    });
    if (!file) throw new Error("The note wasn't created");
    for (const tweet of [first, requested]) this.recent.set(tweet.id, file);
    return { file, existed: false, failedImages: this.countFailed(downloads) };
  }

  /** Adds the images to the vault for a job that uses them, and removes them again if it doesn't succeed. */
  private async withImages(
    { urls, images }: Downloads,
    tweetId: string,
    notePath: string,
    job: (embed: (url: string, alt: string) => string) => Promise<boolean>,
  ): Promise<void> {
    const files = new Map<string, TFile>();
    let used = false;
    try {
      let count = 0;
      for (const url of urls) {
        const image = images.get(url);
        if (!image) continue;
        const target = await this.app.fileManager.getAvailablePathForAttachment(`tweet-${tweetId}-${++count}.${image.extension}`, notePath);
        files.set(url, await this.app.vault.createBinary(target, image.data));
      }
      used = await job((url, alt) => (urls.includes(url) ? this.embed(files.get(url), url, alt, notePath) : ""));
    } finally {
      if (!used) for (const file of files.values()) await this.app.fileManager.trashFile(file);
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
