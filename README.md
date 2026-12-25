# Tweet Reference

Save tweets in Obsidian as clean Markdown notes that you can search, link and quote in your own writing. No API key or X account needed.

- **Whole threads.** A link to any tweet in a thread saves the full thread in one note.
- **Images in your vault.** Photos are downloaded, so your notes don't depend on X keeping them online. Videos are saved as a still image with a link.
- **Quoted tweets, polls, articles and link previews** are included.
- **A page for every author.** It lists everything you saved from them.
- **No duplicates.** Saving the same tweet again opens the note you already have.

## Save a tweet

Copy the link to a tweet, then do one of these:

- Select the quote icon in the ribbon, or run **Save tweet**.
- Run **Save tweet from clipboard** to skip the dialog. It works well with a hotkey.
- While writing, run **Save tweet and link to it here** to save the tweet and add a link at your cursor.

### Save from your browser

Create a bookmark with this as its address. Select it while you have a tweet open, and the tweet is saved to Obsidian.

```
javascript:location.href='obsidian://tweet-reference?url='+encodeURIComponent(location.href)
```

## Quote a tweet in your writing

Every tweet has its own block ID: `^tweet` for the first and `^tweet-2`, `^tweet-3` and so on for the rest of a thread. To show just one idea from a thread:

```
![[Naval - How to Get Rich (without getting lucky)#^tweet-3]]
```

## What a note contains

Each note has these properties, which you can search and use in Bases: `author`, `handle`, `posted`, `saved`, `source`, `tweet_id` and `tags`.

The notes are plain Markdown. If you remove the plugin, they stay readable, and tweets show as standard callouts.

## Network use and privacy

The plugin connects to the internet only when you save a tweet:

| Service | Why | What it receives |
| --- | --- | --- |
| [FxTwitter](https://github.com/FxEmbed/FxEmbed) (`api.fxtwitter.com`) | Looks up the tweet | The tweet's ID |
| X's image server (`pbs.twimg.com`) | Downloads images | The image address |
| Websites linked in the tweet | Gets the title, summary and image for link previews | A normal page request |

As with any request, these services can see your IP address. You can turn off image downloads and link previews in the settings. The plugin has no telemetry or ads.

FxTwitter is an independent service. If it's unavailable, you can't save new tweets until it returns, but the notes you already saved aren't affected. If you host your own FxTwitter, you can enter its address in the settings.

Private and deleted tweets can't be saved. This project isn't affiliated with X.

## Install

Requires Obsidian 1.13 or later.

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/sard0x72/tweet-reference/releases/latest).
2. Put them in a folder named `tweet-reference` inside your vault's `.obsidian/plugins` folder.
3. Restart Obsidian, then turn on **Tweet Reference** in **Settings → Community plugins**.

## Development

```
npm install
npm run dev     # rebuild on change
npm test
npm run lint
npm run build
```

To release, update the version in `manifest.json` and `package.json`, then push a tag with the same number. GitHub Actions builds and publishes the release.

## License

[MIT](LICENSE)
