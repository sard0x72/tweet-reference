import { escapeInline, escapeMarkdown, fileName, guardLines, link, renderInline, safeUrl, tweetText } from "./text.ts";
import type { Mark, Replacement } from "./text.ts";
import { isTwitterUrl } from "./tweet-url.ts";
import type { Article, ArticleBlock, ArticleMedia, LinkPreview, Media, Tweet } from "./types.ts";

export interface RenderOptions {
  /** Wikilink target for the author's page. */
  authorLink: string;
  tags: string[];
  notesHeading: boolean;
  savedAt: Date;
  stats: boolean;
  /** Returns the Markdown that shows an image, or nothing to leave it out. */
  embed: (url: string, alt: string) => string;
  previews: ReadonlyMap<string, LinkPreview>;
}

type BodyOptions = Pick<RenderOptions, "embed" | "previews">;

const MAX_PREVIEWS = 3;

/** Links in a tweet that deserve a preview: other websites, not X itself. */
export function previewUrls(tweet: Tweet): string[] {
  if (tweet.article) return [];
  const urls = (tweet.raw_text?.facets ?? [])
    .filter((facet) => facet.type === "url")
    .map((facet) => safeUrl(facet.replacement))
    .filter((url): url is string => url !== null && !isTwitterUrl(url));
  return [...new Set(urls)].slice(0, MAX_PREVIEWS);
}

function quoted(tweet: Tweet): Tweet | null {
  return tweet.quote?.type === "status" ? tweet.quote : null;
}

/** Every tweet that appears in the note, quoted ones included. */
export function allTweets(tweets: Tweet[]): Tweet[] {
  return tweets.flatMap((tweet) => {
    const quote = quoted(tweet);
    return quote ? [tweet, quote] : [tweet];
  });
}

function imageUrl(media: Media): string | null {
  return media.type === "photo" ? media.url : (media.thumbnail_url ?? null);
}

function articleImage(media: ArticleMedia | null | undefined): string | null {
  return media?.media_info?.original_img_url ?? media?.media_info?.media_url_https ?? null;
}

/** Every image the note shows, each once, without link preview images. */
export function imageUrls(tweets: Tweet[]): string[] {
  const urls = allTweets(tweets).flatMap((tweet) => [
    ...(tweet.media?.all ?? []).map(imageUrl),
    articleImage(tweet.article?.cover_media),
  ]);
  for (const tweet of tweets) urls.push(...(tweet.article?.media_entities ?? []).map(articleImage));
  return [...new Set(urls.filter((url): url is string => !!url))];
}

export function noteName(tweet: Tweet): string {
  const author = fileName(tweet.author.name, 40) || tweet.author.screen_name;
  const excerpt = fileName(tweet.article?.title || tweet.text, 60) || tweet.id;
  return `${author} - ${excerpt}`;
}

function localDateTime(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function quote(text: string): string {
  return text
    .split("\n")
    .map((line) => (line ? `> ${line}` : ">"))
    .join("\n");
}

function videoLabel(media: Media): string {
  if (media.type === "gif") return "View GIF";
  const seconds = Math.round(media.duration ?? 0);
  return seconds > 0 ? `Watch video (${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")})` : "Watch video";
}

function renderPreview(preview: LinkPreview, options: BodyOptions): string {
  const parts = [`[!tweet-link] ${link(preview.title, preview.url)}`];
  const image = preview.image && options.embed(preview.image, preview.title);
  if (image) parts.push(image);
  if (preview.description) parts.push(guardLines(escapeInline(preview.description)));
  parts.push(escapeInline(preview.site));
  return quote(parts.join("\n\n").replace("\n\n", "\n"));
}

/** The parts of a tweet, one per paragraph, without its author line. */
function tweetBody(tweet: Tweet, options: BodyOptions): string[] {
  const parts: string[] = [];
  const text = tweetText(tweet);
  if (text) parts.push(text);

  if (tweet.article) {
    parts.push(`**${escapeInline(tweet.article.title)}**`);
    const cover = articleImage(tweet.article.cover_media);
    if (cover) parts.push(options.embed(cover, tweet.article.title));
  }
  for (const media of tweet.media?.all ?? []) {
    const image = imageUrl(media);
    if (image) parts.push(options.embed(image, media.altText ?? ""));
    if (media.type !== "photo") parts.push(link(videoLabel(media), tweet.url));
  }
  if (tweet.poll) {
    const choices = tweet.poll.choices.map((choice) => `- ${escapeInline(choice.label)}: ${choice.percentage}%`);
    parts.push([...choices, "", `${tweet.poll.total_votes.toLocaleString("en-US")} votes`].join("\n"));
  }
  for (const url of previewUrls(tweet)) {
    const preview = options.previews.get(url);
    if (preview) parts.push(renderPreview(preview, options));
  }
  if (tweet.community_note?.text) {
    parts.push(`**Community note:** ${escapeInline(tweet.community_note.text)}`);
  }
  return parts.filter(Boolean);
}

/** The tweet's numbers on the day it was saved, such as "324.5K likes". */
function stats(tweet: Tweet): string[] {
  const format = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
  const counts: [number | null | undefined, string, string][] = [
    [tweet.likes, "like", "likes"],
    [tweet.reposts, "repost", "reposts"],
    [tweet.replies, "reply", "replies"],
    [tweet.views, "view", "views"],
  ];
  return counts.flatMap(([count, one, many]) => (count ? [`${format.format(count)} ${count === 1 ? one : many}`] : []));
}

function footer(tweet: Tweet, withStats: boolean): string {
  return [dateLink(tweet), ...(withStats ? stats(tweet) : [])].join(" · ");
}

function profileLink(tweet: Tweet): string {
  return link(`@${tweet.author.screen_name}`, `https://x.com/${tweet.author.screen_name}`);
}

function renderQuote(tweet: Tweet, options: BodyOptions): string {
  const title = `[!tweet-quote] ${escapeInline(tweet.author.name)} ${profileLink(tweet)}`;
  return quote([title, [...tweetBody(tweet, options), dateLink(tweet)].join("\n\n")].join("\n"));
}

function dateLink(tweet: Tweet): string {
  const date = new Date(tweet.created_timestamp * 1000);
  return link(date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }), tweet.url);
}

function renderTweet(tweet: Tweet, index: number, total: number, options: RenderOptions): string {
  const title =
    index === 0
      ? `[!tweet] ${escapeInline(tweet.author.name)} ${profileLink(tweet)}`
      : `[!tweet|thread] ${link(`${tweet.author.name}, ${index + 1} of ${total}`, tweet.url)}`;
  const parts: string[] = [];
  const parent = tweet.replying_to;
  if (index === 0 && parent) {
    const url = parent.status ? `https://x.com/${parent.screen_name}/status/${parent.status}` : `https://x.com/${parent.screen_name}`;
    parts.push(`Replying to ${link(`@${parent.screen_name}`, url)}`);
  }
  parts.push(...tweetBody(tweet, options));
  const inner = quoted(tweet);
  if (inner) parts.push(renderQuote(inner, options));
  if (index === 0) parts.push(footer(tweet, options.stats));

  // The block ID lets you link to or embed this one tweet.
  const id = index === 0 ? "tweet" : `tweet-${index + 1}`;
  return `${quote([title, parts.join("\n\n")].join("\n"))}\n\n^${id}`;
}

/** Renders a tweet to sit inside a note you're writing. A thread reads as one continuous quote. */
export function renderInsert(tweets: Tweet[], options: Omit<RenderOptions, "tags" | "notesHeading" | "savedAt">, linkAuthor: boolean): string {
  const first = tweets[0];
  if (!first) throw new Error("Nothing to insert");
  const name = linkAuthor ? `[[${options.authorLink}]]` : escapeInline(first.author.name);
  const parts = tweets.flatMap((tweet) => {
    const inner = quoted(tweet);
    return [...tweetBody(tweet, options), ...(inner ? [renderQuote(inner, options)] : [])];
  });
  parts.push(footer(first, options.stats));
  return quote(`[!tweet|inline] ${name} ${profileLink(first)}\n${parts.join("\n\n")}`);
}

const BLOCK_PREFIX: Record<string, string> = {
  "header-one": "## ",
  "header-two": "### ",
  "header-three": "#### ",
  "unordered-list-item": "- ",
  "ordered-list-item": "1. ",
  blockquote: "> ",
};
const STYLE_SYNTAX: Record<string, string> = { bold: "**", italic: "*", strikethrough: "~~" };

export function renderArticle(article: Article, embed: RenderOptions["embed"]): string {
  const entities = new Map((article.content?.entityMap ?? []).map((entry) => [String(entry.key), entry.value]));
  const images = new Map((article.media_entities ?? []).map((media) => [media.media_id, articleImage(media)]));

  const atomic = (block: ArticleBlock): string => {
    const entity = entities.get(String(block.entityRanges?.[0]?.key));
    switch (entity?.type) {
      case "DIVIDER":
        return "---";
      case "TWEET":
        return link("View tweet", `https://x.com/i/status/${entity.data.tweetId ?? ""}`);
      case "MEDIA":
        return (entity.data.mediaItems ?? [])
          .map((item) => images.get(item.mediaId))
          .filter((url): url is string => !!url)
          .map((url) => embed(url, ""))
          .join("\n\n");
      case "MARKDOWN": {
        // Code samples arrive as fenced Markdown. Showing them as code keeps the content inert.
        const code = (entity.data.markdown ?? "").replace(/^\s*```.*\n?|\n?```\s*$/g, "").replace(/<%/g, "< %");
        const fence = "`".repeat(Math.max(3, ...(code.match(/`+/g) ?? []).map((run) => run.length + 1)));
        return code.trim() ? `${fence}\n${code}\n${fence}` : "";
      }
      default:
        return "";
    }
  };

  const textBlock = (block: ArticleBlock): string => {
    // Article offsets count UTF-16 units, unlike tweet offsets.
    const units = block.text.split("");
    const replacements: Replacement[] = [];
    for (const range of block.entityRanges ?? []) {
      const entity = entities.get(String(range.key));
      const end = range.offset + range.length;
      const label = block.text.slice(range.offset, end);
      if (entity?.type === "LINK") replacements.push({ start: range.offset, end, markdown: link(label, entity.data.url) });
    }
    const marks: Mark[] = (block.inlineStyleRanges ?? []).flatMap((range) => {
      const syntax = STYLE_SYNTAX[range.style.toLowerCase()];
      return syntax ? [{ start: range.offset, end: range.offset + range.length, syntax }] : [];
    });
    const text = guardLines(renderInline(units, replacements, marks));
    const prefix = BLOCK_PREFIX[block.type] ?? "";
    return text && prefix ? prefix + text.replace(/\n+/g, " ") : text;
  };

  let output = "";
  let previous = "";
  for (const block of article.content?.blocks ?? []) {
    const text = block.type === "atomic" ? atomic(block) : textBlock(block);
    if (!text) continue;
    const sameList = block.type.endsWith("list-item") && block.type === previous;
    output += `${output ? (sameList ? "\n" : "\n\n") : ""}${text}`;
    previous = block.type;
  }
  return output || escapeMarkdown(article.preview_text ?? "");
}

export function renderNote(tweets: Tweet[], options: RenderOptions): string {
  const first = tweets[0];
  if (!first) throw new Error("A note needs at least one tweet");

  // JSON strings are valid YAML, which keeps names with quotes or colons safe.
  const properties = [
    `author: ${JSON.stringify(`[[${options.authorLink}]]`)}`,
    `handle: ${JSON.stringify(first.author.screen_name)}`,
    `posted: ${localDateTime(new Date(first.created_timestamp * 1000))}`,
    `saved: ${localDateTime(options.savedAt)}`,
    `source: ${JSON.stringify(safeUrl(first.url) ?? "")}`,
    `tweet_id: ${JSON.stringify(first.id)}`,
  ];
  if (options.tags.length) properties.push("tags:", ...options.tags.map((tag) => `  - ${JSON.stringify(tag)}`));

  const sections = [
    `---\n${properties.join("\n")}\n---`,
    ...tweets.flatMap((tweet, index) => {
      const card = renderTweet(tweet, index, tweets.length, options);
      return tweet.article ? [card, renderArticle(tweet.article, options.embed)] : [card];
    }),
  ];
  if (options.notesHeading) sections.push("## Notes");
  return `${sections.filter(Boolean).join("\n\n")}\n`;
}

export function renderAuthorPage(tweet: Tweet): string {
  const { screen_name: handle, description } = tweet.author;
  const bio = description ? guardLines(escapeMarkdown(description)) : "";
  return `---
handle: ${JSON.stringify(handle)}
profile: ${JSON.stringify(`https://x.com/${handle}`)}
aliases:
  - ${JSON.stringify(`@${handle}`)}
---
${bio ? `\n${bio}\n` : ""}
\`\`\`base
filters:
  and:
    - note.handle == ${JSON.stringify(handle)}
    - file.hasProperty("tweet_id")
views:
  - type: table
    name: Saved tweets
    order:
      - file.name
      - posted
    sort:
      - property: posted
        direction: DESC
\`\`\`
`;
}
