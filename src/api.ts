import type { Tombstone, Tweet } from "./types.ts";

export const DEFAULT_API = "https://api.fxtwitter.com";

export type GetJson = (url: string) => Promise<{ status: number; json: unknown }>;

interface ThreadResponse {
  status?: Tweet | Tombstone | null;
  thread?: (Tweet | Tombstone)[] | null;
}

export interface FetchedTweet {
  tweet: Tweet;
  /** The author's whole thread in order, or just the tweet when there isn't one. */
  thread: Tweet[];
}

export class TweetError extends Error {}

export async function fetchTweet(id: string, base: string, getJson: GetJson): Promise<FetchedTweet> {
  let response: Awaited<ReturnType<GetJson>>;
  try {
    response = await getJson(`${base.replace(/\/+$/, "")}/2/thread/${id}`);
  } catch {
    throw new TweetError("Couldn't reach the tweet service. Check your connection and try again.");
  }
  if (response.status === 404) throw new TweetError("Tweet not found. It may be deleted or private.");
  if (response.status === 429) throw new TweetError("The tweet service is busy. Try again in a minute.");
  if (response.status !== 200) throw new TweetError(`The tweet service returned an error (${response.status}). Try again later.`);

  const body = response.json as ThreadResponse | null;
  const tweet = body?.status;
  if (!tweet || tweet.type !== "status" || !tweet.author) {
    throw new TweetError("This tweet isn't available. It may be deleted or private.");
  }
  const thread = (body.thread ?? []).filter(
    (item): item is Tweet => item.type === "status" && item.author?.id === tweet.author.id,
  );
  return { tweet, thread: thread.some((item) => item.id === tweet.id) ? thread : [tweet] };
}
