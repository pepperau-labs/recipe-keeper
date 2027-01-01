# Recipe Keeper

A Home Assistant sidebar cookbook with one Markdown file per recipe. You can edit the same files in Obsidian. Photos live beside the Markdown. Copy the folder to move the library. There is no database, cloud account or separate recipe service to run.

Read the [first-release spec](docs/spec.md), inspect [a sample recipe](examples/Lemon%20slice.md) or follow the [Home Assistant setup guide](recipe_keeper/DOCS.md).

## Home Assistant OS and Forgejo

Install the [private app ZIP](https://git.int.pprbry.net/pepperau-labs/recipe-keeper/releases) via Local apps. Follow the [setup guide](recipe_keeper/DOCS.md) for credentials, sync behaviour, recovery and a dashboard card. The [separate recipes repository](https://git.int.pprbry.net/pepperau-labs/recipes) holds the cookbook. The app code and container image never include the working library.

For two-way development sync, use a dedicated recipe folder and a Git credential helper that already has write access. Run the following from the app directory. This can publish **all supported files** in that folder and propagate deletions. Without the URL the server stays local-only.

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
- Preview a photo or scanned PDF, then transcribe by hand or use a configured local Ollama vision model. Original documents stay in the browser. Choosing local AI sends extracted text and rendered images to the configured server via the app.
- Attach up to six photos, choose the cover and browse the saved gallery offline. Source scans are temporary unless you choose to keep them.
- Set the original serving count or leave it blank to scale by batch. Preview the doubled amounts in the editor. In cooking view adjust the target, halve, double or reset without modifying the file.
- Review, correct, save, search, read, edit and delete recipes. A second save of the same unchanged new draft is safe to retry. A changed file will block an outdated edit or delete.
- Reopen the library or refresh to load changes made outside the app. Unsupported files are listed and left alone.

The spec also covers features still to build. These include a model selector, Home Assistant AI Tasks, hosted providers with one-time approval, uncertainty markers and selective merging of AI suggestions. No cloud AI call is implemented. Live Home Assistant and model testing remain pilot work.

## Verify

From the app directory, run the API and file tests, then the Chromium smoke tests. The latter use a local web response fixture and generated documents. The tests create their own temporary recipe folders.

```sh
npm test
CHROMIUM=/usr/bin/chromium npm run test:ui
docker build -t recipe-keeper:local .
```

Set `CHROMIUM` to your Chromium executable if it lives elsewhere. The container expects Home Assistant Ingress and its mounted options file. Use the local Node command for development.
