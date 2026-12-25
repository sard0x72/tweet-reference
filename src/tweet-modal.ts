import { type App, Modal, Setting, type TextComponent } from "obsidian";
import { parseTweetId } from "./tweet-url.ts";
import type { TweetOptions } from "./types.ts";

export interface TweetAction {
  label: string;
  run: (link: string, options: TweetOptions) => void;
}

const SWITCHES: { key: keyof TweetOptions; name: string }[] = [
  { key: "images", name: "Images" },
  { key: "thread", name: "Whole thread" },
  { key: "stats", name: "Likes and views" },
];

/** Asks for a tweet link and what to include. The last action is the main one, and Enter runs it. */
export class TweetModal extends Modal {
  private readonly heading: string;
  private readonly options: TweetOptions;
  private readonly actions: TweetAction[];
  private link: string;

  constructor(app: App, heading: string, options: TweetOptions, actions: TweetAction[], link = "") {
    super(app);
    this.heading = heading;
    this.options = { ...options };
    this.actions = actions;
    this.link = link;
  }

  onOpen(): void {
    this.setTitle(this.heading);
    this.modalEl.addClass("tweet-reference-modal");

    let field: TextComponent | undefined;
    new Setting(this.contentEl).setClass("tweet-reference-link").addText((text) => {
      field = text;
      text.setPlaceholder("Paste a tweet link").setValue(this.link);
      text.onChange((typed) => {
        this.link = typed;
        error.setText("");
      });
      text.inputEl.setAttribute("aria-label", "Tweet link");
      text.inputEl.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && !event.isComposing) {
          event.preventDefault();
          submit(this.actions[this.actions.length - 1]);
        }
      });
    });
    const error = this.contentEl.createDiv({ cls: "tweet-reference-error", attr: { "aria-live": "polite" } });

    for (const { key, name } of SWITCHES) {
      new Setting(this.contentEl).setName(name).addToggle((toggle) => {
        toggle.setValue(this.options[key]).onChange((on) => {
          this.options[key] = on;
        });
        toggle.toggleEl.setAttribute("aria-label", name);
      });
    }

    const submit = (action: TweetAction | undefined): void => {
      if (!parseTweetId(this.link)) {
        error.setText("That isn't a link to a tweet.");
        field?.inputEl.focus();
        return;
      }
      this.close();
      action?.run(this.link.trim(), this.options);
    };
    const buttons = new Setting(this.contentEl).setClass("tweet-reference-buttons");
    this.actions.forEach((action, index) => {
      buttons.addButton((button) => {
        button.setButtonText(action.label).onClick(() => submit(action));
        if (index === this.actions.length - 1) button.setCta();
      });
    });

    field?.inputEl.focus();
    if (!this.link) void this.fillFromClipboard(field);
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private async fillFromClipboard(field: TextComponent | undefined): Promise<void> {
    const copied = await readClipboard();
    if (this.link || !parseTweetId(copied) || !copied.includes("/")) return;
    this.link = copied.trim();
    field?.setValue(this.link);
    field?.inputEl.select();
  }
}

export async function readClipboard(): Promise<string> {
  try {
    return await navigator.clipboard.readText();
  } catch {
    return "";
  }
}
