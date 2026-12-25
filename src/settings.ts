import { type App, PluginSettingTab, type SettingDefinitionItem } from "obsidian";
import { DEFAULT_API } from "./api.ts";
import type TweetReferencePlugin from "./main.ts";
import type { TweetOptions } from "./types.ts";

export interface Settings {
  noteFolder: string;
  openAfterSaving: boolean;
  wholeThread: boolean;
  showStats: boolean;
  saveImages: boolean;
  linkPreviews: boolean;
  notesHeading: boolean;
  tags: string;
  authorPages: boolean;
  authorFolder: string;
  apiBase: string;
  /** What you chose the last time you inserted a tweet into a note. */
  insertOptions: TweetOptions;
}

export const DEFAULT_SETTINGS: Settings = {
  noteFolder: "Tweets",
  openAfterSaving: true,
  wholeThread: true,
  showStats: false,
  saveImages: true,
  linkPreviews: true,
  notesHeading: true,
  tags: "tweet",
  authorPages: true,
  authorFolder: "Tweets/Authors",
  apiBase: DEFAULT_API,
  insertOptions: { images: true, thread: false, stats: false },
};

export class TweetReferenceSettingTab extends PluginSettingTab {
  private readonly tweetPlugin: TweetReferencePlugin;

  constructor(app: App, plugin: TweetReferencePlugin) {
    super(app, plugin);
    this.tweetPlugin = plugin;
  }

  getSettingDefinitions(): SettingDefinitionItem<keyof Settings>[] {
    return [
      {
        type: "group",
        heading: "Notes",
        items: [
          { name: "Folder", desc: "Where saved tweets go.", control: { type: "text", key: "noteFolder", placeholder: "Vault root" } },
          { name: "Tags", desc: "Added to every saved tweet. Separate tags with commas.", control: { type: "text", key: "tags" } },
          { name: "Add a notes heading", desc: "Leaves a place under the tweet for your own thoughts.", control: { type: "toggle", key: "notesHeading" } },
          { name: "Open after saving", control: { type: "toggle", key: "openAfterSaving" } },
        ],
      },
      {
        type: "group",
        heading: "Saved tweets",
        items: [
          { name: "Save whole threads", desc: "Turn off to save only the tweet you linked to.", control: { type: "toggle", key: "wholeThread" } },
          { name: "Include likes and views", desc: "Shows the numbers from the day you saved the tweet.", control: { type: "toggle", key: "showStats" } },
          { name: "Save images to vault", desc: "Uses your attachment folder. Turn off to load images from the web.", control: { type: "toggle", key: "saveImages" } },
          { name: "Preview links", desc: "Visits each linked website to get its title, summary and image.", control: { type: "toggle", key: "linkPreviews" } },
        ],
      },
      {
        type: "group",
        heading: "Authors",
        items: [
          { name: "Create author pages", desc: "One page per author, listing every tweet you saved from them.", control: { type: "toggle", key: "authorPages" } },
          {
            name: "Author folder",
            visible: () => this.tweetPlugin.settings.authorPages,
            control: { type: "text", key: "authorFolder", placeholder: "Vault root" },
          },
        ],
      },
      {
        type: "group",
        heading: "Advanced",
        items: [
          {
            name: "Tweet service",
            desc: "Address of the FxTwitter service that looks up tweets. Change it only if you host your own.",
            control: {
              type: "text",
              key: "apiBase",
              placeholder: DEFAULT_API,
              validate: (value) => (!value || /^https:\/\/[^\s/]+/.test(value) ? undefined : "Enter an address that starts with https://"),
            },
          },
        ],
      },
    ];
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    Object.assign(this.tweetPlugin.settings, { [key]: value });
    await this.tweetPlugin.saveSettings();
    if (key === "authorPages") this.update();
  }
}
