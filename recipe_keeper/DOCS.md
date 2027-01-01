# Recipe Keeper setup

## Install from a custom repository

[![Add Recipe Keeper to the Home Assistant app store](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgit.int.pprbry.net%2Fpepper-recipes%2Frecipe-keeper.git)

1. Open **Settings → Apps → App store → ⋮ → Repositories** in Home Assistant OS.
2. Add the app repository URL below. Use exactly the same URL on every update. Supervisor identifies repositories by URL.
3. Find **Recipe Keeper** in the new section, select **Install**, then **Start** and **Show in sidebar**. The first build downloads the base image and dependencies.
4. For later versions, refresh the store and choose **Update** when a new app version appears.

```text
https://git.int.pprbry.net/pepper-recipes/recipe-keeper.git
```

The [Home Assistant repository guide](https://contributors.home-assistant.io/apps/guides/repository/) explains the store and update mechanism. Supervisor must resolve the Forgejo host, trust its certificate and clone the app without signing in. The website login on your phone or computer is separate. If a clone needs credentials, use the ZIP installation below. Never put an access token in the store URL. The cookbook URL is only for optional recipe sync.

### Move from a local installation

Home Assistant treats a repository install as a separate app. Back up the old app’s recipes, images and configuration. Stop the old app before starting the new one so they cannot sync or publish MQTT messages at the same time. Restore the files into the new app’s configuration folder, or sync from the cookbook if you have verified that all changes reached Git. Re-enter configuration and confirm your recipes and photos are available before removing the old installation.

## Install as a local Home Assistant app

Download the Recipe Keeper app ZIP from the [releases page](https://git.int.pprbry.net/pepper-recipes/recipe-keeper/releases). Extract the `recipe_keeper` folder into the Home Assistant OS local apps share. The result should be `local_apps/recipe_keeper/config.yaml`, with the Dockerfile next to it. Older systems may label this share `addons`. The [Home Assistant local app tutorial](https://developers.home-assistant.io/docs/apps/tutorial/) covers access via Samba or Terminal & SSH.

Open **Settings → Apps → App store**, refresh the store and find **Recipe Keeper** under **Local apps**. Install it, start it and enable **Show in sidebar**. The local build needs internet access to download the base container image and packages. For updates, replace the app code folder, refresh the store and update or rebuild. Personal recipes live separately.

The app expects Home Assistant Ingress on port 8099 and publishes no host port. Anyone with access to this app can change the same recipes. It does not request Home Assistant Core API privileges.

## Connect a Forgejo cookbook

The [application repository](https://git.int.pprbry.net/pepper-recipes/recipe-keeper) supplies the code. The [household repository](https://git.int.pprbry.net/pepper-recipes/recipes) supplies the recipes. New recipes belong in the latter, directly under `recipes/` on `main`. **The example cookbook is configured as public.** Sync shares every supported Markdown file and photo in the folder, including unlinked photos. Use a separate private repository for personal material. The Home Assistant machine must be able to resolve the Forgejo hostname, reach it over HTTPS and trust its certificate.

1. Back up the cookbook folder. Start with an empty app folder if the Git copy is authoritative. Confirm that every file is appropriate for the audience of your repository.
2. Give a dedicated Forgejo account write access to the **recipes** repository only. Generate a token for that account with repository read/write access. Keep it in the app’s Configuration tab. Do not put it in the clone URL, Git, a dashboard or a screenshot.
3. Set the options below in **Settings → Apps → Recipe Keeper → Configuration**, keeping any Ollama settings. Fill in the two credential fields in the app. Save and restart.

```yaml
git_url: "https://git.int.pprbry.net/pepper-recipes/recipes.git"
git_username: "YOUR_FORGEJO_ACCOUNT"
git_token: "YOUR_FORGEJO_TOKEN"
sync_minutes: 5
time_zone: Australia/Sydney
mqtt_enabled: false
```

4. Open the sidebar app. **Synced with Forgejo** indicates a successful exchange. With the starter cookbook, Lemon Slice and Lemon Water appear. Edit a note in Forgejo and press **Sync now** to import the change. Save a change in the app and check the resulting commit on main.

### Sync behaviour

The app fetches on startup, every 1–1,440 minutes as configured, and shortly after a local save or deletion. **Sync now** performs the same exchange. Saving still works without a network connection. The next successful pass picks up offline edits. Leaving `git_url` empty disables sync.

The first exchange combines files present on just one side. Subsequent exchanges compare each file with the last successful Git commit. Independent changes merge. A deletion propagates when the other copy is unchanged. If a previously populated folder with multiple files becomes completely empty, sync pauses to guard against a missing mount. Only supported Markdown and photo files at the top level of the cookbook are transferred. This includes unlinked photos. Keep unrelated files elsewhere. Git history can retain content after it is deleted. No app settings or tokens belong in the cookbook. The local Git history lives separately in the app’s private data folder.

If both copies of a file changed, the app pauses the exchange and lists the filenames. Compare them in Forgejo and the app’s public configuration folder. Back up both copies, then give both sides identical content. To keep both versions, also copy one under another name. Press **Sync now**. A malformed Markdown file or symbolic link must be fixed before sync can continue. Never force-push the recipes branch. If you restore an older backup, disable sync first and reconcile the files before reconnecting.

## Add Home Assistant entities

This step is optional. Install and start the **Mosquitto broker** app on Home Assistant OS. Configure the [MQTT integration](https://www.home-assistant.io/integrations/mqtt/) under **Settings → Devices & services** with discovery enabled and the default `homeassistant` discovery prefix. Set `mqtt_enabled` to `true` in Recipe Keeper, then save and restart. The app obtains broker settings from Supervisor. It needs no Home Assistant administrator API token.

Look for **Recipe Keeper** under the MQTT integration. The expected entity IDs are listed below. If a name was already taken or you renamed an entity, use the ID Home Assistant assigned.

| Sensor | State |
| --- | --- |
| `sensor.recipe_keeper_recipe_of_the_day` | Today's title or “No recipes”. The app rotates through filenames at local midnight in the configured time zone. A changed library can change the pick. |
| `sensor.recipe_keeper_recipe_count` | Number of readable recipes |
| `sensor.recipe_keeper_sync_status` | `disabled`, `pending`, `syncing`, `synced`, `conflict` or `error` |

The broker retains these three state values and device availability. Users who can read those topics can see the daily title. The app never publishes ingredients, photos, instructions, file paths or credentials. Use a trusted broker. One Recipe Keeper instance per MQTT discovery namespace is supported.

Paste this into a manual dashboard card.

```yaml
type: entities
title: Kitchen
entities:
  - entity: sensor.recipe_keeper_recipe_of_the_day
    name: Recipe of the day
  - entity: sensor.recipe_keeper_recipe_count
    name: Saved recipes
  - entity: sensor.recipe_keeper_sync_status
    name: Forgejo sync
```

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
