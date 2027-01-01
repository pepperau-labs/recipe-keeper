# Changelog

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
