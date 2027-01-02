# Changelog

## 0.7.1

**Upgrading with Home Assistant Calendar enabled?** Check that `calendar_entity` still names your Local Calendar after updating. New installations leave it blank until you opt in.

- Save menus locally while Home Assistant is offline. Calendar updates run in the background and retry every five minutes and on restart.
- Preserve existing calendar events if the planner file is missing or damaged. Pause Git deletions if the previous cookbook disappears.
- Review competing menu edits before saving, keep selections after failed saves, and confirm before leaving a recipe draft.
- Bind each cloud extraction approval to the Home Assistant user, draft, model, destination and previewed content.
- Keep the cookbook available when optional model settings or the time zone are invalid. The app shows a warning and uses UTC for an invalid time zone.

## 0.7.0

- Show the recipe title and actions over a compact cover photo, with a button to open the full gallery.
- Tick off ingredients and numbered steps as you cook. Checks survive serving changes and can be reset together.
- Add recipes to a planner date directly from the cooking view without replacing existing meals.
- Replace multiplier presets and the original-yield box with a single serving stepper. Recipes with no saved yield scale in batches.

## 0.6.1

- Make the cookbook, recipe editor and food calendar denser, with square controls, clearer section labels and ruled rows.
- Keep ingredients and instructions side by side and the full seven-column month grid on iPad-sized screens in portrait and landscape.

## 0.6.0

- Add a **Food calendar** tab with **Week menu** and **Month calendar** views. Pick several recipes per day from a searchable multi-select picker, quick-add a recipe to any weekday, remove single dishes, navigate weeks or months and copy a week to the next week.
- Save menus in app data (`/data/mealplan.json`), outside the Git-synced cookbook folder, so meal plans are never published to the recipe repository.
- Show the weekly menu in Home Assistant on a native **Local Calendar** entity (`calendar_entity`, default `calendar.recipe_keeper_food`) synced through Home Assistant's API over Supervisor. Only events created by Recipe Keeper are managed; manual events on the same calendar are left untouched.
- Publish 7 MQTT sensors (`sensor.recipe_keeper_menu_mon` … `sensor.recipe_keeper_menu_sun`) with weekday label and recipe-list attributes when `mqtt_enabled` is on.

## 0.5.0

- Add an opt-in OpenAI-compatible provider (`openai_base_url`, `openai_api_key`, `openai_model`) for text, photo and PDF ingredient extraction.
- Require a per-import **Send once** consent preview showing the exact text and page images, destination and model. Approvals are server-side, single-use, expire after 5 minutes, and are bound to a hash of the exact payload — replays, payload changes, timeouts and retries all need a fresh preview.
- Return AI output as a review suggestion with **Use suggestion** / **Dismiss** so manual draft edits are never overwritten silently (local Ollama now works this way too).
- Use structured ingredient fields from the model and format Markdown lines in code, preserving exact fractions and units. Uncertain or unparseable amounts get a `[?]` marker and never scale.

## 0.4.0

- Scale ingredients by target servings in cooking view, with an editable original serving count when a recipe has no saved yield.
- Preview scaling to any serving count in the editor instead of only a fixed 2× batch.
- Scale gram amounts to decimals and support `100g` punctuation, thousand-grouped gram amounts and ranges such as `200g–300g` or `200 g - 300 g`.
- Add dark mode with a header toggle, saved preference and system dark-mode default.
- Rename configuration fields to plain **Git username** and **Git access token** wording.

## 0.3.1

- Add the Home Assistant custom repository install link and instructions for moving from a local installation.
- Update the Forgejo application and cookbook addresses under pepper.
- Label each app option and explain what Git sync and MQTT share.

## 0.3.0

- Sync Markdown recipes and photos with Forgejo.
- Show the recipe of the day, cookbook count and sync status in Home Assistant through MQTT discovery.
