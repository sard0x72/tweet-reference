import { type Editor, type MarkdownFileInfo, type MarkdownView, Notice, Plugin } from "obsidian";
import { TweetError } from "./api.ts";
import { readClipboard, SaveModal } from "./save-modal.ts";
import { type SaveResult, TweetSaver } from "./saver.ts";
import { DEFAULT_SETTINGS, type Settings, TweetReferenceSettingTab } from "./settings.ts";
import { parseTweetId } from "./tweet-url.ts";

export default class TweetReferencePlugin extends Plugin {
  settings: Settings = { ...DEFAULT_SETTINGS };
  private saver!: TweetSaver;

  async onload(): Promise<void> {
    this.settings = { ...DEFAULT_SETTINGS, ...((await this.loadData()) as Partial<Settings> | null) };
    this.saver = new TweetSaver(this.app, () => this.settings);
    this.addSettingTab(new TweetReferenceSettingTab(this.app, this));

    const openModal = (): void => new SaveModal(this.app, (link) => void this.saveTweet(link)).open();
    this.addRibbonIcon("quote", "Save tweet", openModal);
    this.addCommand({ id: "save", name: "Save tweet", callback: openModal });
    this.addCommand({
      id: "save-from-clipboard",
      name: "Save tweet from clipboard",
      callback: async () => {
        await this.saveTweet(await readClipboard());
      },
    });
    this.addCommand({
      id: "save-and-link",
      name: "Save tweet and link to it here",
      editorCallback: (editor, context) => {
        new SaveModal(this.app, (link) => void this.saveAndLink(link, editor, context)).open();
      },
    });
    this.registerObsidianProtocolHandler("tweet-reference", (params) => void this.saveTweet(params.url ?? ""));
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  private async saveTweet(link: string): Promise<void> {
    const result = await this.save(link);
    if (result && (this.settings.openAfterSaving || result.existed)) {
      await this.app.workspace.getLeaf(false).openFile(result.file);
    }
  }

  private async saveAndLink(link: string, editor: Editor, context: MarkdownView | MarkdownFileInfo): Promise<void> {
    const result = await this.save(link);
    if (result) editor.replaceSelection(this.app.fileManager.generateMarkdownLink(result.file, context.file?.path ?? ""));
  }

  private async save(link: string): Promise<SaveResult | null> {
    const id = parseTweetId(link);
    if (!id) {
      new Notice("That isn't a tweet link. Copy the link to a tweet and try again.");
      return null;
    }
    const progress = new Notice("Saving tweet…", 0);
    try {
      const result = await this.saver.save(id);
      if (result.existed) new Notice("You already saved this tweet.");
      else if (result.failedImages) {
        new Notice(`Tweet saved. ${result.failedImages === 1 ? "1 image" : `${result.failedImages} images`} couldn't be downloaded and will load from the web.`);
      } else new Notice("Tweet saved.");
      return result;
    } catch (error) {
      if (!(error instanceof TweetError)) console.error("Tweet Reference:", error);
      new Notice(error instanceof TweetError ? error.message : "Couldn't save the tweet to your vault. See the developer console for details.");
      return null;
    } finally {
      progress.hide();
    }
  }
}
