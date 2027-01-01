import { parseIngredient, scaleIngredient } from './amounts.js';
const $ = (id) => document.getElementById(id);

const themeStorageKey = 'recipe-keeper-theme';
function storedTheme() {
  try {
    const value = localStorage.getItem(themeStorageKey);
    return value === 'dark' || value === 'light' ? value : null;
  } catch {
    return null;
  }
}
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  $('themeToggle').setAttribute('aria-pressed', String(theme === 'dark'));
  $('themeToggle').textContent = theme === 'dark' ? 'Light mode' : 'Dark mode';
}
applyTheme(
  storedTheme() || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
);
$('themeToggle').onclick = () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  try {
    localStorage.setItem(themeStorageKey, next);
  } catch {
    /* Private browsing may disable storage. */
  }
};

let dailyFile,
  lastSync,
  library = [],
  model,
  cloudInfo,
  draft,
  proposal = null,
  current;

async function api(path, data) {
  const response = await fetch(
    './api/' + path,
    data
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        }
      : {},
  );
  const value = await response.json();
  if (!response.ok) throw new Error(value.error);
  return value;
}

function message(error) {
  $('error').hidden = !error;
  $('error').textContent = error?.message || '';
  if (error) $('error').scrollIntoView();
}

function show(id) {
  message(null);
  for (const view of ['library', 'review', 'detail']) $(view).hidden = id !== view;
  window.scrollTo(0, 0);
}
function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function render() {
  $('cards').replaceChildren();
  $('empty').hidden = library.length > 0;
  const term = $('search').value.trim().toLowerCase();
  for (const recipe of library) {
    if (![recipe.title, ...recipe.ingredients].join(' ').toLowerCase().includes(term)) continue;
    const card = element('button', recipe.title);
    if (recipe.photos?.length) {
      const cover = new Image();
      cover.loading = 'lazy';
      cover.alt = '';
      cover.src = imageSource(recipe.photos[0]);
      cover.onerror = () => cover.remove();
      card.prepend(cover);
    }
    card.append(
      element(
        'small',
        (recipe.servings ? 'Serves ' + recipe.servings + ' · ' : '') +
          recipe.ingredients.length +
          ' ingredients · ' +
          recipe.steps.length +
          ' steps',
      ),
    );
    if (recipe.file === dailyFile) card.append(element('span', 'Recipe of the day'));
    card.onclick = () => detail(recipe);
    $('cards').append(card);
  }
  if (library.length && !$('cards').childElementCount)
    $('cards').textContent = 'No matching recipes.';
}
function showSync(state) {
  $('gitStatus').hidden = state.status === 'disabled';
  $('gitStatus').classList.toggle('warning', ['error', 'conflict'].includes(state.status));
  $('syncNow').disabled = state.status === 'syncing';
  const labels = {
    error: state.message,
    conflict: 'Both copies changed. Resolve before retrying: ' + (state.conflicts || []).join(', '),
    pending: 'Local changes waiting to sync',
    syncing: 'Syncing with Git…',
    synced: 'Synced with Git · ' + new Date(state.lastSuccess).toLocaleString(),
  };
  $('syncInfo').textContent = labels[state.status] || '';
  lastSync = state.lastSuccess;
}
async function pollSync() {
  if ($('gitStatus').hidden || document.hidden) return;
  try {
    const state = await api('sync');
    if (state.lastSuccess !== lastSync && !$('library').hidden) await refresh();
    else showSync(state);
  } catch {
    $('syncInfo').textContent = 'Waiting for Recipe Keeper…';
  }
}
$('syncNow').onclick = async () => {
  $('syncNow').disabled = true;
  $('syncInfo').textContent = 'Syncing with Git…';
  try {
    showSync(await api('sync', {}));
    if (!$('library').hidden) await refresh();
  } catch (err) {
    $('syncNow').disabled = false;
    message(err);
  }
};
setInterval(pollSync, 5000);
async function refresh() {
  try {
    const result = await api('library');
    library = result.recipes;
    dailyFile = result.daily?.file;
    showSync(result.sync);
    model = result.model;
    cloudInfo = result.cloud;
    $('status').textContent = model || cloudInfo ? 'AI available' : 'Local library';
    $('skipped').hidden = !result.skipped.length;
    $('skipped').textContent = 'Could not read these files: ' + result.skipped.join(', ');
    render();
  } catch (err) {
    message(err);
  }
}
function home() {
  show('library');
  current = null;
  $('search').value = '';
  refresh();
}
$('search').oninput = render;
$('back').onclick = home;
window.addEventListener('focus', () => {
  if (!$('library').hidden) refresh();
});

function imageSource(photo) {
  return typeof photo === 'string'
    ? './api/photos/' + photo
    : 'data:image/jpeg;base64,' + photo.jpeg;
}

function showPhotos(recipe) {
  const photos = recipe.photos || [];
  $('gallery').hidden = !photos.length;
  $('thumbnails').replaceChildren();
  $('heroPhoto').removeAttribute('src');
  if (!photos.length) return;
  function select(index) {
    $('heroPhoto').alt = recipe.title + ' · photo ' + (index + 1);
    $('heroPhoto').src = imageSource(photos[index]);
    Array.from($('thumbnails').children).forEach((node, i) =>
      node.setAttribute('aria-pressed', i === index),
    );
  }
  if (photos.length > 1)
    photos.forEach((photo, index) => {
      const btn = element('button', '');
      btn.setAttribute('aria-label', 'Show photo ' + (index + 1));
      const img = new Image();
      img.alt = '';
      img.src = imageSource(photo);
      btn.append(img);
      btn.onclick = () => select(index);
      $('thumbnails').append(btn);
    });
  select(0);
}

function setupScaling(recipe) {
  const ingredients = recipe.ingredients.map(parseIngredient);
  const target = $('target');
  const base = $('baseServings');
  const presets = document.querySelectorAll('[data-factor]');
  base.value = recipe.servings ?? 1;
  target.value = base.value;
  $('targetLabel').textContent = 'Servings';
  function baseNumber() {
    const value = base.valueAsNumber;
    return Number.isFinite(value) && value >= 1 && value <= 1000 ? value : recipe.servings ?? 1;
  }
  function update(value) {
    const baseValue = baseNumber();
    const original = Math.round(baseValue * 4);
    const scaled = Math.round(value * 4);
    if (!Number.isFinite(value) || value < 0.25 || value > 4000 || !Number.isInteger(value * 4)) {
      $('scaleNotice').textContent = 'Choose a number from ¼ to 4,000 in quarter steps.';
      return;
    }
    $('items').replaceChildren(
      ...ingredients.map((item) => {
        const li = element('li', scaleIngredient(item, scaled, original));
        if (scaled !== original && !item.quantity) li.append(element('small', 'Unchanged'));
        return li;
      }),
    );
    $('scaleNotice').textContent =
      scaled === original
        ? recipe.servings && baseValue === recipe.servings
          ? 'Original recipe'
          : 'Set the original servings, then choose how many servings to cook.'
        : 'Scaled from ' +
          baseValue +
          (baseValue === 1 ? ' serving' : ' servings') +
          '. Only leading amounts change. Check instructions separately.';
    $('less').disabled = value <= 0.25;
    $('more').disabled = value >= 4000;
    presets.forEach((btn) =>
      btn.setAttribute(
        'aria-pressed',
        String(scaled === Math.round(baseValue * Number(btn.dataset.factor) * 4)),
      ),
    );
  }
  function set(value) {
    const clamped = Math.max(0.25, Math.min(4000, value));
    target.value = clamped;
    update(clamped);
  }
  target.oninput = () => update(target.valueAsNumber);
  target.onchange = () => {
    if (!target.validity.valid) set(baseNumber());
  };
  base.oninput = () => {
    target.value = base.value || '1';
    update(target.valueAsNumber || 1);
  };
  $('less').onclick = () => set((target.valueAsNumber || baseNumber()) - 1);
  $('more').onclick = () => set((target.valueAsNumber || baseNumber()) + 1);
  presets.forEach((btn) => (btn.onclick = () => set(baseNumber() * Number(btn.dataset.factor))));
  set(recipe.servings ?? 1);
}

let previewCustom = false;
function previewScaling() {
  const items = lines('ingredients').map(parseIngredient);
  const scalable = items.filter((item) => item.quantity).length;
  const servingsValue = $('servings').valueAsNumber;
  const base = Number.isFinite(servingsValue) && servingsValue >= 1 ? servingsValue : 1;
  const previewInput = $('previewServings');
  if (!previewCustom) previewInput.value = Math.min(4000, Math.round(base * 2 * 4) / 4);
  const target = previewInput.valueAsNumber;
  const validTarget =
    Number.isFinite(target) && target >= 0.25 && target <= 4000 && Number.isInteger(target * 4);
  $('amountSummary').textContent = items.length
    ? scalable + ' of ' + items.length + ' amounts scale'
    : 'Check ingredient scaling';
  $('doublePreview').replaceChildren(
    ...items.map((item) => {
      const li = element(
        'li',
        validTarget
          ? scaleIngredient(item, Math.round(target * 4), Math.round(base * 4))
          : item.raw,
      );
      if (validTarget && target !== base && !item.quantity)
        li.append(element('small', 'Unchanged'));
      return li;
    }),
  );
}
$('ingredients').oninput = previewScaling;
$('servings').oninput = previewScaling;
$('previewServings').oninput = () => {
  previewCustom = true;
  previewScaling();
};

function previewPhotos() {
  $('previews').replaceChildren();
  draft.photos.forEach((photo, index) => {
    const item = element('div', '');
    const img = new Image();
    img.alt = 'Recipe photo ' + (index + 1);
    img.src = imageSource(photo);
    item.append(img);
    for (const action of ['Cover', 'Remove']) {
      const btn = element('button', action === 'Cover' && index ? 'Set cover' : action);
      btn.type = 'button';
      btn.disabled = action === 'Cover' && !index;
      btn.onclick = () => {
        draft.photos.splice(index, 1);
        if (action === 'Cover') draft.photos.unshift(photo);
        previewPhotos();
      };
      item.append(btn);
    }
    $('previews').append(item);
  });
  $('photoHelp').textContent = draft.photos.length
    ? 'Removing a photo unlinks it. The file stays in the cookbook folder.'
    : 'Up to six photos. The first appears on the cookbook card.';
}

async function addPhotos(load) {
  const pending = draft;
  const field = $('photoField');
  const save = $('draft').querySelector('.primary');
  if (field.inert || save.disabled) return;
  field.inert = save.disabled = $('cancel').disabled = true;
  $('photoHelp').textContent = 'Preparing photos…';
  try {
    const files = await load();
    if (pending.photos.length + files.length > 6)
      throw new Error('Choose up to six photos per recipe.');
    const additions = [];
    for (const file of files) {
      if (
        file.size > 10 * 1024 * 1024 ||
        !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
      )
        throw new Error('Choose JPEG, PNG or WebP photos up to 10 MiB each.');
      const jpeg = (await photo(file)).images[0];
      if (jpeg.length > 2796204) throw new Error('This photo is too large. Try a smaller image.');
      if (![...pending.photos, ...additions].some((item) => item.jpeg === jpeg))
        additions.push({ jpeg });
    }
    pending.photos.push(...additions);
    previewPhotos();
  } catch (err) {
    $('photoHelp').textContent = err.message;
  } finally {
    field.inert = save.disabled = $('cancel').disabled = false;
  }
}

$('attach').onclick = () => $('attachments').click();
$('attachments').onchange = () => {
  const files = Array.from($('attachments').files);
  $('attachments').value = '';
  if (files.length) addPhotos(() => files);
};
$('websitePhoto').onclick = () =>
  addPhotos(async () => {
    const { data, type } = await api('web-photo', { url: draft.webPhoto });
    return [new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type })];
  });

function detail(recipe) {
  current = recipe;
  $('name').textContent = recipe.title;
  $('original').hidden = !recipe.url;
  $('original').href = recipe.url;
  setupScaling(recipe);
  showPhotos(recipe);
  $('method').replaceChildren(...recipe.steps.map((line) => element('li', line)));
  $('detailNotes').textContent = recipe.notes;
  show('detail');
}
$('edit').onclick = () => review(current);
$('remove').onclick = async () => {
  if (!confirm('Delete “' + current.title + '” and its Markdown file?')) return;
  try {
    await api('remove', { file: current.file, revision: current.revision });
    home();
  } catch (err) {
    message(err);
  }
};

function populate(recipe) {
  $('title').value = recipe.title || '';
  $('ingredients').value = recipe.ingredients?.join('\n') || '';
  previewScaling();
  if (recipe.servings && !$('servings').value) $('servings').value = recipe.servings;
  $('steps').value = recipe.steps?.join('\n') || '';
}
function fromHeadings(text) {
  const rows = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const portions = rows.find((line) => /^(?:serves|servings):?\s+\d{1,3}$/i.test(line));
  if (portions) rows.splice(rows.indexOf(portions), 1);
  const ingredients = rows.findIndex((line) => /^ingredients\s*:?$/i.test(line));
  const method = rows.findIndex((line) =>
    /^(instructions|directions|method|steps)\s*:?$/i.test(line),
  );
  if (ingredients < 0 || method <= ingredients + 1) return {};
  return {
    servings: portions ? Number(portions.match(/\d+$/)[0]) : null,
    title: ingredients === 1 ? rows[0] : '',
    ingredients: rows.slice(ingredients + 1, method).map((line) => line.replace(/^[-*•]\s+/, '')),
    steps: rows.slice(method + 1).map((line) => line.replace(/^\d+[.)]\s+/, '')),
  };
}

function review(recipe = {}) {
  if (recipe.text && !recipe.ingredients?.length && !recipe.steps?.length) {
    const fields = fromHeadings(recipe.text);
    recipe = {
      ...recipe,
      ...fields,
      servings: recipe.servings ?? fields.servings,
      title: recipe.title || fields.title,
    };
  }
  draft = {
    id: Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join(''),
    ...recipe,
    photos: [...(recipe.photos || [])],
  };
  $('amountCheck').open = false;
  previewCustom = false;
  $('servings').value = recipe.servings ?? '';
  $('websitePhoto').hidden = !recipe.webPhoto;
  previewPhotos();
  $('sourceUrl').value = recipe.url || '';
  $('notes').value = recipe.notes || '';
  populate(recipe);
  $('pages').replaceChildren();
  for (const [i, image] of (recipe.images || []).entries()) {
    const img = new Image();
    img.alt = 'Source page ' + (i + 1);
    img.src = 'data:image/jpeg;base64,' + image;
    const keep = element('button', 'Use as recipe photo');
    keep.onclick = () =>
      addPhotos(() => [
        new Blob([Uint8Array.from(atob(image), (c) => c.charCodeAt(0))], { type: 'image/jpeg' }),
      ]);
    $('pages').append(img, keep);
  }
  $('raw').textContent = recipe.text || '';
  $('source').scrollTop = 0;
  const hasSource = !!(recipe.text || recipe.images?.length);
  $('source').hidden = !hasSource;
  proposal = null;
  $('proposal').hidden = true;
  $('extract').hidden = !model || !hasSource;
  $('extract').textContent = 'Read with local AI · ' + model;
  $('extractCloud').hidden = !cloudInfo || !hasSource;
  $('extractCloud').textContent = cloudInfo
    ? 'Extract with OpenAI-compatible AI · ' + cloudInfo.model
    : '';
  $('advice').textContent = !hasSource
    ? 'Each recipe is saved as a Markdown file.'
    : model || cloudInfo
      ? 'Check the original before saving. AI results are shown as a suggestion until you apply them.'
      : 'AI extraction is off. Check the source and fill in any missing details.';
  $('web').reset();
  $('web').hidden = true;
  show('review');
}
function clearDraft() {
  draft = null;
  proposal = null;
  $('proposal').hidden = true;
  $('previews').replaceChildren();
  $('draft').reset();
  $('pages').replaceChildren();
  $('raw').textContent = '';
}
$('cancel').onclick = () => {
  if (!confirm('Discard this draft?')) return;
  clearDraft();
  if (current) detail(current);
  else home();
};
window.onbeforeunload = (event) => {
  if (draft) {
    event.preventDefault();
    event.returnValue = true;
  }
};

function proposeResult(result, label) {
  proposal = result;
  $('proposalSource').textContent =
    label + ' suggestion — nothing in your draft changes until you choose Use suggestion.';
  $('proposalTitle').textContent = result.title || '(No title returned)';
  $('proposalServings').textContent = result.servings ? ' · Serves ' + result.servings : '';
  $('proposalIngredients').replaceChildren(
    ...(result.ingredients || []).map((line) => element('li', line)),
  );
  $('proposalSteps').replaceChildren(...(result.steps || []).map((line) => element('li', line)));
  $('proposal').hidden = false;
  $('advice').textContent =
    'Suggestion ready below. Compare with the source and your edits before applying. Flagged lines start with [?] and will not scale.';
}
$('applyProposal').onclick = () => {
  if (!proposal) return;
  $('title').value = proposal.title || '';
  $('ingredients').value = (proposal.ingredients || []).join('\n');
  $('steps').value = (proposal.steps || []).join('\n');
  $('servings').value = proposal.servings ?? '';
  previewCustom = false;
  previewScaling();
  proposal = null;
  $('proposal').hidden = true;
  $('advice').textContent = 'Applied suggestion. Check quantities and [?] marks against the original before saving.';
};
$('dismissProposal').onclick = () => {
  proposal = null;
  $('proposal').hidden = true;
};

$('extract').onclick = async () => {
  const pending = draft;
  const button = $('extract');
  button.disabled = true;
  $('advice').textContent = 'Reading locally… You can keep editing.';
  try {
    const result = await api('local', { text: draft.text || '', images: draft.images || [] });
    if (draft !== pending) return;
    proposeResult(result, 'Local AI');
  } catch (err) {
    if (draft === pending) $('advice').textContent = err.message + ' Your draft is unchanged.';
  } finally {
    button.disabled = false;
  }
};

let pendingConsent = null;
const consentDialog = $('consentDialog');
function closeConsentDialog() {
  if (consentDialog.open) consentDialog.close();
}
async function cancelConsent() {
  const pending = pendingConsent;
  pendingConsent = null;
  closeConsentDialog();
  if (pending) {
    try {
      await api('extract/cloud/cancel', { token: pending.token });
    } catch {
      /* Token also expires on its own and cannot be replayed. */
    }
  }
}
consentDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  cancelConsent();
});
$('consentCancel').onclick = cancelConsent;

$('extractCloud').onclick = async () => {
  const pending = draft;
  const button = $('extractCloud');
  button.disabled = true;
  $('advice').textContent = 'Preparing payload preview — nothing is being sent yet…';
  try {
    const source = { text: draft.text || '', images: draft.images || [] };
    const preview = await api('extract/cloud/preview', source);
    if (draft !== pending) return;
    pendingConsent = { token: preview.token, text: source.text, images: source.images };
    $('consentSummary').textContent =
      preview.provider + ' · Model ' + preview.model + ' · ' + preview.reason;
    $('consentDestination').textContent =
      'Destination: ' + preview.endpoint + ' · Approval valid for ' + preview.expiresIn + ' seconds';
    const userMessage = preview.payload.messages.find((m) => m.role === 'user');
    const content = userMessage.content;
    const textPart =
      typeof content === 'string'
        ? content
        : (content.find((part) => part.type === 'text')?.text ?? '');
    $('consentText').textContent = textPart;
    $('consentImages').replaceChildren();
    if (Array.isArray(content)) {
      for (const part of content) {
        if (part.type !== 'image_url') continue;
        const img = new Image();
        img.alt = 'Page image included in this one-time request';
        img.src = part.image_url.url;
        $('consentImages').append(img);
      }
    }
    proposal = null;
    $('proposal').hidden = true;
    $('consentSend').disabled = false;
    if (!consentDialog.open) consentDialog.showModal();
  } catch (err) {
    message(err);
  } finally {
    button.disabled = false;
  }
};

$('consentSend').onclick = async () => {
  const pending = pendingConsent;
  if (!pending) return;
  pendingConsent = null;
  $('consentSend').disabled = true;
  try {
    const result = await api('extract/cloud/send', {
      token: pending.token,
      text: pending.text,
      images: pending.images,
    });
    closeConsentDialog();
    proposeResult(result, 'OpenAI-compatible AI (' + cloudInfo.model + ')');
  } catch (err) {
    closeConsentDialog();
    $('advice').textContent =
      err.message + ' Your draft is unchanged — preview again to approve a fresh send.';
  } finally {
    $('consentSend').disabled = false;
  }
};

function lines(id) {
  return $(id)
    .value.split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}
$('draft').onsubmit = async (event) => {
  event.preventDefault();
  const { id, file, revision } = draft;
  const title = $('title').value.trim(),
    url = $('sourceUrl').value.trim();
  if (
    library.some(
      (item) =>
        item.file !== file &&
        (item.title.toLowerCase() === title.toLowerCase() || (url && item.url === url)),
    ) &&
    !confirm('A recipe with this title or link already exists. Save both?')
  )
    return;
  const save = $('draft').querySelector('.primary');
  save.disabled = $('cancel').disabled = $('extract').disabled = true;
  try {
    const recipe = await api('recipes', {
      id,
      file,
      revision,
      title,
      url,
      servings: $('servings').value === '' ? null : $('servings').valueAsNumber,
      photos: draft.photos,
      ingredients: lines('ingredients'),
      steps: lines('steps'),
      notes: $('notes').value,
    });
    clearDraft();
    detail(recipe);
    pollSync();
  } catch (err) {
    message(err);
  } finally {
    save.disabled = $('cancel').disabled = $('extract').disabled = false;
  }
};

$('manual').onclick = () => review();
$('link').onclick = () => {
  $('web').hidden = !$('web').hidden;
  if (!$('web').hidden) $('url').focus();
};
async function prepare(load) {
  $('library').inert = true;
  $('progress').textContent = 'Preparing draft…';
  message(null);
  try {
    const source = await load();
    if (source) review(source);
  } catch (error) {
    message(error);
  } finally {
    $('library').inert = false;
    $('progress').textContent = '';
  }
}
$('web').onsubmit = (event) => {
  event.preventDefault();
  const url = $('url').value.trim();
  prepare(async () => ({ ...(await api('page', { url })), url }));
};

function canvas(width, height) {
  const result = document.createElement('canvas');
  result.width = Math.ceil(width);
  result.height = Math.ceil(height);
  const ctx = result.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, result.width, result.height);
  return ctx;
}
function jpeg(ctx) {
  return ctx.canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
}
async function photo(file) {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 1800 / Math.max(image.width, image.height));
  const ctx = canvas(image.width * scale, image.height * scale);
  ctx.drawImage(image, 0, 0, ctx.canvas.width, ctx.canvas.height);
  image.close();
  return { images: [jpeg(ctx)] };
}
async function pdf(file) {
  const pdfjs = await import('./pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.mjs', import.meta.url).href;
  const task = pdfjs.getDocument({
    data: await file.arrayBuffer(),
    useWasm: false,
    maxImageSize: 24000000,
  });
  try {
    const doc = await task.promise;
    let first = 1,
      last = doc.numPages;
    if (doc.numPages > 5) {
      const range = prompt(
        'This PDF has ' +
          doc.numPages +
          ' pages. Enter a page or range of up to five pages, e.g. 3-4.',
      );
      if (range === null) return null;
      const selected = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(range.trim());
      first = Number(selected?.[1]);
      last = Number(selected?.[2] || first);
      if (!first || first > last || last > doc.numPages || last - first >= 5) {
        throw new Error('Choose up to five consecutive pages within this PDF.');
      }
    }
    const images = [],
      parts = [];
    for (let i = first; i <= last; i++) {
      const page = await doc.getPage(i);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 1600 / Math.max(size.width, size.height) });
      const ctx = canvas(viewport.width, viewport.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      images.push(jpeg(ctx));
      const content = await page.getTextContent();
      parts.push(
        content.items
          .map((item) => item.str + (item.hasEOL ? '\n' : ' '))
          .join('')
          .trim(),
      );
      page.cleanup();
    }
    return { text: parts.join('\n\n').trim().slice(0, 24000), images };
  } finally {
    await task.destroy();
  }
}
for (const kind of ['photo', 'pdf']) {
  $(kind).onclick = () => {
    const input = $('file');
    input.accept = kind === 'pdf' ? 'application/pdf' : 'image/jpeg,image/png,image/webp';
    input.onchange = () => {
      const file = input.files[0];
      input.value = '';
      if (!file) return;
      prepare(async () => {
        if (!input.accept.split(',').includes(file.type))
          throw new Error('Choose a PDF or a JPEG, PNG or WebP photo.');
        if (file.size > 10 * 1024 * 1024) throw new Error('Choose a file smaller than 10 MiB.');
        return kind === 'pdf' ? pdf(file) : photo(file);
      });
    };
    input.click();
  };
}
home();
