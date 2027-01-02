# Recipe Keeper setup

## Install from a custom repository

[![Add Recipe Keeper to the Home Assistant app store](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fpepperau-labs%2Frecipe-keeper.git)

1. Open **Settings → Apps → App store → ⋮ → Repositories** in Home Assistant OS.
2. Add the app repository URL below. Use exactly the same URL on every update. Supervisor identifies repositories by URL.
3. Find **Recipe Keeper** in the new section, select **Install**, then **Start** and **Show in sidebar**. The first build downloads the base image and dependencies.
4. For later versions, refresh the store and choose **Update** when a new app version appears.

```text
https://github.com/pepperau-labs/recipe-keeper.git
```

The [Home Assistant repository guide](https://contributors.home-assistant.io/apps/guides/repository/) explains the store and update mechanism. GitHub is a public read-only mirror of the Forgejo development repository, so Supervisor can clone it anonymously over HTTPS. Never put an access token in the store URL. The cookbook URL is only for optional recipe sync.

### Move from a local installation

Home Assistant treats a repository install as a separate app. Back up the old app’s recipes, images, configuration and private app data. The meal plan lives in `/data/mealplan.json` and cannot be recovered from the Git cookbook. Stop the old app before starting the new one so they cannot sync or publish MQTT messages at the same time. Restore the files into the new app’s configuration folder, or sync from the cookbook if you have verified that all changes reached Git. Re-enter configuration and confirm your recipes and photos are available before removing the old installation.

## Install as a local Home Assistant app

Download the Recipe Keeper app ZIP from the [releases page](https://github.com/pepperau-labs/recipe-keeper/releases). Extract the `recipe_keeper` folder into the Home Assistant OS local apps share. The result should be `local_apps/recipe_keeper/config.yaml`, with the Dockerfile next to it. Older systems may label this share `addons`. The [Home Assistant local app tutorial](https://developers.home-assistant.io/docs/apps/tutorial/) covers access via Samba or Terminal & SSH.

Open **Settings → Apps → App store**, refresh the store and find **Recipe Keeper** under **Local apps**. Install it, start it and enable **Show in sidebar**. The local build needs internet access to download the base container image and packages. For updates, replace the app code folder, refresh the store and update or rebuild. Personal recipes live separately.

The app expects Home Assistant Ingress on port 8099 and publishes no host port. Anyone with access to this app can change the same recipes. The manifest requests Home Assistant Core API access for the optional food calendar. The app uses Supervisor credentials and leaves calendar sync off until you set an entity. An invalid time zone produces a warning and uses UTC until corrected.

## Connect a Forgejo cookbook

The public [application mirror](https://github.com/pepperau-labs/recipe-keeper) and [household cookbook mirror](https://github.com/pepperau-labs/recipes) on GitHub are read-only; development and write sync happen on Forgejo. New recipes belong in a writable cookbook repository, directly under `recipes/` on `main`. Sync shares every supported Markdown and photo file in the folder, including unlinked photos. Use a private repository for personal material. For two-way sync to Forgejo, the Home Assistant machine must be able to resolve the Forgejo hostname, reach it over HTTPS and trust its certificate.

1. Back up the cookbook folder. Start with an empty app folder if the Git copy is authoritative. Confirm that every file is appropriate for the audience of your repository.
2. Give a dedicated Forgejo account write access to your **recipes** repository only. Generate a token for that account with repository read/write access. Keep it in the app’s Configuration tab. Do not put it in the clone URL, Git, a dashboard or a screenshot.
3. Set the options below in **Settings → Apps → Recipe Keeper → Configuration**, keeping any Ollama settings. Fill in **Git username** and **Git access token** in the app. Save and restart.

```yaml
git_url: "https://git.int.pprbry.net/pepperau-labs/recipes.git"
git_username: "YOUR_GIT_USERNAME"
git_token: "YOUR_GIT_ACCESS_TOKEN"
sync_minutes: 5
time_zone: Australia/Sydney
mqtt_enabled: false
```

4. Open the sidebar app. **Synced with Git** indicates a successful exchange. With the starter cookbook, Lemon Slice and Lemon Water appear. Edit a note in Forgejo and press **Sync now** to import the change. Save a change in the app and check the resulting commit on main.

### Sync behaviour

The app fetches on startup, every 1–1,440 minutes as configured, and shortly after a local save or deletion. **Sync now** performs the same exchange. Saving still works without a network connection. The next successful pass picks up offline edits. Leaving `git_url` empty disables sync.

The first exchange combines files present on just one side. Subsequent exchanges compare each file with the last successful Git commit. Independent changes merge. A deletion propagates when the other copy is unchanged. If none of the previously synced filenames remain and Git would receive deletions, sync pauses to guard against a missing mount. This also applies to a single recipe. Check the mount and restore the previous files before retrying. To intentionally empty the cookbook, back up both copies and remove the files in the Git repository too. Only supported Markdown and photo files at the top level of the cookbook are transferred. This includes unlinked photos. Keep unrelated files elsewhere. Git history can retain content after it is deleted. No app settings or tokens belong in the cookbook. The local Git history lives separately in the app’s private data folder.

If both copies of a file changed, the app pauses the exchange and lists the filenames. Compare them in Forgejo and the app’s public configuration folder. Back up both copies, then give both sides identical content. To keep both versions, also copy one under another name. Press **Sync now**. A malformed Markdown file or symbolic link must be fixed before sync can continue. Never force-push the recipes branch. If you restore an older backup, disable sync first and reconcile the files before reconnecting.

## Add Home Assistant entities

This step is optional. Install and start the **Mosquitto broker** app on Home Assistant OS. Configure the [MQTT integration](https://www.home-assistant.io/integrations/mqtt/) under **Settings → Devices & services** with discovery enabled and the default `homeassistant` discovery prefix. Set `mqtt_enabled` to `true` in Recipe Keeper, then save and restart. The app obtains broker settings from Supervisor. It needs no Home Assistant administrator API token.

Look for **Recipe Keeper** under the MQTT integration. The expected entity IDs are listed below. If a name was already taken or you renamed an entity, use the ID Home Assistant assigned.

| Sensor | State |
| --- | --- |
| `sensor.recipe_keeper_recipe_of_the_day` | Today's title or “No recipes”. The app rotates through filenames at local midnight in the configured time zone. A changed library can change the pick. |
| `sensor.recipe_keeper_recipe_count` | Number of readable recipes |
| `sensor.recipe_keeper_sync_status` | `disabled`, `pending`, `syncing`, `synced`, `conflict` or `error` |
| `sensor.recipe_keeper_menu_mon` … `sensor.recipe_keeper_menu_sun` | Recipes planned for that weekday of the current week (`Nothing planned` when empty). Attributes include `date`, `label` and `recipes`. |

The broker retains these state values, menu attributes and device availability. Users who can read those topics can see recipe titles. The app never publishes ingredients, photos, instructions, file paths or credentials. Use a trusted broker. One Recipe Keeper instance per MQTT discovery namespace is supported.

## Food calendar and weekly menu

Open the **Food calendar** tab in Recipe Keeper. Use **Week menu** to see Monday to Sunday or **Month calendar** to see a month grid. Click **+ Add recipe** on any day (or a day number in Month view) to tick several recipes at once from the picker. The **Quick add** strip adds the selected recipe to any weekday in one tap. **Copy week to next week** adds the selected week’s recipes to the next week, preserving existing meals and skipping duplicates. Each day can hold 12 recipes. If a day would overflow, the whole copy stops. If another cook changes the same day while your picker is open, review the combined choices and save again.

Menus are saved in `/data/mealplan.json` in the app's data storage, outside the cookbook folder. They are never committed or pushed to Git. The planner keeps the last 90 days and future plans. It drops older dates on the next edit without deleting historical calendar events.

If the planner file cannot be read, Recipe Keeper pauses planner edits and calendar writes. The cookbook stays available. Stop the app, keep a copy of the damaged file, restore the planner from your app backup and restart. A missing planner file starts an empty local menu and leaves existing calendar events alone.

To show the menu in Home Assistant as a real calendar:

1. In Home Assistant go to **Settings → Devices & services → Add integration → Local Calendar**. Enter the name `Recipe Keeper Food` and choose **Create an empty calendar**. Home Assistant creates a calendar entity (by default `calendar.recipe_keeper_food`).
2. Set `calendar_entity` to that entity ID in Recipe Keeper’s Configuration tab. Save and restart the app. New installations leave the field blank. After an upgrade, check that your chosen entity is still set if you use calendar sync. Clearing the field stops future sync and leaves previous events in place.

Planned meals appear as all-day events on that Local Calendar and can be added to any dashboard Calendar card or viewed in Home Assistant's **Calendar** sidebar panel. Recipe Keeper identifies its own all-day events by the two opening lines `[Recipe Keeper]` and `Planned in Recipe Keeper`. Keep those lines intact and avoid copying them to other events. Edits update the existing event. Removing the final recipe clears the managed event for that date. Local saves complete even when Home Assistant is offline. The app retries every five minutes and on restart. Recipe Keeper uses Supervisor's Home Assistant API access (`homeassistant_api: true` in the app manifest) — you never put a Home Assistant token in options.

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
    name: Git sync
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

Enter the original number of servings as a positive whole number up to 1,000, or leave it blank. Enter one ingredient per line with the amount first. For example, `1 1/2 cups flour`, `½ tsp salt`, `250g sugar`, `1,000 g flour` and `200–300 g sugar` all scale. Gram amounts display as decimals (`33.3 g`) while cups and spoons keep fractions. Expand **Check ingredient scaling** and adjust **Preview servings** to preview any target serving count before saving. Unquantified lines and `[?]` lines stay unchanged and are marked **Unchanged**.

In cooking view use − / + or enter a target in quarter steps. A recipe without a saved yield scales in batches. Return to one batch or the original serving count to see the original text. To change the saved yield, choose **Edit** and set **Servings**. Only leading amounts and ranges change. Check instructions, temperatures, equipment and cooking times yourself.

## Save photos

Choose **Add photos** in the editor. You can also use an imported photo or rendered page, or choose **Add website photo** when the source offers one. Select **Set cover** to move a photo to the front. Up to six photos are saved locally as JPEGs beside the recipe. The browser resizes uploads to a maximum long edge of 1,800 pixels and the server accepts up to 2 MiB per resized photo.

To link an existing photo from Obsidian, put it next to the note and add `![Recipe photo](lemon-water.jpg)` on its own line before the Ingredients heading. Start the filename with a letter or number and use only letters, digits, underscores, dots and hyphens. JPEG, PNG and WebP files up to 10 MiB are supported.

Copy the whole folder when backing up. Removing a link or deleting the recipe leaves the image files in place to protect other notes that share them.

## Optional local AI

Invalid model settings disable the affected provider and leave manual entry available.

Leave all model settings empty to run without AI. The app can still extract structured web recipes, read text PDFs and display scanned pages and photos for manual entry. Files are limited to 10 MiB. Images may be JPEG, PNG or WebP.

For local inference, use a trusted Ollama instance with cloud features disabled on the **Ollama server**. See [Ollama local-only mode](https://docs.ollama.com/faq/). Use an installed vision model for photos and scanned pages. Set these app options and restart.

```yaml
ollama_local_only: true
ollama_url: "http://192.168.1.20:11434"
ollama_model: "your-installed-local-model"
```

Replace the example address and model. Use the private IPv4 address reachable from the app container. In development the matching environment variables are `OLLAMA_LOCAL_ONLY=true`, `OLLAMA_URL` and `OLLAMA_MODEL`.

The local-only switch records your confirmation that the server runs locally. The app cannot verify what another server does with a request. The local connection uses HTTP, so use a trusted network. Press **Read with local AI** only when you want to send that draft’s source material. The result appears as a suggestion you choose to apply or dismiss. If the model cannot read a page, the original remains visible for manual entry.

## OpenAI-compatible AI (one-time consent)

The OpenAI-compatible adapter works with OpenAI and any provider exposing OpenAI-compatible `/chat/completions` with JSON schema (`response_format` type `json_schema`) support. Set the options in **Settings → Apps → Recipe Keeper → Configuration** and restart:

```yaml
openai_base_url: "https://api.openai.com/v1"
openai_api_key: "YOUR_API_KEY"
openai_model: "gpt-4.1-mini"
```

Use a vision-capable model for photos and scanned PDF pages. `openai_base_url` may end in `/v1` or in `/chat/completions`. Public endpoints must use HTTPS; plain HTTP is accepted only for `localhost` or private/loopback IPv4 addresses such as `http://192.168.1.20:11434/v1` (where an API key is optional). The API key is read only from app settings and sent as a bearer header — never placed in URLs, payloads or recipe files. In development, `OPENAI_BASE_URL`, `OPENAI_API_KEY` and `OPENAI_MODEL` environment variables configure the same settings.

How each request is controlled:

1. Press **Extract with OpenAI-compatible AI** on a draft with source material. The app builds the request locally and shows a preview dialog with the provider, model, destination URL and the exact text and page images that will be sent. Nothing has been sent yet.
2. Choose **Keep draft local** (or press Esc) to discard the approval. Zero requests go to the provider.
3. Choose **Send once** to send exactly one request with the previewed payload. The approval is tied to your Ingress user, this draft, the model, the destination and the exact text and images. It expires after five minutes and is consumed before the network request starts. Your Home Assistant user ID and the draft ID stay in Recipe Keeper. Replaying it, changing the payload, timing out or retrying after an error is refused and requires a new preview and approval.
4. Model output must match a strict JSON schema with per-ingredient fields (`amount`, `upper`, `unit`, `item`, `note`, `uncertain`). Recipe Keeper formats the Markdown ingredient lines itself and checks them with its own amount parser. Uncertain lines and amounts that fail parsing get a `[?]` prefix and are never scaled.
5. The result opens as a suggestion below the buttons. Your current title, ingredients and steps stay untouched until you press **Use suggestion**. Saving still requires your normal **Save recipe** action.
