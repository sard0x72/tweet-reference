import { type Editor, getFrontMatterInfo, type MarkdownFileInfo, MarkdownView, Notice, Plugin, type TFile } from "obsidian";
import { TweetError } from "./api.ts";
import { swapLink } from "./insert.ts";
import { type SaveResult, TweetSaver } from "./saver.ts";
import { DEFAULT_SETTINGS, type Settings, TweetReferenceSettingTab } from "./settings.ts";
import { SlashSuggest } from "./slash-suggest.ts";
import { readClipboard, type TweetAction, TweetModal } from "./tweet-modal.ts";
import { parseTweetId } from "./tweet-url.ts";
import type { TweetOptions } from "./types.ts";

export default class TweetReferencePlugin extends Plugin {
  settings: Settings = { ...DEFAULT_SETTINGS };
  private saver!: TweetSaver;

  async onload(): Promise<void> {
    this.settings = { ...DEFAULT_SETTINGS, ...((await this.loadData()) as Partial<Settings> | null) };
    this.saver = new TweetSaver(this.app, () => this.settings);
    this.addSettingTab(new TweetReferenceSettingTab(this.app, this));

    const saveAction: TweetAction = { label: "Save as note", run: (link, options) => void this.saveTweet(link, options) };
    this.addRibbonIcon("quote", "Add tweet", () => {
      // Inserting needs a cursor, so it's offered only while a note is open for editing.
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      const file = view?.getMode() === "source" ? view.file : null;
      if (view && file) this.askAndInsert(view.editor, file, "", saveAction);
      else new TweetModal(this.app, "Save tweet", this.saveOptions(), [saveAction]).open();
    });
    this.addCommand({
      id: "insert",
      name: "Insert tweet here",
      editorCallback: (editor, context) => {
        if (context.file) this.askAndInsert(editor, context.file);
      },
    });
    this.registerEditorSuggest(
      new SlashSuggest(this.app, (link, editor, file) => this.askAndInsert(editor, file, link)),
    );
    this.addCommand({
      id: "save",
      name: "Save tweet",
      callback: () => new TweetModal(this.app, "Save tweet", this.saveOptions(), [saveAction]).open(),
    });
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
        const run: TweetAction["run"] = (link, options) => void this.saveAndLink(link, options, editor, context);
        new TweetModal(this.app, "Save tweet and link to it", this.saveOptions(), [{ label: "Save and link", run }]).open();
      },
    });
    this.registerObsidianProtocolHandler("tweet-reference", (params) => void this.saveTweet(params.url ?? ""));
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  private saveOptions(): TweetOptions {
    return { images: true, thread: this.settings.wholeThread, stats: this.settings.showStats };
  }

  private askAndInsert(editor: Editor, file: TFile, link = "", ...others: TweetAction[]): void {
    const insert: TweetAction = {
      label: "Insert here",
      run: (chosen, options) => {
        this.settings.insertOptions = { ...options };
        void this.saveSettings();
        void this.insertTweet(chosen, options, editor, file);
      },
    };
    new TweetModal(this.app, "Insert tweet", this.settings.insertOptions, [...others, insert], link).open();
  }

  /** Puts the link at the cursor right away, then swaps it for the tweet once that has downloaded. */
  private async insertTweet(input: string, options: TweetOptions, editor: Editor, file: TFile): Promise<void> {
    const id = parseTweetId(input);
    if (!id) return;
    const link = input.includes("/") ? input : `https://x.com/i/status/${id}`;

    // A note's properties have to stay at the very top.
    const bodyStart = getFrontMatterInfo(editor.getValue()).contentStart;
    const from = Math.max(editor.posToOffset(editor.getCursor("from")), bodyStart);
    const to = Math.max(editor.posToOffset(editor.getCursor("to")), bodyStart);
    editor.replaceRange(link, editor.offsetToPos(from), editor.offsetToPos(to));
    editor.setCursor(editor.offsetToPos(from + link.length));
    editor.focus();

    await this.report("Inserting tweet…", "Couldn't insert the tweet. See the developer console for details.", async () => {
      const result = await this.saver.insert(id, options, file, (markdown) => this.swapIn(markdown, link, from, editor, file));
      if (!result.placed) new Notice("The tweet wasn't inserted because its link is no longer in the note.");
      else if (result.failedImages) new Notice(`Tweet inserted. ${this.failedImages(result.failedImages)}`);
    });
  }

  private async swapIn(markdown: string, link: string, near: number, editor: Editor, file: TFile): Promise<boolean> {
    // You may have opened another note in this tab while the tweet was downloading.
    const isOpen = this.app.workspace
      .getLeavesOfType("markdown")
      .some(({ view }) => view instanceof MarkdownView && view.editor === editor && view.file === file);
    if (isOpen) {
      const change = swapLink(editor.getValue(), link, near, markdown);
      if (!change) return false;
      const wasAtLink = editor.posToOffset(editor.getCursor()) === change.end;
      editor.replaceRange(change.text, editor.offsetToPos(change.start), editor.offsetToPos(change.end));
      if (wasAtLink) editor.setCursor(editor.offsetToPos(change.cursor));
      return true;
    }
    let placed = false;
    await this.app.vault.process(file, (text) => {
      const change = swapLink(text, link, near, markdown);
      if (!change) return text;
      placed = true;
      return text.slice(0, change.start) + change.text + text.slice(change.end);
    });
    return placed;
  }

  private failedImages(count: number): string {
    return `${count === 1 ? "1 image" : `${count} images`} couldn't be downloaded and will load from the web.`;
  }

  /** Runs a job with a progress notice, and explains it if something goes wrong. */
  private async report<T>(progress: string, failure: string, job: () => Promise<T>): Promise<T | null> {
    const notice = new Notice(progress, 0);
    try {
      return await job();
    } catch (error) {
      if (!(error instanceof TweetError)) console.error("Tweet Reference:", error);
      new Notice(error instanceof TweetError ? error.message : failure);
      return null;
    } finally {
      notice.hide();
    }
  }

  private async saveTweet(link: string, options = this.saveOptions()): Promise<void> {
    const result = await this.save(link, options);
    if (result && (this.settings.openAfterSaving || result.existed)) {
      await this.app.workspace.getLeaf(false).openFile(result.file);
    }
  }

  private async saveAndLink(link: string, options: TweetOptions, editor: Editor, context: MarkdownView | MarkdownFileInfo): Promise<void> {
    const result = await this.save(link, options);
    if (result) editor.replaceSelection(this.app.fileManager.generateMarkdownLink(result.file, context.file?.path ?? ""));
  }

  private async save(link: string, options: TweetOptions): Promise<SaveResult | null> {
    const id = parseTweetId(link);
    if (!id) {
      new Notice("That isn't a tweet link. Copy the link to a tweet and try again.");
      return null;
    }
    return this.report("Saving tweet…", "Couldn't save the tweet to your vault. See the developer console for details.", async () => {
      const result = await this.saver.save(id, options);
      if (result.existed) new Notice("You already saved this tweet.");
      else new Notice(result.failedImages ? `Tweet saved. ${this.failedImages(result.failedImages)}` : "Tweet saved.");
      return result;
    });
  }
}
