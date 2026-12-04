# Shopping List Frequency

An Obsidian plugin for grocery lists that learn what you buy most. Each item remembers how many shopping runs it has been bought in, and the list is sorted by that count.

## Features

- **To Buy**: today's list. Tick items as you pick them up, add a per-run note (e.g. "2 packs"), and drag to reorder.
- **Finish run**: counts ticked items as bought, removes them from To Buy and clears their run notes.
- **All Items**: everything you've ever added, sorted by how often you buy it. Add, rename, delete, edit the count, and keep a permanent note (e.g. preferred brand). Typing in the add box filters the list.
- **One-time items**: mark an item "Once" and it is deleted after you buy it instead of being kept for next time.
- **Undo** for list changes.
- **Sync-friendly**: lists are plain `.shopping` files with per-field timestamps. Edits made on several devices are merged, and conflict copies left by Nextcloud, rclone, Foldersync and similar tools are merged automatically.

## Usage

- Run the command **New shopping list**, use the ribbon icon, or right-click a folder and choose **New shopping list**.
- Run **New shopping list from the current note's checklist** to import an existing `- [ ]` checklist. Unticked items go to To Buy. A trailing `%%bought:N%%` sets the count.

## Installation

Once listed: Settings → Community plugins → Browse → search "Shopping List Frequency".

Manual: download `main.js`, `manifest.json` and `styles.css` from the latest release into `<vault>/.obsidian/plugins/shopping-list-frequency/` and enable the plugin.

## Development

```
npm install
npm run dev      # watch build
npm run build    # typecheck, lint, production build into dist/
npm test
```

Set `OBSIDIAN_PLUGIN_DIR` in `.env` (see `.env.example`) to copy builds into a vault's plugin folder. The folder name must match the manifest `id`: `shopping-list-frequency`.

## Releasing

```
npm version <x.y.z>     # bumps package.json, manifest.json, versions.json and commits
git push && git push --tags
```

Pushing the tag runs the release workflow, which publishes a GitHub release with `main.js`, `manifest.json` and `styles.css`.

## License

MIT
