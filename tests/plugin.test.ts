import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchTweet, TweetError } from "../src/api.ts";
import { imageUrls, noteName, previewUrls, renderArticle, renderAuthorPage, renderInsert, renderNote } from "../src/markdown.ts";
import { matchSlash, swapLink } from "../src/insert.ts";
import { isPublicUrl } from "../src/preview.ts";
import { fileName, safeUrl, tweetText } from "../src/text.ts";
import { parseTweetId } from "../src/tweet-url.ts";
import type { Facet, Tweet } from "../src/types.ts";

const render = (tweets: Tweet[], extra = {}): string =>
  renderNote(tweets, {
    authorLink: "Someone",
    tags: ["tweet"],
    notesHeading: true,
    stats: false,
    savedAt: new Date(0),
    embed: (url, alt) => `![${alt}](${url})`,
    previews: new Map(),
    ...extra,
  });
const make = (text: string, extra: Partial<Tweet> = {}): Tweet => ({
  type: "status",
  id: "123",
  url: "https://x.com/a/status/123",
  text,
  raw_text: { text, facets: [] },
  created_timestamp: 1_600_000_000,
  author: { id: "1", name: "A", screen_name: "a" },
  ...extra,
});

test("reads tweet IDs from links people paste", () => {
  for (const link of [
    "https://x.com/naval/status/1002103360646823936",
    "https://twitter.com/naval/status/1002103360646823936?s=20&t=abc",
    "https://mobile.twitter.com/naval/statuses/1002103360646823936/photo/1",
    " x.com/i/web/status/1002103360646823936 ",
    "1002103360646823936",
  ]) assert.equal(parseTweetId(link), "1002103360646823936", link);
  for (const link of ["", "hello", "https://x.com/naval", "https://evil.com/x.com/a/status/123", "https://x.com.evil.com/a/status/123"])
    assert.equal(parseTweetId(link), null, link);
});

/** Builds a facet the way the service does, with offsets in code points. */
const at = (text: string, original: string, extra: Partial<Facet>): Facet => {
  const start = Array.from(text.slice(0, text.indexOf(original))).length;
  return { type: "url", indices: [start, start + Array.from(original).length], original, ...extra };
};

test("places links correctly after emoji", () => {
  const text = "📣 New post 📖\nhttps://t.co/abc https://t.co/img";
  const facets = [
    at(text, "https://t.co/abc", { replacement: "https://example.com/a_b", display: "example.com/a_b" }),
    at(text, "https://t.co/img", { type: "media" }),
  ];
  assert.equal(tweetText(make(text, { raw_text: { text, facets } })), "📣 New post 📖\n[example.com/a_b](https://example.com/a_b)");
});

test("keeps every word of a long post that has images", () => {
  // The service gives this image the offset it has in the shortened post.
  const text = "One two three four five six seven eight nine ten";
  const facets: Facet[] = [{ type: "media", indices: [8, 24], original: "https://t.co/img" }];
  assert.equal(tweetText(make(text, { raw_text: { text, facets } })), text);
});

test("renders threads with a block ID per tweet", () => {
  const video = { type: "video", url: "https://v.example.com/a.mp4", thumbnail_url: "https://v.example.com/a.jpg", duration: 11.09 };
  const thread = [1, 2, 3, 4, 5, 6].map((n) => make(`Part ${n}`, { id: String(n), media: n === 1 ? { all: [video] } : {} }));
  const note = render(thread);
  assert.match(note, /^\^tweet$/m);
  assert.match(note, /^\^tweet-6$/m);
  assert.match(note, /^> \[!tweet\|thread\] \[A, 3 of 6\]/m);
  assert.match(note, /Watch video \(0:11\)/);
  assert.deepEqual(imageUrls(thread), ["https://v.example.com/a.jpg"]);
});

test("nests quoted tweets and renders articles", () => {
  const quote = make("Inner", { id: "9", author: { id: "2", name: "Bee", screen_name: "bee" } });
  assert.match(render([make("Outer", { quote })]), /^> > \[!tweet-quote\] Bee/m);
  const markdown = renderArticle(
    {
      title: "Title",
      media_entities: [{ media_id: "7", media_info: { original_img_url: "https://i.example.com/7.jpg" } }],
      content: {
        blocks: [
          { type: "header-two", text: "Heading" },
          // The emoji takes two UTF-16 units, which is how article offsets count.
          { type: "unordered-list-item", text: "🙂 bold", inlineStyleRanges: [{ style: "Bold", offset: 3, length: 4 }] },
          { type: "unordered-list-item", text: "the shop", entityRanges: [{ key: 4, offset: 4, length: 4 }] },
          { type: "atomic", text: " ", entityRanges: [{ key: 5, offset: 0, length: 1 }] },
        ],
        entityMap: [
          { key: "4", value: { type: "LINK", data: { url: "https://shop.example.com/" } } },
          { key: "5", value: { type: "MEDIA", data: { mediaItems: [{ mediaId: "7" }] } } },
        ],
      },
    },
    (url) => `![](${url})`,
  );
  assert.equal(markdown, "### Heading\n\n- 🙂 **bold**\n- the [shop](https://shop.example.com/)\n\n![](https://i.example.com/7.jpg)");
});

test("neutralizes hostile text", () => {
  const evil = "<%* app.vault.delete() %> <script>x</script> [[link]] ![i](u) `= this` $x$ #tag\n# heading\n> quote\n---\n%%hidden%% ==hi==";
  const tweet = make(evil, { author: { id: "1", name: 'E"vil <%x%>\n---', screen_name: "a", description: evil } });
  for (const note of [render([tweet]), renderAuthorPage(tweet), noteName(tweet)]) {
    assert.ok(!note.includes("<%"));
    assert.ok(!note.includes("<script"));
    assert.ok(!/(^|[^\\])\[\[link/.test(note));
    assert.ok(!note.includes("%%"));
  }
  assert.match(render([tweet]), /^> \\\\?# heading$/m);
  assert.equal(safeUrl("javascript:alert(1)"), null);
  assert.equal(safeUrl("https://a.com/x)<%y%>"), "https://a.com/x%29%3C%y%%3E");
});

test("applies bold across lines and decodes entities once", () => {
  const text = "a &amp; b bold\nmore end";
  const tweet = make(text, { raw_text: { text, facets: [{ type: "bold", indices: [10, 19] }] } });
  assert.equal(tweetText(tweet), "a & b **bold**\n**more** end");
});

test("shows polls and skips previews for X links", () => {
  const facet = (replacement: string) => ({ type: "url", indices: [0, 1] as [number, number], replacement });
  const tweet = make("x", {
    raw_text: { text: "x", facets: [facet("https://x.com/a"), facet("https://example.com/a"), facet("https://example.com/a")] },
    poll: { total_votes: 1200, choices: [{ label: "Yes", count: 900, percentage: 75 }] },
  });
  assert.deepEqual(previewUrls(tweet), ["https://example.com/a"]);
  assert.match(render([tweet]), /> - Yes: 75%\n>\n> 1,200 votes/);
});

test("makes safe file names", () => {
  assert.equal(fileName('a/b:c*?"<>|#^[]  d. ', 60), "a b c d");
  assert.ok(Array.from(fileName("word ".repeat(50), 60)).length <= 60);
  assert.equal(fileName("🙂".repeat(70), 60), "🙂".repeat(60));
});

test("only previews public websites", () => {
  assert.ok(isPublicUrl("https://nextjs.org/13-2"));
  for (const url of ["http://localhost:3000", "http://192.168.1.1/", "http://[::1]/", "http://2130706433/", "http://nas.local", "file:///c:/x"])
    assert.equal(isPublicUrl(url), false, url);
});

test("explains failures", async () => {
  const reply = (status: number, json: unknown = null) => async () => ({ status, json });
  await assert.rejects(fetchTweet("1", "https://a", reply(404)), /not found/i);
  await assert.rejects(fetchTweet("1", "https://a", reply(500)), TweetError);
  await assert.rejects(fetchTweet("1", "https://a", reply(200, { status: { type: "tombstone" } })), /isn't available/);
  await assert.rejects(fetchTweet("1", "https://a", async () => Promise.reject(new Error("offline"))), /connection/);
});

test("renders a tweet to sit inside another note", () => {
  const options = { authorLink: "People/Naval|Naval", embed: () => "", previews: new Map(), stats: false };
  const tweet = make("One idea", { replying_to: { screen_name: "a", status: "1" } });
  const text = renderInsert([tweet], options, true);
  assert.match(text, /^> \[!tweet\|inline\] \[\[People\/Naval\|Naval\]\] \[@a\]/);
  assert.ok(text.split("\n").every((line) => line.startsWith(">")));
  assert.doesNotMatch(text, /Replying to|\^tweet|^---/m);
  assert.match(renderInsert([tweet], options, false), /^> \[!tweet\|inline\] A \[@a\]/);
});

test("swaps a link for a tweet without disturbing the text around it", () => {
  const swap = (note: string, near = 0): string | null => {
    const change = swapLink(note, "LINK", near, "> T");
    return change && note.slice(0, change.start) + change.text + note.slice(change.end);
  };
  assert.equal(swap("LINK"), "> T\n\n");
  assert.equal(swap("before LINK after"), "before \n\n> T\n\n after");
  assert.equal(swap("a\n\nLINK\n\nb"), "a\n\n> T\n\nb");
  assert.equal(swap("a\nLINK\nb"), "a\n\n> T\n\nb");
  assert.equal(swap("LINK\n\nmore\n\nLINK", 12), "LINK\n\nmore\n\n> T\n\n");
  assert.equal(swap("the link was deleted"), null);
  // Typing continues after a blank line, whatever already follows the link.
  for (const note of ["a\n\nLINK", "LINK\n", "LINK\n\nb", "LINK b"]) {
    const change = swapLink(note, "LINK", 0, "> T")!;
    const result = note.slice(0, change.start) + change.text + note.slice(change.end);
    assert.ok(result.slice(0, change.cursor).endsWith("> T\n\n"), JSON.stringify(note));
  }
});

test("recognizes the slash command", () => {
  assert.deepEqual(matchSlash("As Naval says /tweet"), { start: 14, query: "" });
  assert.deepEqual(matchSlash("/tweet https://x.com/a/status/12"), { start: 0, query: "https://x.com/a/status/12" });
  assert.ok(matchSlash("/tw"));
  for (const text of ["/t", "a/tweet", "/tweets", "https://x.com/tweet", "/tweet a b"]) assert.equal(matchSlash(text), null, text);
});

test("inserts a thread as one quote, with stats only when asked", () => {
  const thread = [
    make("First", { likes: 324514, reposts: 1, replies: 0, views: null, media: { all: [{ type: "photo", url: "https://i.example.com/a.jpg" }] } }),
    make("Second", { id: "124", likes: 5 }),
  ];
  const options = { authorLink: "A", embed: () => "", previews: new Map(), stats: true };
  const text = renderInsert(thread, options, true);
  assert.equal(text.match(/\[!tweet/g)?.length, 1);
  assert.match(text, /^> First\n>\n> Second\n>\n> \[September 1\d, 2020\]\([^)]+\) · 324\.5K likes · 1 repost$/m);
  assert.doesNotMatch(renderInsert(thread, { ...options, stats: false }, true), /likes/);
  assert.match(render(thread, { stats: true }), /324\.5K likes/);
});
