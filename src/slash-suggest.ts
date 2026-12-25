import { type App, type Editor, type EditorPosition, EditorSuggest, type EditorSuggestContext, type EditorSuggestTriggerInfo, type TFile } from "obsidian";
import { matchSlash } from "./insert.ts";
import { parseTweetId } from "./tweet-url.ts";

/** Offers to insert a tweet when you type /tweet in a note. */
export class SlashSuggest extends EditorSuggest<string> {
  private readonly onPick: (link: string, editor: Editor, file: TFile) => void;

  constructor(app: App, onPick: (link: string, editor: Editor, file: TFile) => void) {
    super(app);
    this.onPick = onPick;
  }

  onTrigger(cursor: EditorPosition, editor: Editor): EditorSuggestTriggerInfo | null {
    const match = matchSlash(editor.getLine(cursor.line).slice(0, cursor.ch));
    if (!match || (match.query && !parseTweetId(match.query))) return null;
    return { start: { line: cursor.line, ch: match.start }, end: cursor, query: match.query };
  }

  getSuggestions(context: EditorSuggestContext): string[] {
    return [context.query];
  }

  renderSuggestion(link: string, el: HTMLElement): void {
    el.createDiv({ text: "Insert tweet" });
    el.createEl("small", { cls: "tweet-reference-hint", text: link || "Press enter, or paste a link after /tweet" });
  }

  selectSuggestion(link: string): void {
    const { context } = this;
    if (!context) return;
    context.editor.replaceRange("", context.start, context.end);
    context.editor.setCursor(context.start);
    this.close();
    this.onPick(link, context.editor, context.file);
  }
}
