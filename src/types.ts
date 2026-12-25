/** The parts of the FxTwitter v2 response that the plugin uses. */
export interface Facet {
  type: string;
  /** Offsets count Unicode code points, not UTF-16 units. */
  indices: [number, number];
  original?: string;
  replacement?: string;
  display?: string;
}

export interface Author {
  id: string;
  name: string;
  screen_name: string;
  description?: string | null;
}

export interface Media {
  type: string;
  url: string;
  altText?: string;
  thumbnail_url?: string | null;
  duration?: number;
}

export interface Poll {
  choices: { label: string; count: number; percentage: number }[];
  total_votes: number;
}

export interface ArticleBlock {
  text: string;
  type: string;
  entityRanges?: { key: number; offset: number; length: number }[];
  inlineStyleRanges?: { style: string; offset: number; length: number }[];
}

export interface ArticleEntity {
  type: string;
  data: {
    url?: string;
    markdown?: string;
    tweetId?: string;
    mediaItems?: { mediaId: string }[];
  };
}

export interface ArticleMedia {
  media_id: string;
  media_info?: { original_img_url?: string; media_url_https?: string };
}

export interface Article {
  title: string;
  preview_text?: string;
  cover_media?: ArticleMedia | null;
  media_entities?: ArticleMedia[] | null;
  content?: {
    blocks?: ArticleBlock[];
    entityMap?: { key: string; value: ArticleEntity }[];
  };
}

export interface Tweet {
  type: "status";
  id: string;
  url: string;
  text: string;
  raw_text?: { text: string; display_text_range?: [number, number]; facets?: Facet[] };
  created_timestamp: number;
  author: Author;
  media?: { all?: Media[] };
  quote?: Tweet | Tombstone | null;
  poll?: Poll | null;
  article?: Article | null;
  replies?: number;
  reposts?: number;
  likes?: number;
  views?: number | null;
  community_note?: { text: string } | null;
  replying_to?: { screen_name: string; status?: string | null; url?: string } | null;
}

/** Stands in for a tweet that was deleted, or that is private. */
export interface Tombstone {
  type: "tombstone";
}

/** What to include with a tweet, chosen each time in the dialog. */
export interface TweetOptions {
  images: boolean;
  thread: boolean;
  stats: boolean;
}

export interface LinkPreview {
  url: string;
  title: string;
  description: string;
  site: string;
  image: string | null;
}
