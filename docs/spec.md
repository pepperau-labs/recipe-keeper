# Recipe Keeper · First release

**Product brief** · A self-contained web app in the Home Assistant sidebar. A household can collect recipes from public web pages, text PDFs, scanned PDFs and photos, check the extracted recipe against its source, then cook from the saved copy.

**Decided** · Recipes live in an ordinary folder of editable files. No database, sidecar index or external recipe server. All four inputs belong in the first release. Try local processing first. Ask before sending any recipe material to the cloud. A model may help decide which extractor to use.

**Proposed defaults** · Recipe Keeper is a working name. One household shares one library. Start with one recipe per import, English extraction and a five-page selection limit. Home Assistant AI Tasks, Ollama, OpenAI and Gemini are candidate connections. No provider is mandatory for reading, writing or saving recipes.

## Problem statement

A cook’s favourite recipes are scattered across links, downloads and photos. At dinner time they need the ingredients and steps, even if the original website has changed. When software reads a faded scan, a missing fraction can change the dish. The cook needs a chance to compare, correct and approve the result without giving a cloud service their family’s recipe collection.

## Solution

Open Recipe Keeper once from the sidebar. Choose a link, PDF, photo or blank recipe. Show the source next to a single editable draft on a wide screen. On a phone, let the cook switch between the two without losing their place. Saving creates a local recipe that another household member can find and cook from without internet access.

### First successful use

A cook uploads a two-page scan of **Lemon slice**. The first page lists `½ cup coconut`. The second has the final instruction, `Chill for 2 hours`. The local reader cannot distinguish the fraction. The draft shows the original page and flags the quantity. The cook declines cloud processing, enters `½ cup coconut`, checks the last step and saves.

A second household member searches for `lemon` after an app restart. Exactly one recipe opens with the corrected fraction and the last step in order. The original upload is gone. No cloud request was made. Open the resulting Markdown file in Obsidian, add a note, and refresh the cookbook. The new note appears. Repeat this example with a web page, selectable-text PDF and phone photo.

## User stories

1. As a household member, I want to open the cookbook from Home Assistant without another login so I can use it on the kitchen tablet.
2. As a cook, I want to paste a public recipe URL so I can keep the useful parts and revisit the original.
3. As a cook, I want to import a text PDF so I can reuse a downloaded recipe without retyping it.
4. As a cook, I want to select pages of a scanned PDF so I can capture one dish from a larger document.
5. As a cook, I want to photograph a recipe on my phone so I can keep a handwritten or printed copy.
6. As a cook, I want the original beside the draft so I can check fractions, units, temperatures and step order.
7. As a cook, I want unclear or missing text marked so I can decide what belongs in the recipe.
8. As a cook, I want to correct a draft manually if an extractor fails so I can finish without configuring AI.
9. As a household member, I want to see which provider would receive which pages or text so I can decide whether to send them.
10. As a household member, I want declining a cloud request to preserve my local draft so I can continue editing.
11. As a cook, I want to cancel before saving so a bad import leaves no library entry.
12. As a cook, I want to recognise an existing source before saving so I can avoid accidental duplicates.
13. As a cook, I want to find recipes by title or ingredient so I can decide what to cook with what I have.
14. As a cook, I want readable ingredient lines and numbered steps on a phone so I can follow them at the bench.
15. As a cook, I want to amend or remove a saved recipe so the shared copy stays useful.
16. As an administrator, I want to enable providers and identify their processing location so my household can use the models I trust.
17. As an administrator, I want the library to survive restarts and backup restoration so I can recover the household’s work.
18. As a household member, I want to edit a recipe in Obsidian so my recipes remain useful outside this app.
19. As a cook, I want to know if a file changed while I was editing so I can avoid overwriting another person’s work.
20. As an administrator, I want to move or restore the cookbook by copying a folder so I can keep my own backups.
21. As a cook, I want to attach photos of a dish and choose its cover so I can recognise it in the cookbook.
22. As a cook, I want to scale a recipe up or down for the people at the table without changing the original.
23. As a cook, I want to preview which amounts scale so I can correct ambiguous lines before saving.
24. As a cook, I want a recipe added through Git to appear in Home Assistant, and changes made in the kitchen to reach Forgejo.
25. As a household member, I want competing edits to stop for review before either copy is overwritten.
26. As a Home Assistant user, I want a daily suggestion, library count and sync health on my dashboard.

## Implementation decisions

### Home Assistant and storage

Package a Home Assistant **app** with Ingress. Use the authenticated sidebar session, accept requests only from the Ingress gateway in the container, use relative URLs and expose no host port. Development listens on loopback. Keep the web UI and API in one Node.js process. Give it read/write access only to its own app configuration folder for the cookbook, plus Supervisor-mediated Home Assistant API access (`homeassistant_api: true`) for syncing the weekly menu to a Local Calendar entity — no Home Assistant token is stored in app options.

### Two-way Git sync and entities

Keep the app and cookbook in separate Forgejo repositories. Both are configured as public. Only sync material intended for publication. The shared cookbook uses the main branch and a flat recipes directory. Git is optional. Markdown and photos on disk remain the working library. Store a bare Git repository and last successful revision in private app data. Never run a checkout in the cookbook. Only transfer supported Markdown and photo files, including unlinked photos. Never push app settings, raw import documents or tokens.

Compare each path with the last successful revision. Exchange one-sided edits and deletes, accept identical edits, and stop on conflicting changes including delete versus edit. Use ordinary fast-forward pushes. Keep local writes working offline. Retry at startup, after saves and deletions, on the configured interval and on demand. A missing previous revision on first connection means merge by filename without deleting files.

The optional MQTT device publishes the daily recipe title, readable recipe count, Git status and seven weekday menu sensors (`sensor.recipe_keeper_menu_mon` … `sun` with title-only attributes). Choose a daily title in filename order using the configured calendar date. Publish discovery on connect and on Home Assistant restart, with retained availability and sensor states. All recipe editing stays in the sidebar app.

### Food calendar and weekly menu

Store meal plans keyed by ISO date (`YYYY-MM-DD`) in `/data/mealplan.json` (outside the cookbook folder so Git sync never publishes them). Support a Week menu view (Monday–Sunday), a Month calendar view, a multi-select recipe picker per day, one-tap quick add to a weekday, item removal, week/month navigation and copying a week to the next. The Week and Month views read and write the same store. Reconcile planned meals into a Home Assistant **Local Calendar** entity as one all-day event per date (`summary` lists dishes, `dtstart` is the date, `dtend` is the exclusive next day) over Supervisor's authenticated WebSocket/HTTP proxy. Mark Recipe Keeper events with `[Recipe Keeper]` in their description so hand-added events on the same calendar are never deleted. Reconciliation is idempotent and never blocks local menu saves when Home Assistant is unreachable.

### File contract

One UTF-8 Markdown file per recipe in a flat recipes folder. The folder is the entire library. Read it on library refresh, build search results in memory and discard them freely. An empty folder means an empty cookbook. Renaming, adding, editing or removing a file outside the app must be reflected on refresh. A copy of this folder is sufficient to rebuild the library.

Use a human-readable filename with a short random suffix to distinguish similar titles. Keep the filename stable on title edits. Use a level-one title, optional Source and Servings lines, optional relative image links, Ingredients as bullets, Instructions as an ordered list, and optional free-form Notes. Preserve quantities, units, punctuation and order. Markdown keeps imported text readable in Obsidian without parsing natural language into Cooklang components. Do not require a plugin, hidden metadata, YAML or a separate index.

Write a complete temporary file in the recipe directory before publishing it. Never silently replace an unrelated file. Compare the current file revision with the version opened by the editor before update or deletion. If it changed, stop and preserve the draft. List incompatible files by name, leave them untouched and keep the other recipes available. Ignore symlinks and hidden files. Treat recipe content as text in the UI.

Use a shared library for everyone granted app access. Keep unselected source scans, PDF bytes, extracted raw text, decision traces and provider credentials out of saved recipes and application logs.

### Data types and scaling rules

| Field | Type | Meaning |
| --- | --- | --- |
| Servings | Integer from 1 to 1,000 or null | The original yield. An absent line means unknown. Never guess from a pan size or number of cookies. |
| Ingredient lines | Ordered list of strings | Original Markdown bullets. Preserve the spelling and formatting of quantities for editing and the 1× view. |
| Quantity and upper bound | Each is a reduced fraction with integer numerator and positive integer denominator, or null | Derived from the leading amount on each line. An upper bound denotes a range. An absent quantity means leave the line alone. |
| Unit and description | Optional unit string and remaining text | Keep the original measurement system. A count such as “2 eggs” has no unit. |
| Target yield | Temporary number in quarter steps from 0.25 to 4,000 | Scale by target servings divided by saved servings. With no saved yield, treat the original as one batch. |
| Instructions and notes | Ordered list of strings and a free-text string | Never rewrite temperatures, cooking times, tin sizes or numbers embedded in prose. |
| Photos | Ordered list of zero to six local filenames | Each name is a relative Markdown image link. The first is the cover. |

Derive the typed amounts afresh from the source lines. Never persist a second copy of parsed amounts that could disagree with an Obsidian edit. Convert integer, decimal, slash fraction, mixed fraction, vulgar fraction and thousand-grouped unit amounts into rational numbers. Multiply each bound using integer arithmetic from the base recipe. Display gram and milligram amounts as decimals suited to a kitchen scale, and use familiar fraction glyphs or exact fractions for other units. Keep eggs and other countable items fractional rather than rounding on the cook’s behalf.

For a four-serving recipe, choosing six changes ½ cup to ¾ cup and 2–4 cloves to 3–6 cloves. A 400 g pack size inside parentheses stays intact. “Salt to taste” and uncertain lines marked [?] remain unchanged. Each ingredient line has one leading amount or range, with or without a repeated unit on the upper bound. Split independently scalable quantities across lines. In cooking view one stepper sets the target servings (or batches if the original yield is unknown). Set or change the original yield in the editor. The editor previews scaling to a target serving count (defaulting to double) and marks unchanged lines. Selecting the original yield returns to the original text.

In cooking view the cover sits behind the recipe title and actions, with an expand control for browsing uncropped photos. Ingredients and numbered instructions have independent checkboxes. Marks survive scaling and reopening the same recipe revision in the tab, but can be reset and never change the file. Add to planner opens a date picker; it appends the recipe to that day without replacing other entries or leaving the cooking view.

### Recipe photos

The cook chooses photos separately from material used to read a recipe. Preview imports without storing the uploaded document. Offer an explicit action to keep a rendered page, choose a local image or fetch a website photo advertised by the recipe. Store selected images on save as resized JPEGs beside the Markdown, with content-based filenames for reuse across recipes. Display them offline. Retain a detached image on disk because another note may reference it. Copy the images with the Markdown when backing up.

Use standard relative links such as `![Recipe photo](lemon-slice.jpg)` above Ingredients. External editors may reference a JPEG, PNG or WebP in the same folder. Reject traversal, remote references and symbolic links. Only the person importing a website can initiate a remote image download. The reader never hotlinks photos.

### Intake contract

| Source | Local first pass | If incomplete |
| --- | --- | --- |
| Public HTTPS link | Fetch bounded HTML and read Recipe JSON-LD, including nested steps. Keep the source link. | Offer visible page text to a local text model or allow manual editing. A blocked site gets a paste option. |
| Text PDF | Extract each selected page in order in the browser. | Show extracted text and the rendered page for corrections. |
| Scanned or mixed PDF | Identify pages with little usable text. Render only selected pages and keep their order. | Use local vision or OCR on those pages. Preserve readable text from other pages. |
| Photo | Preview, orient and resize locally. Remove metadata before inference. | Offer a clearer photo, manual correction or a consented cloud attempt. |

Treat remote pages, uploaded files and model text as untrusted. Accept JPEG, PNG and WebP photos and PDFs. Proposed limits are 10 MiB per file, five pages per selection and 2 MiB of downloaded HTML. Reject password-protected or damaged files with actionable errors. Restrict page requests to public HTTPS destinations, validate DNS results at connection time and recheck every redirect. Never run embedded scripts or pass source instructions to tools.

### AI selection and consent

1. Use structured data and local text extraction first. Skip inference when a complete structured recipe is available. Never invent a missing ingredient, unit, quantity, time or temperature.
2. Determine the input capabilities needed, such as text or vision. Select deterministically from configured models by capability and processing location: skip inference when a complete structured recipe is available, use a text model for text, and use a vision model for photos or page images. A local decision model is not required and is not called in the current implementation. Any future ranking helper cannot grant permission, fetch URLs or call Home Assistant actions.
3. Try an eligible local model. Validate the result as a draft. Show missing fields, uncertain lines and source page references. Keep edits if the model fails. If no local model is available, offer manual correction immediately.
4. For a cloud attempt, show the provider, model, reason, and exact text or selected page images to be sent. Default to keeping the draft local. Require **Send once** before each request. Bind permission server-side to this user session, import, payload and model. Changing any of them, a timeout, or a retry requires a fresh decision. Declining or closing sends nothing. Never include other recipes, Home Assistant state, or the full PDF when selected pages suffice.
5. Return a proposed revision for comparison. Preserve manual corrections until the cook accepts replacements. Saving always requires a user action.

Both local Ollama and the OpenAI-compatible adapter use one structured JSON schema with per-ingredient fields (`amount`, `upper`, `unit`, `item`, `note`, `uncertain`). Code formats the Markdown lines and validates them with the scaling parser so exact fractions survive and uncertain lines carry `[?]` and never scale. For OpenAI-compatible requests, consent is implemented server-side with a single-use random token (5-minute lifetime) bound to a SHA-256 hash of the exact source text and image list. The token is consumed before the single outbound `fetch` (`redirect: 'error'`, no retries), and preview and decline make zero upstream requests. The API key is only ever placed in the outbound `Authorization` header.

Treat unknown processing locations as cloud. A local network address alone cannot establish where inference runs. Require explicit local-only configuration for Ollama. For Home Assistant AI Tasks, select a specific configured entity with a known processing location. Only enable Core access when implementing that integration. Use the same consent boundary for hosted AI Tasks, OpenAI and Gemini. Store secrets server-side.

### Recipe lifecycle

Selection → local extraction → review → saved. Review may branch to a one-time cloud request and return to review. Any unfinished import can be discarded. Keep transient data in memory and clear it on discard or save. Warn before abandoning edits. Require a title, at least one ingredient and one step. Flag possible duplicates by source URL or normalised title. Let the cook choose a separate copy or cancel. Retrying a save must not create a second record. Confirm destructive deletion.

## Testing decisions

Test the workflow through the web UI and API, using original fixtures and recording provider doubles. Assert what the cook sees, what survives a restart and exactly which outbound requests occurred. No existing tests predate this project.

| Release check | Expected behaviour |
| --- | --- |
| Same dish in all four formats | Title, fraction, ordered ingredients and final step survive review, save and reopen. |
| Mixed PDF and unclear handwriting | Every selected page is represented once. Missing text stays visible for review. |
| Local success, offline provider, decline or cancel | Zero cloud calls. Manual editing remains available. Cancel leaves the library unchanged. |
| Approve one cloud attempt | One request goes to the named model with the previewed payload. Replay, payload changes and silent retries fail. |
| Malformed output or hostile source text | No tools run, no silent save occurs and existing corrections remain available. |
| Private destination, unsafe redirect, oversized upload or corrupt file | Fail safely with a useful message. No private network request or partial recipe. |
| Double save, duplicate URL and interrupted save | One record per intended save. A retry preserves user edits. |
| Folder portability | Copy the Markdown and linked image files to an empty instance. Verify all recipes reappear. Rename one, change a quantity and refresh. |
| Serving changes | Halve, double and reset a recipe. Check the original file is byte-for-byte unchanged and both ends of a range scale. |
| Image persistence | Pick a cover, reopen offline and confirm the gallery. Remove a link and verify a shared file remains usable. |
| Conflicting changes | Save an external edit while the web editor is open. Stale saves and deletes must fail without changing the external edit. |
| Git round trip | Save in the sidebar, verify the commit on main, edit in Forgejo and confirm it arrives locally. Test offline recovery, disjoint edits, conflicts and delete propagation. |
| Entity discovery | Restart Home Assistant, verify that the three sensors reappear, advance past local midnight and check the next title. |
| Home Assistant and recovery | Open from the sidebar on mobile and desktop. Reject direct access. Restart and restore a backup, then search and open offline. |

## Out of scope

Cooklang import and export, arbitrary Markdown layouts, live vault synchronisation, meal planning, shopping lists, nutrition estimates, pantry inventory, public sharing, automatic crawling, bulk cookbook splitting and migration from Mealie or Tandoor. Revisit after the capture and cooking workflow works reliably.

## Delivery plan

1. **Runnable scaffold** — Start from a local checkout, exercise the four source entry points, edit a draft, save and reopen it through the web UI. Build the Home Assistant container and test the gateway restriction.
2. **Extraction quality** — Add selectable pages, mixed-document handling, uncertainty markers, side-by-side comparison and an original fixture set. Compare local text and vision results on the same dishes.
3. **Provider controls** — Add capability checks, optional local decision model, explicit Home Assistant AI Task selection and one-time cloud permission. Prove zero disclosure on decline before connecting hosted adapters.
4. **Household pilot** — Exercise concurrent edits, duplicate handling, deletion and folder recovery. Test on an actual Home Assistant installation, restore a backup and cook from a phone without internet access.

## Further notes

Before the pilot, confirm the target Home Assistant hardware, available local vision model and whether the household needs multiple languages. These affect performance and fixture choice. The library should still work with every model disabled.

See the [Home Assistant Ingress requirements](https://developers.home-assistant.io/docs/apps/presentation/), [app folder mapping](https://developers.home-assistant.io/docs/apps/configuration/), [AI Task capabilities](https://www.home-assistant.io/integrations/ai_task/), [Core proxy permissions](https://developers.home-assistant.io/docs/apps/communication/), [Recipe vocabulary](https://schema.org/Recipe) and [Ollama local-only configuration](https://docs.ollama.com/faq/).
