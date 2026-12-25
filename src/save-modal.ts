import { type App, Modal, Setting } from "obsidian";
import { parseTweetId } from "./tweet-url.ts";

export class SaveModal extends Modal {
  private readonly onSave: (link: string) => void;

  constructor(app: App, onSave: (link: string) => void) {
    super(app);
    this.onSave = onSave;
  }

  onOpen(): void {
    this.setTitle("Save tweet");
    this.modalEl.addClass("tweet-reference-modal");

    let value = "";
    const error = this.contentEl.createDiv({ cls: "tweet-reference-error", attr: { "aria-live": "polite" } });
    const submit = (): void => {
      if (!parseTweetId(value)) {
        error.setText("Paste a link to a tweet, such as https://x.com/naval/status/1002103360646823936");
        return;
      }
      this.close();
      this.onSave(value);
    };

    const setting = new Setting(this.contentEl).addText((text) => {
      text.setPlaceholder("Paste a tweet link").onChange((input) => {
        value = input;
        error.setText("");
      });
      text.inputEl.setAttribute("aria-label", "Tweet link");
      text.inputEl.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && !event.isComposing) {
          event.preventDefault();
          submit();
        }
      });
      text.inputEl.focus();
      void readClipboard().then((copied) => {
        if (!value && parseTweetId(copied) && copied.includes("/")) {
          value = copied.trim();
          text.setValue(value);
          text.inputEl.select();
        }
      });
    });
    setting.addButton((button) => button.setButtonText("Save").setCta().onClick(submit));
    this.contentEl.append(error);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export async function readClipboard(): Promise<string> {
  try {
    return await navigator.clipboard.readText();
  } catch {
    return "";
  }
}
