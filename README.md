# Recipe Keeper

A Home Assistant sidebar cookbook with one Markdown file per recipe. You can edit the same files in Obsidian. Photos live beside the Markdown. Copy the folder to move the library. There is no database, cloud account or separate recipe service to run.

GitHub is a read-only public mirror. Development and write sync happen on Forgejo.

Read the [first-release spec](docs/spec.md), inspect [a sample recipe](examples/Lemon%20slice.md) or follow the [Home Assistant setup guide](recipe_keeper/DOCS.md).

## Home Assistant OS and GitHub

[![Add Recipe Keeper to the Home Assistant app store](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fpepperau-labs%2Frecipe-keeper.git)

Use **Settings → Apps → App store → ⋮ → Repositories** to add `https://github.com/pepperau-labs/recipe-keeper.git`. Supervisor clones this public repository anonymously. You can also download the [app ZIP](https://github.com/pepperau-labs/recipe-keeper/releases) via Local apps.

Follow the [setup guide](recipe_keeper/DOCS.md) for installation, migration and a dashboard card. The separate [example cookbook](https://github.com/pepperau-labs/recipes) is also a public mirror. Sync is off by default. Choose a private cookbook for personal recipes and photos.

For two-way development sync, use a dedicated recipe folder on Forgejo and a Git credential helper that already has write access. Run the following from the app directory. This can publish **all supported files** in that folder and propagate deletions. Without the URL the server stays local-only. Never point write sync at the read-only GitHub mirror.

```sh
FORGEJO_URL=https://git.int.pprbry.net/pepperau-labs/recipes.git npm run dev
```

The Git CLI must be installed for sync. If a helper is unavailable, the server also accepts `FORGEJO_USERNAME` and `FORGEJO_TOKEN` in its environment. Ignore the private Git cache under `.recipe-keeper/`. The optional Home Assistant MQTT sensors use Supervisor service discovery on Home Assistant OS.

## Run locally

Use Node.js 22.13 or later. With nvm installed, run these commands from the project root.

```sh
nvm use
cd recipe_keeper
npm ci --omit=optional
npm start
```

Open [Recipe Keeper](http://127.0.0.1:8099/). Development listens on loopback and has no authentication. Recipes live in the ignored `recipe_keeper/recipes` folder. Set `RECIPE_DIR` to use a different folder, such as a dedicated directory inside an Obsidian vault. Copy the sample into the folder for a quick start.

## What works in the scaffold

- Paste a public HTTPS link to retrieve Recipe JSON-LD or page text. Only the requested website and its redirects are contacted for this step. Login-only, script-rendered or blocked pages may need manual entry.
- Preview a PDF in the browser and extract selectable text. Clear Ingredients and Instructions headings can fill the draft. For longer PDFs choose up to five consecutive pages.
- Preview a photo or scanned PDF, then transcribe by hand or use a configured local Ollama vision model or OpenAI-compatible model. Original uploads stay in the browser until you choose an extraction option.
- Attach up to six photos, choose the cover and browse the saved gallery offline. Source scans are temporary unless you choose to keep them.
- Scale ingredients by target servings in cooking view, with presets and one-serving steps, or set the original serving count when a recipe has none. Grams scale to decimals, ranges scale both ends, and the editor previews any target serving count. Original files stay unchanged.
- Switch between light and dark mode from the header. The app follows your system theme by default and remembers your choice.
- Review, correct, save, search, read, edit and delete recipes. A second save of the same unchanged new draft is safe to retry. A changed file will block an outdated edit or delete.
- Plan meals on the **Food calendar** tab (Week menu or Month calendar), pick several recipes per day or quick-add to weekdays, and sync the week to a Home Assistant Local Calendar entity and 7 MQTT weekday sensors.
- Reopen the library or refresh to load changes made outside the app. Unsupported files are listed and left alone.

The spec also covers features still to build. These include a model selector across multiple configured models, Home Assistant AI Tasks and selective field-by-field merging of AI suggestions. Local Ollama and OpenAI-compatible extraction are implemented. OpenAI-compatible cloud calls are opt-in and use a one-time per-import consent preview; results return as a suggestion you choose to apply or dismiss. Live Home Assistant and model testing remain pilot work.

## Verify

From the app directory, run the API and file tests, then the Chromium smoke tests. The latter use a local web response fixture and generated documents. The tests create their own temporary recipe folders.

```sh
npm test
CHROMIUM=/usr/bin/chromium npm run test:ui
docker build -t recipe-keeper:local .
```

Set `CHROMIUM` to your Chromium executable if it lives elsewhere. The container expects Home Assistant Ingress and its mounted options file. Use the local Node command for development.

## Check the store package

From the repository root, run the manifest checks with Home Assistant Supervisor’s own configuration schemas. The container only needs a read-only copy of the committed files.

```sh
checkout=$(mktemp -d)
git archive HEAD | tar -x -C "$checkout"
docker run --rm --network none -v "$checkout:/repo:ro" --entrypoint python3 \
  ghcr.io/home-assistant/amd64-hassio-supervisor:2026.12.4 /repo/recipe_keeper/qa/store.py
```
