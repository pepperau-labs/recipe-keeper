# Recipe Keeper setup

## Install as a local Home Assistant app

On a Home Assistant installation that supports apps, place the `recipe_keeper` folder under the local apps directory. Include the Dockerfile, config, package manifests, public and src directories. Leave out node_modules and personal recipes. Follow the [local app tutorial](https://developers.home-assistant.io/docs/apps/tutorial/) to refresh the app store, install Recipe Keeper, start it and enable **Show in sidebar**.

The app expects Home Assistant Ingress on port 8099 and publishes no host port. Anyone with access to this app can change the same recipes. It does not request Home Assistant Core API privileges.

## Use your files

The cookbook lives in the `recipes` subdirectory of this app’s public configuration folder, mounted inside the container at `/config/recipes`. This is the app’s own folder. See [Home Assistant folder mapping](https://developers.home-assistant.io/docs/apps/configuration/).

Each UTF-8 `.md` file has a title, optional HTTPS source, optional serving count and photos, ingredient bullets, numbered steps and optional notes. Keep the headings in this order and one ingredient or step per line.

```markdown
# Lemon water

Source: https://example.org/lemon-water

Servings: 4

## Ingredients

- 1 lemon
- 1 jug of water

## Instructions

1. Slice the lemon.
2. Add the slices to the water.

## Notes

Serve chilled.
```

Refresh to see file edits. Keep one recipe per file, under 512 KiB. Subfolders, hidden files and symbolic links are ignored. Files with other layouts are skipped. The editor rewrites supported files in the layout above. Copy the folder before bulk changes. Deleting a recipe in the UI removes its file.

## Scale a recipe

Enter the original number of servings as a positive whole number up to 1,000. Leave it blank to use batches. Enter one ingredient per line with the amount first. For example, `1 1/2 cups flour`, `½ tsp salt`, `250g sugar` and `2–3 lemons` all scale. Expand the 2× preview before saving to see what changes.

Use the portion controls on a saved recipe to select a target. Tap **1×** to reset. This changes only the leading amount or range in each ingredient. Keep separate quantities on separate lines. Check instructions, equipment, times and any unchanged lines yourself. Edits always start with the original recipe.

## Save photos

Choose **Add photos** in the editor. You can also use an imported photo or rendered page, or choose **Add website photo** when the source offers one. Select **Set cover** to move a photo to the front. Up to six photos are saved locally as JPEGs beside the recipe. The browser resizes uploads to a maximum long edge of 1,800 pixels and the server accepts up to 2 MiB per resized photo.

To link an existing photo from Obsidian, put it next to the note and add `![Recipe photo](lemon-water.jpg)` on its own line before the Ingredients heading. Start the filename with a letter or number and use only letters, digits, underscores, dots and hyphens. JPEG, PNG and WebP files up to 10 MiB are supported.

Copy the whole folder when backing up. Removing a link or deleting the recipe leaves the image files in place to protect other notes that share them.

## Optional local AI

Leave all model settings empty to run without AI. The app can still extract structured web recipes, read text PDFs and display scanned pages and photos for manual entry. Files are limited to 10 MiB. Images may be JPEG, PNG or WebP.

For local inference, use a trusted Ollama instance with cloud features disabled on the **Ollama server**. See [Ollama local-only mode](https://docs.ollama.com/faq/). Use an installed vision model for photos and scanned pages. Set these app options and restart.

```yaml
ollama_local_only: true
ollama_url: "http://192.168.1.20:11434"
ollama_model: "your-installed-local-model"
```

Replace the example address and model. Use the private IPv4 address reachable from the app container. In development the matching environment variables are `OLLAMA_LOCAL_ONLY=true`, `OLLAMA_URL` and `OLLAMA_MODEL`.

The local-only switch records your confirmation that the server runs locally. The app cannot verify what another server does with a request. The local connection uses HTTP, so use a trusted network. Press **Read with local AI** only when you want to send that draft’s source material. Check the result before saving. If the model cannot read a page, the original remains visible for manual entry.
